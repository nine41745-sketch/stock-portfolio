-- Read-only, catalog only. Raises on the first difference; otherwise lists the resulting privileges.
-- The first block covers what the migration changes; rollback_table_privileges_v1.44.9.sql starts with the same block.
-- The second covers the rest of schema public (policy rules, the six older tables, tables nobody listed), so it also finds later drift.
DO $verify$
DECLARE m jsonb := '{"daily_analyses":["SELECT"],"manual_latest_analyses":["SELECT"],"watchlist":["SELECT"],"holdings":["SELECT","UPDATE","DELETE"],"user_settings":["SELECT","INSERT","UPDATE"],"scratchpad_notes":["SELECT","INSERT","UPDATE"],"portfolios":["SELECT","INSERT"],"portfolio_investment_rules":["SELECT","INSERT","UPDATE","DELETE"],"portfolio_watchlist_collections":["SELECT","INSERT","UPDATE","DELETE"],"portfolio_watchlist_items":["SELECT","INSERT","UPDATE","DELETE"],"user_pin_security":[],"price_cache":[]}'; t text; p text; r text; rel regclass;
BEGIN
  FOR t IN SELECT jsonb_object_keys(m) LOOP
    rel := format('public.%I', t)::regclass;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = rel) THEN RAISE EXCEPTION 'RLS is off: %', t; END IF;
    FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] LOOP
      FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(r, rel, p) <> (r = 'authenticated' AND (m -> t) ? p) THEN RAISE EXCEPTION 'Wrong privilege: % % %', r, t, p; END IF;
        IF p IN ('SELECT','INSERT','UPDATE','REFERENCES') AND NOT has_table_privilege(r, rel, p) AND has_any_column_privilege(r, rel, p) THEN
          RAISE EXCEPTION 'Column privilege: % % %', r, t, p;
        END IF;
      END LOOP;
      IF p IN ('SELECT','INSERT','UPDATE','DELETE') AND NOT has_table_privilege('service_role', rel, p) THEN RAISE EXCEPTION 'Server access missing: % %', t, p; END IF;
    END LOOP;
    FOR p IN SELECT jsonb_array_elements_text(m -> t) LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND cmd = p AND policyname = t || '_' || lower(p) || '_own') THEN
        RAISE EXCEPTION 'Owner policy missing: % %', t, p;
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_settings' AND cmd = 'ALL') THEN RAISE EXCEPTION 'Duplicate settings policy remains'; END IF;
  IF NOT (SELECT coalesce(proconfig @> ARRAY['search_path=pg_catalog'], false) FROM pg_proc WHERE oid = 'public.update_updated_at()'::regprocedure) THEN
    RAISE EXCEPTION 'update_updated_at search_path not fixed';
  END IF;
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL AND (has_function_privilege('anon', 'public.rls_auto_enable()', 'EXECUTE')
      OR has_function_privilege('authenticated', 'public.rls_auto_enable()', 'EXECUTE')) THEN RAISE EXCEPTION 'rls_auto_enable is callable'; END IF;
  IF EXISTS (SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
      WHERE d.defaclrole = 'postgres'::regrole AND d.defaclobjtype = 'r' AND d.defaclnamespace IN (0, 'public'::regnamespace)
        AND (a.grantee = 0 OR a.grantee IN ('anon'::regrole, 'authenticated'::regrole))) THEN RAISE EXCEPTION 'Default table grants remain'; END IF;
END;
$verify$;
DO $drift$
DECLARE others jsonb := '{"portfolio_transactions":[],"trade_plans":[],"portfolio_allocation_targets":["SELECT"],"portfolio_capital_movements":["SELECT"],"portfolio_transaction_times":["SELECT"],"analysis_cron_runs":["SELECT"]}';
  -- Tables whose policies are the plain owner rule; the other four also check the portfolio's owner.
  plain text[] := ARRAY['daily_analyses','manual_latest_analyses','watchlist','holdings','user_settings','scratchpad_notes','portfolios','portfolio_investment_rules',
    'portfolio_watchlist_collections','portfolio_watchlist_items','portfolio_transactions','trade_plans'];
  own_portfolio text := '(EXISTS(SELECT1FROMportfoliospWHERE((p.id=%s.portfolio_id)AND(p.user_id=auth.uid()))))';
  rel record; pol record; p text; r text; expr text; want text;
BEGIN
  FOR rel IN SELECT oid, relname::text AS name, relrowsecurity AS rls FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p','v','m','f') LOOP
    CONTINUE WHEN rel.name = ANY (plain[1:10]) OR rel.name IN ('user_pin_security','price_cache');
    IF others ? rel.name AND NOT rel.rls THEN RAISE EXCEPTION 'RLS is off: %', rel.name; END IF;
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] LOOP
        IF has_table_privilege(r, rel.oid, p) <> (r = 'authenticated' AND coalesce((others -> rel.name) ? p, false)) THEN RAISE EXCEPTION 'Wrong privilege: % % %', r, rel.name, p; END IF;
        IF p IN ('SELECT','INSERT','UPDATE','REFERENCES') AND NOT has_table_privilege(r, rel.oid, p) AND has_any_column_privilege(r, rel.oid, p) THEN
          RAISE EXCEPTION 'Column privilege: % % %', r, rel.name, p;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  FOR pol IN SELECT * FROM pg_policies WHERE schemaname = 'public' LOOP
    IF pol.tablename = 'price_cache' AND pol.policyname = 'price_cache_read_all' AND pol.cmd = 'SELECT' AND pol.permissive = 'PERMISSIVE' THEN CONTINUE; END IF;
    IF pol.permissive <> 'PERMISSIVE' OR pol.roles NOT IN (ARRAY['public']::name[], ARRAY['authenticated']::name[])
       OR pol.policyname <> pol.tablename || '_' || lower(pol.cmd) || '_own' OR NOT (pol.tablename = ANY (plain) OR (others ? pol.tablename::text AND pol.cmd = 'SELECT')) THEN
      RAISE EXCEPTION 'Unexpected policy: %.%', pol.tablename, pol.policyname;
    END IF;
    want := CASE WHEN pol.tablename = ANY (plain) THEN '(auth.uid()=user_id)'
      WHEN pol.tablename = 'analysis_cron_runs' THEN '((auth.uid()=user_id)AND((portfolio_idISNULL)OR' || format(own_portfolio, pol.tablename) || '))'
      ELSE '((auth.uid()=user_id)AND' || format(own_portfolio, pol.tablename) || ')' END;
    FOREACH expr IN ARRAY CASE pol.cmd WHEN 'INSERT' THEN ARRAY[pol.with_check] WHEN 'UPDATE' THEN ARRAY[pol.qual, pol.with_check] ELSE ARRAY[pol.qual] END LOOP
      IF replace(regexp_replace(coalesce(expr, ''), '[[:space:]]', '', 'g'), 'public.', '') <> want THEN RAISE EXCEPTION 'Unexpected policy rule: %.%', pol.tablename, pol.policyname; END IF;
    END LOOP;
  END LOOP;
END;
$drift$;
SELECT c.relname AS table_name, c.relrowsecurity AS rls,
  (SELECT string_agg(p, ',' ORDER BY i) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) WITH ORDINALITY x(p, i) WHERE has_table_privilege('anon', c.oid, p)) AS anon,
  (SELECT string_agg(p, ',' ORDER BY i) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) WITH ORDINALITY x(p, i) WHERE has_table_privilege('authenticated', c.oid, p)) AS authenticated
FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') ORDER BY 1;

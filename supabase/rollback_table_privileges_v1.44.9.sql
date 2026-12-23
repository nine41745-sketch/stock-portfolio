-- Restores the client privileges read from Production on 2026-12-23, before migration_table_privileges_v1.44.9.sql.
-- This REOPENS the broad grants (RLS stays on). Use it only for a verified regression, with separate approval.
-- If one button fails, prefer a reviewed GRANT of the single missing privilege.
-- Required afterwards: run snapshot_table_privileges_v1.44.9.sql and compare it with the output kept before the migration.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SELECT pg_advisory_xact_lock(hashtextextended('stock-portfolio:table-privileges:v1.44.9', 0));
LOCK TABLE public.user_settings IN ACCESS EXCLUSIVE MODE;
-- Guard: the same block as in verify_table_privileges_v1.44.9.sql. If the migration is not in place, or its tables were changed since,
-- this stops before any change and names the first difference. Undo that difference first (for example a single GRANT added as a quick fix).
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
GRANT ALL ON TABLE public.daily_analyses, public.holdings, public.manual_latest_analyses, public.price_cache, public.scratchpad_notes,
  public.user_pin_security, public.user_settings, public.watchlist TO anon, authenticated;
GRANT ALL ON TABLE public.portfolios, public.portfolio_investment_rules, public.portfolio_watchlist_collections, public.portfolio_watchlist_items TO authenticated;
CREATE POLICY "Users can manage own settings" ON public.user_settings FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
ALTER FUNCTION public.update_updated_at() RESET search_path;
DO $event_function$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.rls_auto_enable() TO PUBLIC, anon, authenticated;
  END IF;
END;
$event_function$;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
COMMIT;

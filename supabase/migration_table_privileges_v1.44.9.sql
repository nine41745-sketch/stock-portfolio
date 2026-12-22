-- v1.44.9: client table privileges = exactly what the app uses. Supersedes the never-applied v1.40.0 file on Production.
-- Production application is a separately approved operation. No rows, columns or function bodies change.
-- Order: snapshot_table_privileges_v1.44.9.sql (keep the output), this file, verify_table_privileges_v1.44.9.sql.
-- Any state that differs from what was reviewed aborts the whole transaction. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SELECT pg_advisory_xact_lock(hashtextextended('stock-portfolio:table-privileges:v1.44.9', 0));
-- DROP POLICY below needs this lock anyway; take it first so a busy table fails before any change.
LOCK TABLE public.user_settings IN ACCESS EXCLUSIVE MODE;

-- table -> privileges the signed-in role keeps. anon keeps none. scripts/test-table-privileges.mjs compares it with app code.
SELECT set_config('stock_tp.matrix', '{"daily_analyses":["SELECT"],"manual_latest_analyses":["SELECT"],"watchlist":["SELECT"],"holdings":["SELECT","UPDATE","DELETE"],"user_settings":["SELECT","INSERT","UPDATE"],"scratchpad_notes":["SELECT","INSERT","UPDATE"],"portfolios":["SELECT","INSERT"],"portfolio_investment_rules":["SELECT","INSERT","UPDATE","DELETE"],"portfolio_watchlist_collections":["SELECT","INSERT","UPDATE","DELETE"],"portfolio_watchlist_items":["SELECT","INSERT","UPDATE","DELETE"],"user_pin_security":[],"price_cache":[]}', true);

DO $preflight$
DECLARE m jsonb := current_setting('stock_tp.matrix')::jsonb; t text; p text; rel pg_class%ROWTYPE; pol record; fn oid; expr text;
BEGIN
  IF current_setting('server_version_num')::int < 170000 THEN RAISE EXCEPTION 'PostgreSQL 17+ required'; END IF;
  FOREACH t IN ARRAY ARRAY['anon','authenticated','service_role','postgres'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = t) THEN RAISE EXCEPTION 'Required role missing: %', t; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated') AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Client role bypasses RLS';
  END IF;
  IF NOT pg_has_role(current_user, 'postgres', 'USAGE') THEN RAISE EXCEPTION 'Run as postgres'; END IF;

  FOR t IN SELECT jsonb_object_keys(m) LOOP
    SELECT * INTO rel FROM pg_class WHERE oid = to_regclass(format('public.%I', t)) AND relkind = 'r';
    IF NOT FOUND THEN RAISE EXCEPTION 'Table missing: %', t; END IF;
    IF NOT rel.relrowsecurity THEN RAISE EXCEPTION 'RLS is off: %', t; END IF;
    IF NOT pg_has_role(current_user, rel.relowner, 'USAGE') THEN RAISE EXCEPTION 'Not owner of %', t; END IF;
    IF pg_get_userbyid(rel.relowner) IN ('anon','authenticated') THEN RAISE EXCEPTION 'Client role owns %', t; END IF;
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = rel.oid AND attnum > 0 AND NOT attisdropped AND cardinality(attacl) > 0) THEN
      RAISE EXCEPTION 'Unexpected column grant: %', t;
    END IF;
    IF EXISTS (SELECT 1 FROM aclexplode(coalesce(rel.relacl, acldefault('r', rel.relowner))) a WHERE a.grantor <> rel.relowner OR a.grantee = 0) THEN
      RAISE EXCEPTION 'Unexpected delegated/PUBLIC grant: %', t;
    END IF;
    FOR p IN SELECT jsonb_array_elements_text(m -> t) LOOP
      -- Narrow only: never hand out a privilege the role does not already have.
      IF NOT has_table_privilege('authenticated', rel.oid, p) THEN RAISE EXCEPTION 'Expected privilege already missing: % %', t, p; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND cmd = p AND policyname = t || '_' || lower(p) || '_own') THEN
        RAISE EXCEPTION 'Owner policy missing: % %', t, p;
      END IF;
    END LOOP;
  END LOOP;

  FOR pol IN SELECT * FROM pg_policies WHERE schemaname = 'public' AND m ? tablename::text LOOP
    IF pol.tablename = 'price_cache' AND pol.policyname = 'price_cache_read_all' AND pol.cmd = 'SELECT' THEN CONTINUE; END IF;
    IF pol.permissive <> 'PERMISSIVE' OR pol.roles NOT IN (ARRAY['public']::name[], ARRAY['authenticated']::name[])
       OR NOT ((pol.cmd <> 'ALL' AND pol.policyname = pol.tablename || '_' || lower(pol.cmd) || '_own')
         OR (pol.cmd = 'ALL' AND pol.tablename = 'user_settings' AND pol.policyname = 'Users can manage own settings' AND pol.roles = ARRAY['public']::name[])) THEN
      RAISE EXCEPTION 'Unexpected policy: %.%', pol.tablename, pol.policyname;
    END IF;
    FOREACH expr IN ARRAY CASE pol.cmd WHEN 'INSERT' THEN ARRAY[pol.with_check] WHEN 'SELECT' THEN ARRAY[pol.qual] WHEN 'DELETE' THEN ARRAY[pol.qual] ELSE ARRAY[pol.qual, pol.with_check] END LOOP
      IF regexp_replace(coalesce(expr, ''), '[[:space:]()]', '', 'g') NOT IN ('auth.uid=user_id', 'user_id=auth.uid') THEN
        RAISE EXCEPTION 'Unexpected policy rule: %.%', pol.tablename, pol.policyname;
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_pin_security') THEN RAISE EXCEPTION 'PIN table must have no policy'; END IF;

  fn := to_regprocedure('public.update_updated_at()');
  IF fn IS NULL OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = fn AND prorettype = 'trigger'::regtype AND NOT prosecdef
      AND pg_has_role(current_user, proowner, 'USAGE')
      AND regexp_replace(lower(prosrc), '[[:space:]]', '', 'g') = 'beginnew.updated_at=now();returnnew;end;') THEN
    RAISE EXCEPTION 'update_updated_at differs from the reviewed function';
  END IF;
  fn := to_regprocedure('public.rls_auto_enable()');
  IF fn IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = fn AND prorettype = 'event_trigger'::regtype
      AND pg_has_role(current_user, proowner, 'USAGE')) THEN
    RAISE EXCEPTION 'rls_auto_enable differs from the reviewed function or has another owner';
  END IF;
END;
$preflight$;

REVOKE ALL ON TABLE
  public.daily_analyses, public.manual_latest_analyses, public.watchlist, public.holdings, public.user_settings, public.scratchpad_notes,
  public.portfolios, public.portfolio_investment_rules, public.portfolio_watchlist_collections, public.portfolio_watchlist_items,
  public.user_pin_security, public.price_cache
FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.daily_analyses, public.manual_latest_analyses, public.watchlist TO authenticated;
GRANT SELECT, UPDATE, DELETE ON TABLE public.holdings TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.user_settings, public.scratchpad_notes TO authenticated;
GRANT SELECT, INSERT ON TABLE public.portfolios TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.portfolio_investment_rules, public.portfolio_watchlist_collections, public.portfolio_watchlist_items TO authenticated;

-- Duplicate of the three per-command policies, and the only rule that allowed DELETE.
DROP POLICY IF EXISTS "Users can manage own settings" ON public.user_settings;
ALTER FUNCTION public.update_updated_at() SET search_path = pg_catalog;
DO $event_function$
BEGIN
  -- Platform event trigger; absent on a fresh local database. Firing the trigger does not need EXECUTE.
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
  END IF;
END;
$event_function$;
-- Future tables created by postgres start closed to clients; each migration grants what it needs.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;

-- Effective checks also catch privileges inherited through another role.
DO $postflight$
DECLARE m jsonb := current_setting('stock_tp.matrix')::jsonb; t text; p text; r text; rel regclass;
BEGIN
  FOR t IN SELECT jsonb_object_keys(m) LOOP
    rel := format('public.%I', t)::regclass;
    FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] LOOP
      FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(r, rel, p) <> (r = 'authenticated' AND (m -> t) ? p) THEN RAISE EXCEPTION 'Wrong result: % % %', r, t, p; END IF;
      END LOOP;
      IF p IN ('SELECT','INSERT','UPDATE','DELETE') AND NOT has_table_privilege('service_role', rel, p) THEN RAISE EXCEPTION 'Server access lost: % %', t, p; END IF;
    END LOOP;
  END LOOP;
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL AND (has_function_privilege('anon', 'public.rls_auto_enable()', 'EXECUTE')
      OR has_function_privilege('authenticated', 'public.rls_auto_enable()', 'EXECUTE')) THEN RAISE EXCEPTION 'rls_auto_enable is still callable'; END IF;
  IF EXISTS (SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
      WHERE d.defaclrole = 'postgres'::regrole AND d.defaclobjtype = 'r' AND d.defaclnamespace IN (0, 'public'::regnamespace)
        AND (a.grantee = 0 OR a.grantee IN ('anon'::regrole, 'authenticated'::regrole))) THEN RAISE EXCEPTION 'Default table grants remain'; END IF;
END;
$postflight$;
COMMIT;

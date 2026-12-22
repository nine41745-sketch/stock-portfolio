-- Restores the client privileges read from Production on 2026-12-23, before migration_table_privileges_v1.44.9.sql.
-- This REOPENS the broad grants (RLS stays on). Use it only for a verified regression, with separate approval.
-- If one button fails, prefer a reviewed GRANT of the single missing privilege.
-- Compare snapshot_table_privileges_v1.44.9.sql with the output kept before the migration afterwards.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SELECT pg_advisory_xact_lock(hashtextextended('stock-portfolio:table-privileges:v1.44.9', 0));
LOCK TABLE public.user_settings IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF NOT (SELECT coalesce(proconfig @> ARRAY['search_path=pg_catalog'], false) FROM pg_proc WHERE oid = 'public.update_updated_at()'::regprocedure)
     OR has_table_privilege('anon', 'public.holdings', 'SELECT') OR has_table_privilege('authenticated', 'public.price_cache', 'SELECT')
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_settings' AND cmd = 'ALL') THEN
    RAISE EXCEPTION 'v1.44.9 table privileges are not in place; nothing to roll back';
  END IF;
END;
$guard$;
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

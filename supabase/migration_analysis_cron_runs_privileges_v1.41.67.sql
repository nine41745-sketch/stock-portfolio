-- v1.41.67 analysis_cron_runs privileges (Cloud correction for v1.41.50)
-- The v1.41.50 migration revoked PUBLIC, anon and authenticated but not service_role. Supabase default privileges
-- give service_role ALL on new public tables, so the Cloud table kept UPDATE/DELETE (and TRUNCATE etc.) for service_role.
-- The design is: authenticated SELECT (owner rows via RLS), service_role SELECT + INSERT, nobody else.
-- Privileges only: no table, column, row, policy or function changes. Idempotent (safe to run twice).
-- Cloud Apply is a separately approved operation; verify with verify_analysis_cron_runs_privileges_v1.41.67.sql.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

DO $preflight$
BEGIN
  IF to_regclass('public.analysis_cron_runs') IS NULL THEN
    RAISE EXCEPTION 'v1.41.67 requires public.analysis_cron_runs (migration_analysis_cron_runs_v1.41.50.sql)';
  END IF;
END
$preflight$;

REVOKE ALL ON TABLE public.analysis_cron_runs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.analysis_cron_runs TO authenticated;
GRANT SELECT, INSERT ON TABLE public.analysis_cron_runs TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

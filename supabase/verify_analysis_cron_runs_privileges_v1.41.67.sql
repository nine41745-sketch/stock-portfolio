-- Read-only verification for v1.41.67 analysis_cron_runs privileges. Every row must report ok = true.
SELECT 'authenticated: SELECT only' AS check_name,
  has_table_privilege('authenticated', 'public.analysis_cron_runs', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.analysis_cron_runs', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.analysis_cron_runs', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.analysis_cron_runs', 'DELETE') AS ok
UNION ALL
SELECT 'anon: nothing',
  NOT has_table_privilege('anon', 'public.analysis_cron_runs', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.analysis_cron_runs', 'INSERT')
  AND NOT has_table_privilege('anon', 'public.analysis_cron_runs', 'UPDATE')
  AND NOT has_table_privilege('anon', 'public.analysis_cron_runs', 'DELETE')
UNION ALL
SELECT 'service_role: SELECT + INSERT only',
  has_table_privilege('service_role', 'public.analysis_cron_runs', 'SELECT')
  AND has_table_privilege('service_role', 'public.analysis_cron_runs', 'INSERT')
  AND NOT has_table_privilege('service_role', 'public.analysis_cron_runs', 'UPDATE')
  AND NOT has_table_privilege('service_role', 'public.analysis_cron_runs', 'DELETE')
  AND NOT has_table_privilege('service_role', 'public.analysis_cron_runs', 'TRUNCATE')
  AND NOT has_table_privilege('service_role', 'public.analysis_cron_runs', 'REFERENCES')
  AND NOT has_table_privilege('service_role', 'public.analysis_cron_runs', 'TRIGGER')
UNION ALL
SELECT 'RLS still enabled with the owner SELECT policy only',
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.analysis_cron_runs'::regclass)
  AND (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'analysis_cron_runs' AND cmd = 'SELECT') = 1
  AND (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'analysis_cron_runs') = 1;

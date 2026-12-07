-- Rollback for v1.41.67 analysis_cron_runs privileges: puts back the broader service_role grants the Cloud table had
-- after the first v1.41.50 apply (UPDATE, DELETE). Only for a separately approved Cloud operation; it widens access.
BEGIN;
GRANT UPDATE, DELETE ON TABLE public.analysis_cron_runs TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

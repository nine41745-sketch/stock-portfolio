-- Read-only verification for the v1.43.0 monthly top-up budget migration.
-- Every row must report ok = true.

SELECT 'column exists with default 0' AS check_name,
  EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_settings' AND column_name = 'monthly_topup_budget'
      AND data_type = 'numeric' AND numeric_precision = 15 AND numeric_scale = 2
      AND is_nullable = 'NO' AND column_default LIKE '0%') AS ok
UNION ALL
SELECT 'non-negative check present',
  EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_settings'::regclass AND conname = 'user_settings_monthly_topup_budget_check')
UNION ALL
SELECT 'no negative or NaN budgets',
  NOT EXISTS (SELECT 1 FROM public.user_settings WHERE monthly_topup_budget < 0 OR monthly_topup_budget = 'NaN'::numeric)
UNION ALL
SELECT 'RLS still enabled',
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.user_settings'::regclass)
UNION ALL
SELECT 'client grants unchanged',
  has_table_privilege('authenticated', 'public.user_settings', 'SELECT')
  AND has_table_privilege('authenticated', 'public.user_settings', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.user_settings', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.user_settings', 'SELECT');

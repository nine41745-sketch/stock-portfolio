-- Rollback for v1.43.0 monthly top-up budget (Disposable Local or a separately reviewed Cloud operation).
-- Drops the budget the owner set; Dime cash, deposits and analyses are untouched.
-- Deployed code reads the column defensively and falls back to a budget of 0 when it is missing.
BEGIN;
ALTER TABLE public.user_settings DROP CONSTRAINT IF EXISTS user_settings_monthly_topup_budget_check;
ALTER TABLE public.user_settings DROP COLUMN IF EXISTS monthly_topup_budget;
NOTIFY pgrst, 'reload schema';
COMMIT;

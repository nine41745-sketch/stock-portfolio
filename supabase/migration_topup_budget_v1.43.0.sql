-- v1.43.0 Monthly top-up budget
-- Additive schema: one column on public.user_settings (per user + portfolio row).
--   monthly_topup_budget: how much the owner is willing to deposit into Dime per Bangkok calendar month.
--   The analysis treats (Dime cash + budget left this month) as buying power, where
--   budget left = max(0, budget - DEPOSIT movements recorded this month). 0 (the default) keeps the
--   previous behaviour exactly: only Dime cash counts.
-- No new table, policy, function or grant. RLS and the v1.40.0 table grants of user_settings already cover
-- the new column. Existing rows get 0. Cloud Apply is a separately approved operation.

BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

DO $preflight$
BEGIN
  IF to_regclass('public.user_settings') IS NULL THEN
    RAISE EXCEPTION 'v1.43.0 requires public.user_settings';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_settings' AND column_name = 'portfolio_id') THEN
    RAISE EXCEPTION 'v1.43.0 requires the multi-portfolio user_settings (portfolio_id)';
  END IF;
END
$preflight$;

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS monthly_topup_budget NUMERIC(15,2) NOT NULL DEFAULT 0;

ALTER TABLE public.user_settings DROP CONSTRAINT IF EXISTS user_settings_monthly_topup_budget_check;
ALTER TABLE public.user_settings
  ADD CONSTRAINT user_settings_monthly_topup_budget_check
  CHECK (monthly_topup_budget <> 'NaN'::numeric AND monthly_topup_budget >= 0 AND monthly_topup_budget <= 999999999999.99);

NOTIFY pgrst, 'reload schema';
COMMIT;

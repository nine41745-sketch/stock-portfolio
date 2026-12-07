-- Rollback for v1.41.62 capital ledger + trade execution time (Disposable Local or a separately reviewed Cloud operation).
-- WARNING: user_settings.initial_capital and dime_balance keep their latest values; money moved by
-- capital DEPOSIT/WITHDRAW rows is NOT reversed. Dropping the tables loses the capital history and trade times.
-- Existing trades, ledger rows and correction state are untouched.
BEGIN;
DROP FUNCTION IF EXISTS public.save_portfolio_transaction_at(UUID, UUID, UUID, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, DATE, TEXT, TEXT, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.record_synced_trade_at(UUID, UUID, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, DATE, TEXT, TEXT, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.set_transaction_time_internal(UUID, UUID, UUID, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.delete_capital_movement(UUID, UUID, UUID);
DROP FUNCTION IF EXISTS public.save_capital_movement(UUID, UUID, UUID, TEXT, NUMERIC, TIMESTAMPTZ, TEXT);
DROP FUNCTION IF EXISTS public.apply_capital_totals(UUID, UUID, NUMERIC);
DROP FUNCTION IF EXISTS public.capital_movement_cash_effect(TEXT, NUMERIC);
DROP TABLE IF EXISTS public.portfolio_transaction_times;
DROP TABLE IF EXISTS public.portfolio_capital_movements;
NOTIFY pgrst, 'reload schema';
COMMIT;

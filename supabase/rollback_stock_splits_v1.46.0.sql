-- Rollback for v1.46.0 stock splits (Disposable Local or a separately reviewed Cloud operation).
-- Refuses while any split is recorded: dropping the record would make ledger history disagree with holdings that were already adjusted.
-- Deployed code treats the missing table as "feature not installed".
BEGIN;
SET LOCAL lock_timeout = '3s';
LOCK TABLE public.portfolio_stock_splits IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.portfolio_stock_splits) THEN RAISE EXCEPTION 'Stock splits are recorded; undo them in the app first'; END IF;
END
$guard$;
DROP FUNCTION public.undo_stock_split(UUID, UUID, UUID, BOOLEAN, TEXT);
DROP FUNCTION public.record_stock_split(UUID, UUID, TEXT, DATE, INTEGER, INTEGER, TEXT, NUMERIC, BOOLEAN, TEXT, UUID[], UUID[]);
DROP FUNCTION stock_split_internal.ledger_shares(UUID, UUID, TEXT, DATE, INTEGER, INTEGER, UUID[]);
DROP FUNCTION stock_split_internal.traded_before(UUID, DATE, DATE, UUID[]);
DROP FUNCTION stock_split_internal.scale_shares(NUMERIC, INTEGER, INTEGER);
DROP SCHEMA stock_split_internal;
DROP TABLE public.portfolio_stock_splits;
NOTIFY pgrst, 'reload schema';
COMMIT;

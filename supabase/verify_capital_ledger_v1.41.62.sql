-- Read-only verification for the v1.41.62 capital ledger + trade execution time migration.
-- Every row must report ok = true.

SELECT 'tables exist' AS check_name,
  to_regclass('public.portfolio_capital_movements') IS NOT NULL
  AND to_regclass('public.portfolio_transaction_times') IS NOT NULL AS ok
UNION ALL
SELECT 'portfolio_transactions has no new column',
  NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'portfolio_transactions' AND column_name = 'executed_at')
UNION ALL
SELECT 'RLS enabled',
  (SELECT bool_and(c.relrowsecurity) FROM pg_class c
    WHERE c.oid IN ('public.portfolio_capital_movements'::regclass, 'public.portfolio_transaction_times'::regclass))
UNION ALL
SELECT 'owner select policies only',
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
    AND tablename IN ('portfolio_capital_movements', 'portfolio_transaction_times')) = 2
  AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
    AND tablename IN ('portfolio_capital_movements', 'portfolio_transaction_times') AND cmd <> 'SELECT')
UNION ALL
SELECT 'client roles read only',
  has_table_privilege('authenticated', 'public.portfolio_capital_movements', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.portfolio_capital_movements', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.portfolio_capital_movements', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.portfolio_capital_movements', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.portfolio_capital_movements', 'SELECT')
  AND has_table_privilege('authenticated', 'public.portfolio_transaction_times', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.portfolio_transaction_times', 'INSERT')
  AND NOT has_table_privilege('anon', 'public.portfolio_transaction_times', 'SELECT')
UNION ALL
SELECT 'service role cannot write tables directly',
  NOT has_table_privilege('service_role', 'public.portfolio_capital_movements', 'INSERT')
  AND NOT has_table_privilege('service_role', 'public.portfolio_capital_movements', 'UPDATE')
  AND NOT has_table_privilege('service_role', 'public.portfolio_capital_movements', 'DELETE')
  AND NOT has_table_privilege('service_role', 'public.portfolio_transaction_times', 'INSERT')
UNION ALL
SELECT 'public RPCs: service_role only',
  (SELECT bool_and(
      has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE'))
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('save_capital_movement', 'delete_capital_movement', 'record_synced_trade_at', 'save_portfolio_transaction_at'))
UNION ALL
SELECT 'internal helpers: nobody',
  (SELECT bool_and(
      NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE'))
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname IN ('apply_capital_totals', 'set_transaction_time_internal'))
UNION ALL
SELECT 'security definer functions pin search_path',
  (SELECT bool_and(p.proconfig @> ARRAY['search_path=""'])
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('save_capital_movement', 'delete_capital_movement', 'apply_capital_totals',
       'set_transaction_time_internal', 'record_synced_trade_at', 'save_portfolio_transaction_at'))
UNION ALL
SELECT 'capital total matches movements for every portfolio with movements',
  NOT EXISTS (
    SELECT 1 FROM public.user_settings s
    JOIN (
      SELECT user_id, portfolio_id,
        SUM(CASE movement_type WHEN 'WITHDRAW' THEN -amount ELSE amount END) AS total
      FROM public.portfolio_capital_movements GROUP BY user_id, portfolio_id
    ) m ON m.user_id = s.user_id AND m.portfolio_id = s.portfolio_id
    WHERE s.initial_capital <> m.total)
UNION ALL
SELECT 'every positive manual capital has an opening row',
  NOT EXISTS (
    SELECT 1 FROM public.user_settings s
    WHERE s.initial_capital > 0
      AND NOT EXISTS (SELECT 1 FROM public.portfolio_capital_movements m
        WHERE m.user_id = s.user_id AND m.portfolio_id = s.portfolio_id));

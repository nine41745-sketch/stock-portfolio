-- Read-only verification for the v1.46.0 stock split migration. Every row must report ok = true.
SELECT 'table exists with RLS on' AS check_name,
  coalesce((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.portfolio_stock_splits')), false) AS ok
UNION ALL
SELECT 'clients have no table privilege',
  NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
    WHERE has_table_privilege(r, 'public.portfolio_stock_splits', p))
UNION ALL
SELECT 'server can only read the table',
  has_table_privilege('service_role', 'public.portfolio_stock_splits', 'SELECT')
  AND NOT has_table_privilege('service_role', 'public.portfolio_stock_splits', 'INSERT, UPDATE, DELETE, TRUNCATE')
UNION ALL
SELECT 'only the server calls the two functions',
  (SELECT count(*) = 2 AND bool_and(prosecdef AND proconfig @> ARRAY['search_path=""']
      AND has_function_privilege('service_role', oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', oid, 'EXECUTE'))
    FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('record_stock_split', 'undo_stock_split'))
UNION ALL
SELECT 'helpers are private',
  NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r WHERE has_schema_privilege(r, 'stock_split_internal', 'USAGE'))
UNION ALL
SELECT 'holdings and ledger rules still in place',
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.portfolio_transactions'::regclass AND tgname = 'portfolio_transactions_protect_synced' AND tgenabled = 'O')
  AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.portfolio_transactions'::regclass AND pg_get_constraintdef(oid) LIKE '%SPLIT%');

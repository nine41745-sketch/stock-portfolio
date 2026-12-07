-- v1.41.63 verify (อ่านอย่างเดียว): ทุกแถวต้องเป็น true
SELECT 'holdings.shares is NUMERIC(18,8)' AS check_name,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'holdings'
    AND column_name = 'shares' AND numeric_precision = 18 AND numeric_scale = 8) AS ok
UNION ALL
SELECT 'portfolio_transactions.shares is NUMERIC(18,8)',
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'portfolio_transactions'
    AND column_name = 'shares' AND numeric_precision = 18 AND numeric_scale = 8)
UNION ALL
SELECT 'holdings.shares stays NOT NULL',
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'holdings'
    AND column_name = 'shares' AND is_nullable = 'NO')
UNION ALL
SELECT 'correct_latest_synced_trade accepts 8 share decimals',
  position('trunc(p_shares,8)<>p_shares' IN pg_get_functiondef('public.correct_latest_synced_trade(uuid,uuid,uuid,integer,numeric,numeric,numeric,text,text)'::regprocedure)) > 0
UNION ALL
SELECT 'correct_latest_synced_trade price/fee still 6 decimals',
  position('trunc(p_price,6)<>p_price OR trunc(p_fee,6)<>p_fee' IN pg_get_functiondef('public.correct_latest_synced_trade(uuid,uuid,uuid,integer,numeric,numeric,numeric,text,text)'::regprocedure)) > 0
UNION ALL
SELECT 'correct_latest_synced_trade not executable by anon/authenticated',
  NOT has_function_privilege('anon', 'public.correct_latest_synced_trade(uuid,uuid,uuid,integer,numeric,numeric,numeric,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.correct_latest_synced_trade(uuid,uuid,uuid,integer,numeric,numeric,numeric,text,text)', 'EXECUTE')
UNION ALL
SELECT 'correct_latest_synced_trade executable by service_role',
  has_function_privilege('service_role', 'public.correct_latest_synced_trade(uuid,uuid,uuid,integer,numeric,numeric,numeric,text,text)', 'EXECUTE')
UNION ALL
SELECT 'correct_latest_synced_trade stays SECURITY DEFINER with empty search_path',
  EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.correct_latest_synced_trade(uuid,uuid,uuid,integer,numeric,numeric,numeric,text,text)'::regprocedure
    AND prosecdef AND proconfig @> ARRAY['search_path=""']);

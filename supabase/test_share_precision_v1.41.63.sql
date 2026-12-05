-- Disposable Local only (v1.41.63). Run from the supabase/ folder on a database that went through the bootstrap
-- order in BOOTSTRAP.md plus migration_capital_ledger_v1.41.62.sql (test_capital_ledger_fixtures_v1.41.62.sql
-- provides the synthetic owner/portfolios), BEFORE migration_share_precision_v1.41.63.sql: this file records a
-- synced trade first, then applies the migration itself so the pre-migration correction snapshot is covered.
-- Every line must print PASS. Never run against Cloud.
\set ON_ERROR_STOP 1
\set U '11111111-1111-4111-8111-111111111111'
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set K 'local-test-key'
CREATE TEMP TABLE r(name text, ok boolean);
GRANT ALL ON r TO service_role, authenticated, anon;
CREATE OR REPLACE FUNCTION pg_temp.expect_error(sql text, needle text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE sql; RETURN false; EXCEPTION WHEN OTHERS THEN RETURN position(needle in SQLERRM) > 0; END $$;

-- before the migration: 8 decimals are cut to 6 (the reported bug) and a correction snapshot exists at scale 6
SET ROLE service_role;
SELECT record_synced_trade_at(:'U', :'A', 'BUY', 'PREC', 1.5, 2, 0, (now() AT TIME ZONE 'Asia/Bangkok')::date, NULL, :'K', now()) IS NOT NULL AS pre_trade \gset
RESET ROLE;
INSERT INTO r SELECT 'pre-migration: shares column cuts the 7th-8th decimals',
  (SELECT 1.12345678::numeric(15,6)) = 1.123457;
INSERT INTO r SELECT 'pre-migration: correction snapshot available at scale 6',
  (SELECT shares_exact FROM get_trade_correction_capability(:'U', :'A', :'K')) = '1.500000';

\ir migration_share_precision_v1.41.63.sql

INSERT INTO r SELECT 'columns widened to NUMERIC(18,8)',
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'shares'
    AND table_name IN ('holdings', 'portfolio_transactions') AND numeric_precision = 18 AND numeric_scale = 8) = 2;
INSERT INTO r SELECT 'existing values unchanged',
  (SELECT shares FROM holdings WHERE portfolio_id = :'A' AND symbol = 'PREC') = 1.5;

SET ROLE service_role;
-- the snapshot taken before the migration still matches (jsonb compares numbers by value)
INSERT INTO r SELECT 'pre-migration correction snapshot still valid',
  (SELECT count(*) FROM get_trade_correction_capability(:'U', :'A', :'K')) = 1
  AND (SELECT shares_exact FROM get_trade_correction_capability(:'U', :'A', :'K')) = '1.50000000';
SELECT transaction_id AS tx, revision AS rev FROM get_trade_correction_capability(:'U', :'A', :'K') \gset

-- correction accepts 8 share decimals, rejects 9; price/fee stay at 6
INSERT INTO r SELECT 'correction rejects 9 share decimals',
  pg_temp.expect_error(format('SELECT correct_latest_synced_trade(%L,%L,%L,%s,1.123456789,2,0,%L,%L)', :'U', :'A', :'tx', :rev, 'precision test', :'K'), 'invalid correction input');
INSERT INTO r SELECT 'correction still rejects 7 price decimals',
  pg_temp.expect_error(format('SELECT correct_latest_synced_trade(%L,%L,%L,%s,1.5,2.1234567,0,%L,%L)', :'U', :'A', :'tx', :rev, 'precision test', :'K'), 'invalid correction input');
SELECT correct_latest_synced_trade(:'U', :'A', :'tx', :rev, 1.12345678, 2, 0, 'precision test', :'K') IS NOT NULL AS corrected \gset
RESET ROLE;
INSERT INTO r SELECT 'correction stores all 8 decimals in ledger and holding',
  (SELECT shares FROM portfolio_transactions WHERE id = :'tx') = 1.12345678
  AND (SELECT shares FROM holdings WHERE portfolio_id = :'A' AND symbol = 'PREC') = 1.12345678;
INSERT INTO r SELECT 'correction capability survives at the new scale',
  (SELECT revision FROM get_trade_correction_capability(:'U', :'A', :'K')) = :rev + 1
  AND (SELECT shares_exact FROM get_trade_correction_capability(:'U', :'A', :'K')) = '1.12345678';

-- new trades keep 8 decimals and FIFO/holding math stays exact
SET ROLE service_role;
SELECT record_synced_trade_at(:'U', :'A', 'BUY', 'PREC', 0.00000001, 2, 0, (now() AT TIME ZONE 'Asia/Bangkok')::date, NULL, :'K', now()) IS NOT NULL AS buy_tiny \gset
SELECT record_synced_trade_at(:'U', :'A', 'SELL', 'PREC', 0.12345679, 2, 0, (now() AT TIME ZONE 'Asia/Bangkok')::date, NULL, :'K', now()) IS NOT NULL AS sell_part \gset
RESET ROLE;
INSERT INTO r SELECT 'buy 0.00000001 then sell 0.12345679 leaves exactly 1',
  (SELECT shares FROM holdings WHERE portfolio_id = :'A' AND symbol = 'PREC') = 1;
INSERT INTO r SELECT 'ledger keeps the smallest unit',
  EXISTS (SELECT 1 FROM portfolio_transactions WHERE portfolio_id = :'A' AND symbol = 'PREC' AND shares = 0.00000001);

-- re-run is a no-op
\ir migration_share_precision_v1.41.63.sql
INSERT INTO r SELECT 're-run keeps data', (SELECT shares FROM holdings WHERE portfolio_id = :'A' AND symbol = 'PREC') = 1;
-- Then run verify_share_precision_v1.41.63.sql (every row true) and rollback_share_precision_v1.41.63.sql, which must
-- stop with "rollback refused: rows use more than 6 share decimals" on this database.
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name FROM r;
SELECT 'TOTAL ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM r;

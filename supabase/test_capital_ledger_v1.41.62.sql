-- Disposable Local only (v1.41.62). Run after test_capital_ledger_fixtures + migration_capital_ledger_v1.41.62.sql.
-- Calls RPCs as service_role / authenticated / anon; every line must print PASS. Never run against Cloud.
\set ON_ERROR_STOP 1
\set U '11111111-1111-4111-8111-111111111111'
\set A 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set B 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
\set C 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
\set K 'local-test-key'
CREATE TEMP TABLE r(name text, ok boolean);
GRANT ALL ON r TO service_role, authenticated, anon;
CREATE OR REPLACE FUNCTION pg_temp.expect_error(sql text, needle text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE sql; RETURN false; EXCEPTION WHEN OTHERS THEN RETURN position(needle in SQLERRM) > 0; END $$;

-- opening rows migrated
INSERT INTO r SELECT 'opening rows: A=1000, B none, C=300',
  (SELECT count(*) FROM portfolio_capital_movements) = 2
  AND (SELECT amount FROM portfolio_capital_movements WHERE portfolio_id = :'A' AND movement_type='OPENING') = 1000
  AND (SELECT occurred_at FROM portfolio_capital_movements WHERE portfolio_id = :'A') = '2026-06-01T03:00:00Z';
INSERT INTO r SELECT 'dime untouched by migration', (SELECT dime_balance FROM user_settings WHERE portfolio_id = :'A') = 200;

SET ROLE service_role;
-- deposit
SELECT save_capital_movement(:'U', :'A', NULL, 'DEPOSIT', 150.25, '2026-12-01T10:00:00+07:00', 'top up') AS d1 \gset
INSERT INTO r SELECT 'deposit adds to dime and capital',
  (:'d1'::jsonb->>'dime_balance')::numeric = 350.25 AND (:'d1'::jsonb->>'initial_capital')::numeric = 1150.25;
-- edit deposit amount
SELECT save_capital_movement(:'U', :'A', (:'d1'::jsonb->>'id')::uuid, 'DEPOSIT', 100, '2026-12-01T11:00:00+07:00', NULL) AS d2 \gset
INSERT INTO r SELECT 'edit applies only the difference',
  (:'d2'::jsonb->>'dime_balance')::numeric = 300 AND (:'d2'::jsonb->>'initial_capital')::numeric = 1100;
-- note-only edit keeps dime_updated_at
SELECT dime_updated_at AS t_before FROM user_settings WHERE portfolio_id = :'A' \gset
SELECT save_capital_movement(:'U', :'A', (:'d1'::jsonb->>'id')::uuid, 'DEPOSIT', 100, '2026-12-01T11:00:00+07:00', 'note only') AS d3 \gset
INSERT INTO r SELECT 'note-only edit keeps dime_updated_at',
  (SELECT dime_updated_at FROM user_settings WHERE portfolio_id = :'A') = :'t_before'::timestamptz;
-- withdraw
SELECT save_capital_movement(:'U', :'A', NULL, 'WITHDRAW', 80, '2026-12-02T09:00:00+07:00', NULL) AS w1 \gset
INSERT INTO r SELECT 'withdraw removes from dime and capital',
  (:'w1'::jsonb->>'dime_balance')::numeric = 220 AND (:'w1'::jsonb->>'initial_capital')::numeric = 1020;
-- guards
INSERT INTO r SELECT 'withdraw beyond dime rejected and nothing changes',
  pg_temp.expect_error(format('SELECT save_capital_movement(%L,%L,NULL,%L,500,now(),NULL)', :'U', :'A', 'WITHDRAW'), 'insufficient dime balance')
  AND (SELECT dime_balance FROM user_settings WHERE portfolio_id = :'A') = 220
  AND (SELECT count(*) FROM portfolio_capital_movements WHERE portfolio_id = :'A') = 3;
INSERT INTO r SELECT 'capital cannot go negative (portfolio B)',
  pg_temp.expect_error(format('SELECT save_capital_movement(%L,%L,NULL,%L,40,now(),NULL)', :'U', :'B', 'WITHDRAW'), 'capital cannot be negative')
  AND (SELECT dime_balance FROM user_settings WHERE portfolio_id = :'B') = 50;
INSERT INTO r SELECT 'second opening rejected',
  pg_temp.expect_error(format('SELECT save_capital_movement(%L,%L,NULL,%L,5,now(),NULL)', :'U', :'A', 'OPENING'), 'opening capital already exists');
INSERT INTO r SELECT 'other owner portfolio rejected',
  pg_temp.expect_error(format('SELECT save_capital_movement(%L,%L,NULL,%L,5,now(),NULL)', :'U', :'C', 'DEPOSIT'), 'portfolio not found');
INSERT INTO r SELECT 'other owner movement id rejected',
  pg_temp.expect_error(format('SELECT delete_capital_movement(%L,%L,%L)', '22222222-2222-4222-8222-222222222222', :'C', (:'d1'::jsonb->>'id')), 'capital movement not found');
INSERT INTO r SELECT 'type change rejected',
  pg_temp.expect_error(format('SELECT save_capital_movement(%L,%L,%L,%L,5,now(),NULL)', :'U', :'A', (:'d1'::jsonb->>'id'), 'WITHDRAW'), 'capital movement type cannot change');
INSERT INTO r SELECT 'three decimals rejected',
  pg_temp.expect_error(format('SELECT save_capital_movement(%L,%L,NULL,%L,1.005,now(),NULL)', :'U', :'A', 'DEPOSIT'), 'invalid capital amount');
INSERT INTO r SELECT 'future time rejected',
  pg_temp.expect_error(format('SELECT save_capital_movement(%L,%L,NULL,%L,1,now() + interval ''3 days'',NULL)', :'U', :'A', 'DEPOSIT'), 'capital time is in the future');
-- delete deposit reverses
SELECT delete_capital_movement(:'U', :'A', (:'d1'::jsonb->>'id')::uuid) AS x1 \gset
INSERT INTO r SELECT 'delete deposit reverses dime and capital',
  (:'x1'::jsonb->>'dime_balance')::numeric = 120 AND (:'x1'::jsonb->>'initial_capital')::numeric = 920;
INSERT INTO r SELECT 'setup: deposit 30 into B',
  (SELECT save_capital_movement(:'U', :'B', NULL, 'DEPOSIT', 30, now(), NULL)) IS NOT NULL;
-- B: dime 80; spend via trade then delete deposit
SELECT record_synced_trade_at(:'U', :'B', 'BUY', 'TEST', 1, 70, 0, (now() AT TIME ZONE 'Asia/Bangkok')::date, NULL, :'K', now()) AS t1 \gset
INSERT INTO r SELECT 'trade with time recorded',
  (SELECT count(*) FROM portfolio_transaction_times WHERE transaction_id = (:'t1'::jsonb->>'transaction_id')::uuid) = 1
  AND (SELECT dime_balance FROM user_settings WHERE portfolio_id = :'B') = 10;
INSERT INTO r SELECT 'deleting deposit after spending rejected',
  pg_temp.expect_error(format('SELECT delete_capital_movement(%L,%L,%L)', :'U', :'B',
    (SELECT id FROM portfolio_capital_movements WHERE portfolio_id = :'B')), 'insufficient dime balance')
  AND (SELECT count(*) FROM portfolio_capital_movements WHERE portfolio_id = :'B') = 1;
INSERT INTO r SELECT 'trade time on another date rejected and no trade written',
  pg_temp.expect_error(format('SELECT record_synced_trade_at(%L,%L,%L,%L,1,1,0,%L,NULL,%L,%L)', :'U', :'B', 'BUY', 'TEST', '2026-01-01', 'local-test-key', '2026-01-02T12:00:00+07:00'), 'execution time does not match trade date')
  AND (SELECT count(*) FROM portfolio_transactions WHERE portfolio_id = :'B') = 1;
-- correction capability survives (no column added to portfolio_transactions)
INSERT INTO r SELECT 'correction capability still available after timed trade',
  (SELECT count(*) FROM get_trade_correction_capability(:'U', :'B', :'K')) = 1;
-- manual ledger with time, then clear time
SELECT save_portfolio_transaction_at(:'U', :'A', NULL, 'DIVIDEND', 'TEST', NULL, NULL, NULL, 1.5, '2026-12-03', NULL, :'K', '2026-12-03T20:00:00+07:00') AS m1 \gset
INSERT INTO r SELECT 'manual row time stored', (SELECT count(*) FROM portfolio_transaction_times WHERE transaction_id = :'m1') = 1;
SELECT save_portfolio_transaction_at(:'U', :'A', :'m1', 'DIVIDEND', 'TEST', NULL, NULL, NULL, 1.5, '2026-12-03', NULL, :'K', NULL) AS m2 \gset
INSERT INTO r SELECT 'manual row time cleared', (SELECT count(*) FROM portfolio_transaction_times WHERE transaction_id = :'m1') = 0;
-- direct writes blocked for service_role
INSERT INTO r SELECT 'service_role cannot insert directly',
  pg_temp.expect_error(format('INSERT INTO portfolio_capital_movements(user_id,portfolio_id,movement_type,amount,occurred_at) VALUES (%L,%L,%L,1,now())', :'U', :'A', 'DEPOSIT'), 'permission denied');
INSERT INTO r SELECT 'service_role cannot call internal helper',
  pg_temp.expect_error(format('SELECT apply_capital_totals(%L,%L,0)', :'U', :'A'), 'permission denied');
RESET ROLE;

-- RLS: owner reads own rows only
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false) \gset
INSERT INTO r SELECT 'RLS: other owner sees only own rows',
  (SELECT count(*) FROM portfolio_capital_movements) = 1 AND (SELECT count(*) FROM portfolio_transaction_times) = 0;
INSERT INTO r SELECT 'authenticated cannot call RPC',
  pg_temp.expect_error(format('SELECT save_capital_movement(%L,%L,NULL,%L,5,now(),NULL)', '22222222-2222-4222-8222-222222222222', :'C', 'DEPOSIT'), 'permission denied');
INSERT INTO r SELECT 'authenticated cannot insert',
  pg_temp.expect_error(format('INSERT INTO portfolio_capital_movements(user_id,portfolio_id,movement_type,amount,occurred_at) VALUES (%L,%L,%L,1,now())', '22222222-2222-4222-8222-222222222222', :'C', 'DEPOSIT'), 'permission denied');
RESET ROLE;
SET ROLE anon;
INSERT INTO r SELECT 'anon cannot read', pg_temp.expect_error('SELECT count(*) FROM portfolio_capital_movements', 'permission denied');
RESET ROLE;

-- totals consistent
INSERT INTO r SELECT 'initial_capital equals movement sum everywhere',
  NOT EXISTS (SELECT 1 FROM user_settings s JOIN (SELECT user_id, portfolio_id, SUM(CASE movement_type WHEN 'WITHDRAW' THEN -amount ELSE amount END) t
    FROM portfolio_capital_movements GROUP BY 1,2) m USING (user_id, portfolio_id) WHERE s.initial_capital <> m.t);

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name FROM r;
SELECT 'TOTAL ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM r;

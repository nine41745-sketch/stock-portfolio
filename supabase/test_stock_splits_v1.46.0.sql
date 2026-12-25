-- Disposable Local only (v1.46.0). Never run against Cloud.
-- Plain SQL (no psql commands). Needs a database that went through BOOTSTRAP.md including migration_stock_splits_v1.46.0.sql.
-- Uses made-up owners and rolls everything back. The first failed check raises an exception; success ends with "PASS".
BEGIN;
INSERT INTO auth.users(id, email) VALUES
  ('51111111-1111-4111-8111-111111111111', 'split-a@example.test'), ('52222222-2222-4222-8222-222222222222', 'split-b@example.test');
INSERT INTO public.portfolios(id, user_id, name, is_default) VALUES
  ('5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '51111111-1111-4111-8111-111111111111', 'split A', TRUE),
  ('5bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '52222222-2222-4222-8222-222222222222', 'split B', TRUE)
ON CONFLICT DO NOTHING;
UPDATE public.user_settings SET dime_balance = 200000 WHERE portfolio_id IN ('5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '5bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
INSERT INTO public.user_settings(user_id, portfolio_id, dime_balance) VALUES
  ('51111111-1111-4111-8111-111111111111', '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 200000),
  ('52222222-2222-4222-8222-222222222222', '5bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 200000)
ON CONFLICT (user_id, portfolio_id) DO NOTHING;

CREATE FUNCTION pg_temp.ok(p_ok BOOLEAN, p_name TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_name; END IF; END $$;
CREATE FUNCTION pg_temp.fails(p_sql TEXT, p_needle TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN
    IF position(p_needle IN SQLERRM) = 0 THEN RAISE EXCEPTION 'FAIL: expected "%" but got "%"', p_needle, SQLERRM; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL: expected "%" but it succeeded: %', p_needle, p_sql;
END $$;
CREATE FUNCTION pg_temp.trade(p_type TEXT, p_symbol TEXT, p_shares NUMERIC, p_price NUMERIC, p_date DATE) RETURNS JSONB LANGUAGE sql AS $$
  SELECT public.record_synced_trade('51111111-1111-4111-8111-111111111111', '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', p_type, p_symbol, p_shares, p_price, 0, p_date, NULL, 'k') $$;
CREATE FUNCTION pg_temp.split(p_symbol TEXT, p_date DATE, p_n INTEGER, p_d INTEGER, p_mode TEXT DEFAULT 'ADJUSTED', p_dry BOOLEAN DEFAULT FALSE, p_expected NUMERIC DEFAULT NULL, p_before UUID[] DEFAULT NULL, p_after UUID[] DEFAULT NULL) RETURNS JSONB LANGUAGE sql AS $$
  SELECT public.record_stock_split('51111111-1111-4111-8111-111111111111', '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', p_symbol, p_date, p_n, p_d, p_mode, p_expected, p_dry, 'k', p_before, p_after) $$;
CREATE FUNCTION pg_temp.trade_at(p_type TEXT, p_symbol TEXT, p_shares NUMERIC, p_price NUMERIC, p_at TIMESTAMPTZ) RETURNS JSONB LANGUAGE sql AS $$
  SELECT public.record_synced_trade_at('51111111-1111-4111-8111-111111111111', '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', p_type, p_symbol, p_shares, p_price, 0, (p_at AT TIME ZONE 'Asia/Bangkok')::date, NULL, 'k', p_at) $$;
CREATE FUNCTION pg_temp.rows_of(p_symbol TEXT, p_date DATE, p_type TEXT DEFAULT 'BUY') RETURNS UUID[] LANGUAGE sql AS $$
  SELECT array_agg(id) FROM public.portfolio_transactions WHERE portfolio_id = '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND symbol = p_symbol AND trade_date = p_date AND transaction_type = p_type $$;
CREATE FUNCTION pg_temp.undo(p_id TEXT, p_record_only BOOLEAN DEFAULT FALSE) RETURNS JSONB LANGUAGE sql AS $$
  SELECT public.undo_stock_split('51111111-1111-4111-8111-111111111111', '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', p_id::uuid, p_record_only, 'k') $$;
CREATE FUNCTION pg_temp.held(p_symbol TEXT) RETURNS NUMERIC LANGUAGE sql AS $$
  SELECT shares FROM public.holdings WHERE portfolio_id = '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND symbol = p_symbol $$;
CREATE FUNCTION pg_temp.cost(p_symbol TEXT) RETURNS NUMERIC LANGUAGE sql AS $$
  SELECT extensions.pgp_sym_decrypt(cost_basis_enc::bytea, 'k')::numeric FROM public.holdings WHERE portfolio_id = '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND symbol = p_symbol $$;
CREATE FUNCTION pg_temp.cash() RETURNS NUMERIC LANGUAGE sql AS $$
  SELECT dime_balance FROM public.user_settings WHERE portfolio_id = '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' $$;

DO $test$
DECLARE r JSONB; s2 JSONB; c NUMERIC; rows_before TEXT; o UUID := '51111111-1111-4111-8111-111111111111'; p UUID := '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
BEGIN
  -- 10:1
  PERFORM pg_temp.trade('BUY', 'TEN', 6, 1000, '2026-01-05'); PERFORM pg_temp.trade('BUY', 'TEN', 4, 1000, '2026-02-05');
  c := pg_temp.cash();
  SELECT string_agg(to_jsonb(t)::text, ',' ORDER BY t.id) INTO rows_before FROM public.portfolio_transactions t;
  PERFORM pg_temp.ok((SELECT count(*) FROM public.get_trade_correction_capability(o, p, 'k')) = 1, 'latest trade can be corrected before the split');
  r := pg_temp.split('TEN', '2026-06-10', 10, 1, 'ADJUSTED', TRUE, 10);
  PERFORM pg_temp.ok((r->>'shares_after')::numeric = 100 AND (r->>'cost_before')::numeric = 1000 AND (r->>'cost_after')::numeric = 100, 'preview numbers');
  PERFORM pg_temp.ok(pg_temp.held('TEN') = 10 AND NOT EXISTS (SELECT 1 FROM public.portfolio_stock_splits), 'preview writes nothing');
  r := pg_temp.split('TEN', '2026-06-10', 10, 1, 'ADJUSTED', FALSE, 10);
  PERFORM pg_temp.ok(pg_temp.held('TEN') = 100 AND pg_temp.cost('TEN') = 100, '10:1 multiplies shares and divides cost');
  PERFORM pg_temp.ok(pg_temp.cash() = c, 'cash unchanged');
  PERFORM pg_temp.ok((SELECT string_agg(to_jsonb(t)::text, ',' ORDER BY t.id) FROM public.portfolio_transactions t) = rows_before, 'ledger rows unchanged');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.get_trade_correction_capability(o, p, 'k')) = 0, 'correction of an older trade closes after a split');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('TEN', '2026-06-10', 10, 1)$q$, 'split already recorded');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('TEN', '2026-06-15', 10, 1)$q$, 'split already recorded');
  PERFORM pg_temp.undo(r->>'id');
  PERFORM pg_temp.ok(pg_temp.held('TEN') = 10 AND pg_temp.cost('TEN') = 1000 AND NOT EXISTS (SELECT 1 FROM public.portfolio_stock_splits), 'undo restores the holding');

  -- a trade after the split blocks undo; a second split works on top
  r := pg_temp.split('TEN', '2026-06-10', 10, 1);
  PERFORM pg_temp.trade('SELL', 'TEN', 50, 120, '2026-07-01');
  PERFORM pg_temp.fails(format('SELECT pg_temp.undo(%L)', r->>'id'), 'holding changed after split');
  s2 := pg_temp.split('TEN', '2026-08-01', 1, 5);
  PERFORM pg_temp.ok(pg_temp.held('TEN') = 10 AND pg_temp.cost('TEN') = 500, '1:5 on top of 10:1 after a sale');
  PERFORM pg_temp.fails(format('SELECT pg_temp.undo(%L)', r->>'id'), 'undo the newer split first');
  PERFORM pg_temp.undo(s2->>'id');
  PERFORM pg_temp.ok(pg_temp.held('TEN') = 50 AND pg_temp.cost('TEN') = 100, 'undo of the newer split');

  -- a purchase already recorded in new shares is not multiplied; total cost stays
  PERFORM pg_temp.trade('BUY', 'MIX', 10, 1000, '2026-01-05'); PERFORM pg_temp.trade('BUY', 'MIX', 20, 110, '2026-06-10');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('MIX', '2026-06-10', 10, 1)$q$, 'same day trades need an answer');
  PERFORM pg_temp.fails(format('SELECT pg_temp.split(''MIX'', ''2026-06-10'', 10, 1, ''ADJUSTED'', FALSE, NULL, %L, %L)', pg_temp.rows_of('MIX', '2026-06-10'), pg_temp.rows_of('MIX', '2026-06-10')), 'same day trades need an answer');
  PERFORM pg_temp.fails(format('SELECT pg_temp.split(''MIX'', ''2026-06-10'', 10, 1, ''ADJUSTED'', FALSE, NULL, %L, %L)', pg_temp.rows_of('MIX', '2026-01-05'), pg_temp.rows_of('MIX', '2026-06-10')), 'same day trades need an answer');
  r := pg_temp.split('MIX', '2026-06-10', 10, 1, 'ADJUSTED', TRUE, 30, pg_temp.rows_of('MIX', '2026-06-10'));
  PERFORM pg_temp.ok((r->>'shares_after')::numeric = 300, 'the same purchase placed before the split is multiplied');
  PERFORM pg_temp.split('MIX', '2026-06-10', 10, 1, 'ADJUSTED', FALSE, 30, NULL, pg_temp.rows_of('MIX', '2026-06-10'));
  PERFORM pg_temp.ok(pg_temp.held('MIX') = 120 AND abs(pg_temp.cost('MIX') * 120 - 12200) < 0.000001, 'purchase placed after the split counts as new shares');

  -- the Bangkok date of a trade can be the split day while New York still has the day before
  PERFORM pg_temp.trade('BUY', 'NIGHT', 10, 1000, '2026-01-05');
  PERFORM pg_temp.trade_at('BUY', 'NIGHT', 5, 1000, '2026-06-09 14:00 America/New_York');
  PERFORM pg_temp.trade_at('SELL', 'NIGHT', 3, 1100, '2026-06-09 15:00 America/New_York');
  PERFORM pg_temp.trade_at('BUY', 'NIGHT', 2, 110, '2026-06-10 10:00 America/New_York');
  PERFORM pg_temp.split('NIGHT', '2026-06-10', 10, 1);
  PERFORM pg_temp.ok(pg_temp.held('NIGHT') = 122 AND abs(pg_temp.cost('NIGHT') * 122 - 12220) < 0.000001, 'times decide which side of the split a trade is on');
  -- without a time the answer decides, and it is kept: 10 + 5 old shares are 150 new ones
  PERFORM pg_temp.trade('BUY', 'ASKED', 10, 1000, '2026-01-05'); PERFORM pg_temp.trade('BUY', 'ASKED', 5, 1000, '2026-06-10');
  r := pg_temp.split('ASKED', '2026-06-10', 10, 1, 'ADJUSTED', FALSE, 15, pg_temp.rows_of('ASKED', '2026-06-10'));
  PERFORM pg_temp.ok(pg_temp.held('ASKED') = 150 AND pg_temp.cost('ASKED') = 100 AND stock_split_internal.ledger_shares(o, p, 'ASKED', NULL, NULL, NULL, NULL) = 150, 'answer: before the split');
  -- the first purchase ever can be in that night
  PERFORM pg_temp.trade_at('BUY', 'FIRST', 5, 1000, '2026-06-09 14:00 America/New_York');
  PERFORM pg_temp.split('FIRST', '2026-06-10', 10, 1);
  PERFORM pg_temp.ok(pg_temp.held('FIRST') = 50, 'first purchase in the night before the split');
  -- a sale already recorded after the split stops
  PERFORM pg_temp.trade('BUY', 'SOLD', 10, 1000, '2026-01-05'); PERFORM pg_temp.trade('SELL', 'SOLD', 5, 110, '2026-06-11');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('SOLD', '2026-06-10', 10, 1)$q$, 'sell after split date');

  -- reverse split with fractions: 1:3 of three small lots
  PERFORM pg_temp.trade('BUY', 'REV', 1, 9, '2026-01-05'); PERFORM pg_temp.trade('BUY', 'REV', 1, 9, '2026-01-06'); PERFORM pg_temp.trade('BUY', 'REV', 0.00000001, 9, '2026-01-07');
  PERFORM pg_temp.split('REV', '2026-02-01', 1, 3);
  PERFORM pg_temp.ok(pg_temp.held('REV') = 0.66666667 AND abs(pg_temp.cost('REV') * 0.66666667 - 18.00000009) < 0.000001, 'reverse split rounds the total once');
  PERFORM pg_temp.ok(stock_split_internal.scale_shares(0.00000001, 1, 2) = 0.00000001 AND stock_split_internal.scale_shares(0.00000003, 1, 2) = 0.00000002
    AND stock_split_internal.scale_shares(1.5, 3, 2) = 2.25 AND stock_split_internal.scale_shares(-1, 1, 3) = -0.33333333, 'half up like scaleShares()');

  -- the owner already fixed the holding by hand
  PERFORM pg_temp.trade('BUY', 'HAND', 10, 1000, '2026-01-05');
  UPDATE public.holdings SET shares = 100 WHERE portfolio_id = p AND symbol = 'HAND';
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('HAND', '2026-06-10', 10, 1)$q$, 'holding already adjusted');
  UPDATE public.holdings SET shares = 10 WHERE portfolio_id = p AND symbol = 'HAND';
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('HAND', '2026-06-10', 10, 1, 'LEDGER_ONLY')$q$, 'holding not adjusted yet');
  UPDATE public.holdings SET shares = 100 WHERE portfolio_id = p AND symbol = 'HAND';
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('HAND', '2026-06-10', 10, 1, 'LEDGER_ONLY', FALSE, 99)$q$, 'holding changed');
  r := pg_temp.split('HAND', '2026-06-10', 10, 1, 'LEDGER_ONLY', TRUE);
  PERFORM pg_temp.ok((r->>'shares_now')::numeric = 100 AND (r->>'shares_ledger')::numeric = 100, 'ledger-only preview shows both numbers');
  r := pg_temp.split('HAND', '2026-06-10', 10, 1, 'LEDGER_ONLY');
  PERFORM pg_temp.ok(pg_temp.held('HAND') = 100, 'ledger-only leaves the holding');
  PERFORM pg_temp.undo(r->>'id');
  UPDATE public.holdings SET shares = 37 WHERE portfolio_id = p AND symbol = 'HAND';
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('HAND', '2026-06-10', 10, 1)$q$, 'ledger does not match holding');
  PERFORM pg_temp.split('HAND', '2026-06-10', 10, 1, 'DISMISSED');
  PERFORM pg_temp.ok(pg_temp.held('HAND') = 37 AND stock_split_internal.ledger_shares(o, p, 'HAND', NULL, NULL, NULL, NULL) = 10, 'dismissed split is never applied');

  -- a holding without any ledger row
  PERFORM public.upsert_holding(o, p, 'BARE', 7, 30, 'k', NULL, FALSE);
  PERFORM pg_temp.split('BARE', '2026-06-10', 3, 2);
  PERFORM pg_temp.ok(pg_temp.held('BARE') = 10.5 AND pg_temp.cost('BARE') = 20, '3:2 without ledger rows');
  PERFORM public.upsert_holding(o, p, 'NOCOST', 7, NULL, 'k', NULL, FALSE);
  PERFORM pg_temp.split('NOCOST', '2026-06-10', 2, 1);
  PERFORM pg_temp.ok(pg_temp.held('NOCOST') = 14 AND pg_temp.cost('NOCOST') IS NULL, 'missing cost stays missing');

  -- shares without ledger rows, then a purchase after the split: the owner fixes the holding, the split can still be recorded
  PERFORM public.upsert_holding(o, p, 'PART', 10, 1000, 'k', NULL, FALSE);
  UPDATE public.holdings SET created_at = '2026-01-05' WHERE portfolio_id = p AND symbol = 'PART';
  PERFORM pg_temp.trade('BUY', 'PART', 1, 100, '2026-06-12');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('PART', '2026-06-10', 10, 1)$q$, 'ledger does not match holding');
  r := pg_temp.split('PART', '2026-06-10', 10, 1, 'LEDGER_ONLY', TRUE);
  PERFORM pg_temp.ok((r->>'shares_now')::numeric = 11 AND r->>'shares_ledger' IS NULL, 'the ledger cannot tell the right number');
  UPDATE public.holdings SET shares = 101 WHERE portfolio_id = p AND symbol = 'PART';
  PERFORM pg_temp.split('PART', '2026-06-10', 10, 1, 'LEDGER_ONLY');
  PERFORM pg_temp.ok(pg_temp.held('PART') = 101, 'holding stays as the owner set it');

  -- a wrong ratio followed by a trade: remove the record only, fix the holding, record the right ratio
  PERFORM pg_temp.trade('BUY', 'WRONG', 10, 1000, '2026-01-05');
  r := pg_temp.split('WRONG', '2026-06-10', 5, 1);
  PERFORM public.upsert_holding(o, p, 'WRONG', 50, 200, 'k', NULL, FALSE);
  PERFORM pg_temp.undo(r->>'id');
  PERFORM pg_temp.ok(pg_temp.held('WRONG') = 10 AND pg_temp.cost('WRONG') = 1000, 'saving the same numbers again does not block undo');
  r := pg_temp.split('WRONG', '2026-06-10', 5, 1);
  PERFORM public.upsert_holding(o, p, 'WRONG', 50, 201, 'k', NULL, FALSE);
  PERFORM pg_temp.fails(format('SELECT pg_temp.undo(%L)', r->>'id'), 'holding changed after split');
  PERFORM public.upsert_holding(o, p, 'WRONG', 50, 200, 'k', NULL, FALSE);
  PERFORM pg_temp.trade('BUY', 'WRONG', 1, 100, '2026-06-12');
  PERFORM pg_temp.fails(format('SELECT pg_temp.undo(%L)', r->>'id'), 'holding changed after split');
  PERFORM pg_temp.undo(r->>'id', TRUE);
  PERFORM pg_temp.ok(pg_temp.held('WRONG') = 51, 'record-only removal leaves the holding');
  UPDATE public.holdings SET shares = 101 WHERE portfolio_id = p AND symbol = 'WRONG';
  PERFORM pg_temp.split('WRONG', '2026-06-10', 10, 1, 'LEDGER_ONLY');
  PERFORM pg_temp.ok(stock_split_internal.ledger_shares(o, p, 'WRONG', NULL, NULL, NULL, NULL) = 101, 'the right ratio can be recorded');

  -- guards
  PERFORM pg_temp.trade('BUY', 'LATE', 10, 10, '2026-07-01');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('LATE', '2026-06-10', 10, 1)$q$, 'no shares before split date');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('NONE', '2026-06-10', 10, 1)$q$, 'no shares before split date');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('LATE', '2026-07-05', 10, 1, 'ADJUSTED', FALSE, 11)$q$, 'holding changed');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('LATE', (now() + interval '3 days')::date, 10, 1)$q$, 'split date is in the future');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('LATE', '2026-07-05', 2, 2)$q$, 'invalid split input');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('LATE', '2026-07-05', 0, 1)$q$, 'invalid split input');
  PERFORM pg_temp.fails($q$SELECT pg_temp.split('LATE', '2026-07-05', 2, 1, 'OTHER')$q$, 'invalid split input');
  PERFORM pg_temp.fails($q$SELECT public.record_stock_split('52222222-2222-4222-8222-222222222222', '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'LATE', '2026-07-05', 10, 1, 'ADJUSTED', NULL, FALSE, 'k', NULL, NULL)$q$, 'portfolio not found');
  r := pg_temp.split('LATE', '2026-07-05', 2, 1);
  PERFORM pg_temp.fails(format('SELECT public.undo_stock_split(%L, %L, %L, TRUE, ''k'')', '52222222-2222-4222-8222-222222222222', '5bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', r->>'id'), 'split not found');
  PERFORM pg_temp.fails(format('SELECT public.undo_stock_split(%L, %L, %L, TRUE, ''k'')', '52222222-2222-4222-8222-222222222222', '5aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', r->>'id'), 'split not found');
  PERFORM pg_temp.ok(abs(pg_temp.cash() - (200000 - 6000 - 4000 + 6000 - 10000 - 2200 - 10000 + 550 - 18 - 10000 - 100
    - 10000 - 5000 + 3300 - 220 - 10000 - 5000 - 5000 - 100 - 10000 - 100)) < 0.01, 'only the trades moved cash');
END
$test$;

-- Roles: clients get nothing, the server reads and calls the two RPCs but cannot write the table or use the helpers.
SET LOCAL ROLE authenticated;
SELECT pg_temp.fails('SELECT 1 FROM public.portfolio_stock_splits', 'permission denied');
SELECT pg_temp.fails($q$SELECT public.undo_stock_split(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), FALSE, 'k')$q$, 'permission denied');
SELECT pg_temp.fails($q$SELECT pg_temp.split('TEN', '2026-06-10', 10, 1)$q$, 'permission denied');
SET LOCAL ROLE anon;
SELECT pg_temp.fails('SELECT 1 FROM public.portfolio_stock_splits', 'permission denied');
SELECT pg_temp.fails($q$SELECT public.undo_stock_split(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), FALSE, 'k')$q$, 'permission denied');
SET LOCAL ROLE service_role;
SELECT pg_temp.fails('DELETE FROM public.portfolio_stock_splits', 'permission denied');
SELECT pg_temp.fails('SELECT stock_split_internal.scale_shares(1, 2, 1)', 'permission denied');
SELECT pg_temp.ok((SELECT count(*) FROM public.portfolio_stock_splits) > 0, 'server can read splits');
SELECT pg_temp.fails($q$SELECT public.undo_stock_split(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), FALSE, 'k')$q$, 'split not found');
RESET ROLE;
SELECT 'PASS' AS result;
ROLLBACK;

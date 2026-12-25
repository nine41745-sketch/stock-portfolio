-- v1.46.0 Stock splits
-- Additive only: one table, one private schema with two helpers, two service-role RPCs. No existing table, function or row changes.
-- A split is an event: ledger rows keep the shares and prices of their own day, and the app converts them when it calculates.
-- Recording a split in ADJUSTED mode rewrites one holding (shares and encrypted average cost) so that total cost stays the same.
-- Dime cash is never touched. Correcting the latest synced trade closes by itself afterwards, because it requires an unchanged holding.
-- Cloud Apply is a separately approved operation. Run before the v1.46.0 code is promoted; older code ignores the table.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

DO $preflight$
BEGIN
  IF to_regclass('public.portfolios') IS NULL OR to_regclass('public.holdings') IS NULL
     OR to_regclass('public.user_settings') IS NULL OR to_regclass('public.portfolio_transactions') IS NULL THEN
    RAISE EXCEPTION 'v1.46.0 requires the multi-portfolio schema';
  END IF;
  IF (SELECT numeric_scale FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'holdings' AND column_name = 'shares') IS DISTINCT FROM 8 THEN
    RAISE EXCEPTION 'v1.46.0 requires share precision v1.41.63';
  END IF;
END
$preflight$;

CREATE TABLE IF NOT EXISTS public.portfolio_stock_splits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq BIGINT GENERATED ALWAYS AS IDENTITY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  portfolio_id UUID NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL CHECK (symbol ~ '^[A-Z0-9][A-Z0-9.-]{0,14}$'),
  effective_date DATE NOT NULL,
  numerator INTEGER NOT NULL CHECK (numerator BETWEEN 1 AND 10000),
  denominator INTEGER NOT NULL CHECK (denominator BETWEEN 1 AND 10000),
  mode TEXT NOT NULL CHECK (mode IN ('ADJUSTED', 'LEDGER_ONLY', 'DISMISSED')),
  -- Undo snapshot, ADJUSTED only. The cost stays encrypted.
  holding_id UUID,
  shares_before NUMERIC(18,8),
  shares_after NUMERIC(18,8),
  cost_before_enc TEXT,
  cost_after_enc TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT portfolio_stock_splits_ratio_check CHECK (numerator <> denominator),
  CONSTRAINT portfolio_stock_splits_snapshot_check CHECK (
    (mode = 'ADJUSTED') = (holding_id IS NOT NULL AND shares_before IS NOT NULL AND shares_after IS NOT NULL)
  ),
  UNIQUE (user_id, portfolio_id, symbol, effective_date)
);
-- No client access at all: the server reads with the service role after checking the owner, and only the RPCs below write.
ALTER TABLE public.portfolio_stock_splits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.portfolio_stock_splits FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.portfolio_stock_splits TO service_role;
DO $sequence$
BEGIN
  EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC, anon, authenticated, service_role', pg_get_serial_sequence('public.portfolio_stock_splits', 'seq'));
END
$sequence$;

CREATE SCHEMA IF NOT EXISTS stock_split_internal;
REVOKE ALL ON SCHEMA stock_split_internal FROM PUBLIC, anon, authenticated, service_role;

-- Must equal scaleShares() in lib/performance.ts: half up at the 8th decimal, in whole units of 0.00000001.
CREATE OR REPLACE FUNCTION stock_split_internal.scale_shares(p_shares NUMERIC, p_numerator INTEGER, p_denominator INTEGER)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT sign(p_shares) * div(2 * round(abs(p_shares) * 100000000) * p_numerator + p_denominator, 2::numeric * p_denominator) / 100000000
$$;

-- Ledger shares of one symbol after its recorded splits, plus one extra split when given. Same order as replayLedgerShares():
-- by date, and a split comes before the trades of its own day.
CREATE OR REPLACE FUNCTION stock_split_internal.ledger_shares(
  p_user_id UUID, p_portfolio_id UUID, p_symbol TEXT, p_date DATE, p_numerator INTEGER, p_denominator INTEGER
) RETURNS NUMERIC LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v_total NUMERIC := 0; e RECORD;
BEGIN
  FOR e IN
    SELECT * FROM (
      SELECT t.trade_date AS day, 1 AS kind, sum(CASE WHEN t.transaction_type = 'SELL' THEN -t.shares ELSE t.shares END) AS shares, 0 AS n, 0 AS d
      FROM public.portfolio_transactions t
      WHERE t.user_id = p_user_id AND t.portfolio_id = p_portfolio_id AND t.symbol = p_symbol
        AND t.transaction_type IN ('BUY', 'SELL', 'OPENING_POSITION')
      GROUP BY t.trade_date
      UNION ALL
      SELECT s.effective_date, 0, NULL, s.numerator, s.denominator
      FROM public.portfolio_stock_splits s
      WHERE s.user_id = p_user_id AND s.portfolio_id = p_portfolio_id AND s.symbol = p_symbol AND s.mode <> 'DISMISSED'
      UNION ALL
      SELECT p_date, 0, NULL, p_numerator, p_denominator WHERE p_date IS NOT NULL
    ) events ORDER BY day, kind
  LOOP
    IF e.kind = 0 THEN v_total := stock_split_internal.scale_shares(v_total, e.n, e.d);
    ELSE v_total := v_total + e.shares; END IF;
  END LOOP;
  RETURN v_total;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_stock_split(
  p_user_id UUID, p_portfolio_id UUID, p_symbol TEXT, p_effective_date DATE, p_numerator INTEGER, p_denominator INTEGER,
  p_mode TEXT, p_expected_shares NUMERIC, p_dry_run BOOLEAN, p_enc_key TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_symbol TEXT := upper(btrim(p_symbol));
  v_holding public.holdings%ROWTYPE;
  v_has_holding BOOLEAN;
  v_has_rows BOOLEAN;
  v_unadjusted NUMERIC;
  v_adjusted NUMERIC;
  v_after NUMERIC;
  v_cost NUMERIC;
  v_cost_after NUMERIC;
  v_cost_enc TEXT;
  v_id UUID;
BEGIN
  IF p_user_id IS NULL OR p_portfolio_id IS NULL OR p_effective_date IS NULL OR p_dry_run IS NULL OR p_enc_key IS NULL OR p_enc_key = ''
     OR v_symbol IS NULL OR v_symbol !~ '^[A-Z0-9][A-Z0-9.-]{0,14}$'
     OR p_numerator IS NULL OR p_denominator IS NULL OR p_numerator NOT BETWEEN 1 AND 10000 OR p_denominator NOT BETWEEN 1 AND 10000
     OR p_numerator = p_denominator OR p_mode IS NULL OR p_mode NOT IN ('ADJUSTED', 'LEDGER_ONLY', 'DISMISSED') THEN
    RAISE EXCEPTION 'invalid split input';
  END IF;
  IF p_effective_date > (clock_timestamp() AT TIME ZONE 'America/New_York')::date THEN RAISE EXCEPTION 'split date is in the future'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = p_portfolio_id AND p.user_id = p_user_id) THEN
    RAISE EXCEPTION 'portfolio not found';
  END IF;

  -- Same lock order as record_synced_trade: portfolio cash row, then the holding. A preview takes no lock.
  IF NOT p_dry_run THEN
    INSERT INTO public.user_settings (user_id, portfolio_id, dime_balance) VALUES (p_user_id, p_portfolio_id, 0)
    ON CONFLICT (user_id, portfolio_id) DO NOTHING;
    PERFORM 1 FROM public.user_settings s WHERE s.user_id = p_user_id AND s.portfolio_id = p_portfolio_id FOR UPDATE;
    SELECT * INTO v_holding FROM public.holdings h
    WHERE h.user_id = p_user_id AND h.portfolio_id = p_portfolio_id AND h.symbol = v_symbol FOR UPDATE;
  ELSE
    SELECT * INTO v_holding FROM public.holdings h
    WHERE h.user_id = p_user_id AND h.portfolio_id = p_portfolio_id AND h.symbol = v_symbol;
  END IF;
  v_has_holding := FOUND AND v_holding.shares > 0;

  IF EXISTS (SELECT 1 FROM public.portfolio_stock_splits s
      WHERE s.user_id = p_user_id AND s.portfolio_id = p_portfolio_id AND s.symbol = v_symbol
        AND s.effective_date BETWEEN p_effective_date - 7 AND p_effective_date + 7) THEN
    RAISE EXCEPTION 'split already recorded';
  END IF;

  IF p_mode <> 'DISMISSED' THEN
    v_has_rows := EXISTS (SELECT 1 FROM public.portfolio_transactions t
      WHERE t.user_id = p_user_id AND t.portfolio_id = p_portfolio_id AND t.symbol = v_symbol
        AND t.transaction_type IN ('BUY', 'SELL', 'OPENING_POSITION'));
    IF v_has_rows AND NOT EXISTS (SELECT 1 FROM public.portfolio_transactions t
      WHERE t.user_id = p_user_id AND t.portfolio_id = p_portfolio_id AND t.symbol = v_symbol
        AND t.transaction_type IN ('BUY', 'OPENING_POSITION') AND t.trade_date < p_effective_date) THEN
      RAISE EXCEPTION 'no shares before split date';
    END IF;
    IF NOT v_has_rows AND NOT v_has_holding THEN RAISE EXCEPTION 'no shares before split date'; END IF;
  END IF;

  IF p_mode = 'ADJUSTED' THEN
    IF NOT v_has_holding THEN RAISE EXCEPTION 'holding not found'; END IF;
    IF p_expected_shares IS NOT NULL AND p_expected_shares IS DISTINCT FROM v_holding.shares THEN RAISE EXCEPTION 'holding changed'; END IF;
    IF v_has_rows THEN
      v_unadjusted := stock_split_internal.ledger_shares(p_user_id, p_portfolio_id, v_symbol, NULL, NULL, NULL);
      v_adjusted := stock_split_internal.ledger_shares(p_user_id, p_portfolio_id, v_symbol, p_effective_date, p_numerator, p_denominator);
      IF v_adjusted = v_unadjusted THEN RAISE EXCEPTION 'no shares before split date'; END IF;
      IF abs(v_holding.shares - v_unadjusted) > 0.000000005 THEN
        IF abs(v_holding.shares - v_adjusted) <= 0.000001 THEN RAISE EXCEPTION 'holding already adjusted'; END IF;
        RAISE EXCEPTION 'ledger does not match holding';
      END IF;
      -- A sale recorded in new shares took its cost out at the old average, so the remaining cost cannot be trusted.
      IF EXISTS (SELECT 1 FROM public.portfolio_transactions t
          WHERE t.user_id = p_user_id AND t.portfolio_id = p_portfolio_id AND t.symbol = v_symbol
            AND t.transaction_type = 'SELL' AND t.trade_date >= p_effective_date) THEN
        RAISE EXCEPTION 'sell after split date';
      END IF;
      v_after := v_adjusted;
    ELSE
      v_after := stock_split_internal.scale_shares(v_holding.shares, p_numerator, p_denominator);
    END IF;
    IF v_after <= 0 OR v_after > 999999999.999999 THEN RAISE EXCEPTION 'invalid split result'; END IF;
    IF v_holding.cost_basis_enc IS NOT NULL THEN
      v_cost := extensions.pgp_sym_decrypt(v_holding.cost_basis_enc::bytea, p_enc_key)::numeric;
      v_cost_after := round(v_cost * v_holding.shares / v_after, 10);
    END IF;
  END IF;

  IF p_dry_run THEN
    RETURN jsonb_build_object('dry_run', TRUE, 'symbol', v_symbol, 'mode', p_mode,
      'shares_before', CASE WHEN p_mode = 'ADJUSTED' THEN v_holding.shares END, 'shares_after', v_after,
      'cost_before', v_cost, 'cost_after', v_cost_after);
  END IF;

  IF p_mode = 'ADJUSTED' THEN
    v_cost_enc := CASE WHEN v_cost_after IS NULL THEN NULL ELSE extensions.pgp_sym_encrypt(v_cost_after::text, p_enc_key)::text END;
    UPDATE public.holdings SET shares = v_after, cost_basis_enc = v_cost_enc, updated_at = clock_timestamp()
    WHERE id = v_holding.id AND user_id = p_user_id AND portfolio_id = p_portfolio_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'holding changed'; END IF;
    INSERT INTO public.portfolio_stock_splits (user_id, portfolio_id, symbol, effective_date, numerator, denominator, mode,
      holding_id, shares_before, shares_after, cost_before_enc, cost_after_enc)
    VALUES (p_user_id, p_portfolio_id, v_symbol, p_effective_date, p_numerator, p_denominator, p_mode,
      v_holding.id, v_holding.shares, v_after, v_holding.cost_basis_enc, v_cost_enc)
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.portfolio_stock_splits (user_id, portfolio_id, symbol, effective_date, numerator, denominator, mode)
    VALUES (p_user_id, p_portfolio_id, v_symbol, p_effective_date, p_numerator, p_denominator, p_mode)
    RETURNING id INTO v_id;
  END IF;
  RETURN jsonb_build_object('dry_run', FALSE, 'id', v_id, 'symbol', v_symbol, 'mode', p_mode,
    'shares_before', CASE WHEN p_mode = 'ADJUSTED' THEN v_holding.shares END, 'shares_after', v_after,
    'cost_before', v_cost, 'cost_after', v_cost_after);
END;
$$;

-- Undo needs the holding exactly as the split left it, and the newest split of a symbol goes first.
CREATE OR REPLACE FUNCTION public.undo_stock_split(p_user_id UUID, p_portfolio_id UUID, p_split_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_split public.portfolio_stock_splits%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.user_settings s WHERE s.user_id = p_user_id AND s.portfolio_id = p_portfolio_id FOR UPDATE;
  SELECT * INTO v_split FROM public.portfolio_stock_splits s
  WHERE s.id = p_split_id AND s.user_id = p_user_id AND s.portfolio_id = p_portfolio_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'split not found'; END IF;
  IF v_split.mode <> 'DISMISSED' AND EXISTS (SELECT 1 FROM public.portfolio_stock_splits s
      WHERE s.user_id = p_user_id AND s.portfolio_id = p_portfolio_id AND s.symbol = v_split.symbol AND s.mode <> 'DISMISSED' AND s.seq > v_split.seq) THEN
    RAISE EXCEPTION 'undo the newer split first';
  END IF;
  IF v_split.mode = 'ADJUSTED' THEN
    UPDATE public.holdings h SET shares = v_split.shares_before, cost_basis_enc = v_split.cost_before_enc, updated_at = clock_timestamp()
    WHERE h.id = v_split.holding_id AND h.user_id = p_user_id AND h.portfolio_id = p_portfolio_id AND h.symbol = v_split.symbol
      AND h.shares = v_split.shares_after AND h.cost_basis_enc IS NOT DISTINCT FROM v_split.cost_after_enc;
    IF NOT FOUND THEN RAISE EXCEPTION 'holding changed after split'; END IF;
  END IF;
  DELETE FROM public.portfolio_stock_splits s WHERE s.id = v_split.id;
  RETURN jsonb_build_object('symbol', v_split.symbol, 'mode', v_split.mode, 'shares', v_split.shares_before);
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA stock_split_internal FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_stock_split(UUID, UUID, TEXT, DATE, INTEGER, INTEGER, TEXT, NUMERIC, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_stock_split(UUID, UUID, TEXT, DATE, INTEGER, INTEGER, TEXT, NUMERIC, BOOLEAN, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.undo_stock_split(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.undo_stock_split(UUID, UUID, UUID) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- v1.41.62 Capital ledger + trade execution time
-- Additive schema:
--   * public.portfolio_capital_movements: capital history (OPENING / DEPOSIT / WITHDRAW) per portfolio.
--     user_settings.initial_capital becomes the derived total (OPENING + DEPOSIT - WITHDRAW), and each
--     DEPOSIT / WITHDRAW moves user_settings.dime_balance in the same transaction.
--   * public.portfolio_transaction_times: optional execution time for a ledger row.
--     Stored outside public.portfolio_transactions on purpose: get_trade_correction_capability compares
--     to_jsonb(portfolio_transactions) with the recorded ledger_after snapshot, so adding a column there
--     would silently disable correction of the latest synced trade.
-- Data: one OPENING row per portfolio whose initial_capital > 0 (copies the current value; dime_balance untouched).
-- Existing functions, tables and rows are not modified, except that user_settings.initial_capital /
-- dime_balance are written by the new RPCs. Cloud Apply is a separately approved operation.

BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

DO $preflight$
BEGIN
  IF to_regclass('public.portfolios') IS NULL OR to_regclass('public.user_settings') IS NULL
     OR to_regclass('public.portfolio_transactions') IS NULL THEN
    RAISE EXCEPTION 'v1.41.62 requires the multi-portfolio schema';
  END IF;
  IF to_regprocedure('public.record_synced_trade(uuid,uuid,text,text,numeric,numeric,numeric,date,text,text)') IS NULL THEN
    RAISE EXCEPTION 'v1.41.62 requires public.record_synced_trade (atomic trade correction)';
  END IF;
  IF to_regprocedure('public.save_portfolio_transaction(uuid,uuid,uuid,text,text,numeric,numeric,numeric,numeric,date,text,text)') IS NULL THEN
    RAISE EXCEPTION 'v1.41.62 requires the portfolio-scoped save_portfolio_transaction';
  END IF;
END
$preflight$;

-- 1. Capital movements -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.portfolio_capital_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  portfolio_id UUID NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  movement_type TEXT NOT NULL,
  amount NUMERIC(15,2) NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT portfolio_capital_movements_type_check
    CHECK (movement_type IN ('OPENING', 'DEPOSIT', 'WITHDRAW')),
  CONSTRAINT portfolio_capital_movements_amount_check
    CHECK (amount <> 'NaN'::numeric AND amount > 0 AND amount <= 999999999999.99),
  CONSTRAINT portfolio_capital_movements_note_check
    CHECK (note IS NULL OR char_length(note) <= 1000)
);

CREATE INDEX IF NOT EXISTS idx_portfolio_capital_movements_scope
  ON public.portfolio_capital_movements (user_id, portfolio_id, occurred_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_portfolio_capital_movements_opening
  ON public.portfolio_capital_movements (user_id, portfolio_id)
  WHERE movement_type = 'OPENING';

ALTER TABLE public.portfolio_capital_movements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS portfolio_capital_movements_select_own ON public.portfolio_capital_movements;
CREATE POLICY portfolio_capital_movements_select_own
ON public.portfolio_capital_movements
FOR SELECT
TO authenticated
USING (
  auth.uid() = user_id
  AND EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = portfolio_id AND p.user_id = auth.uid())
);
-- Owners can read; every write goes through the service-role RPCs below so cash stays atomic.
REVOKE ALL ON TABLE public.portfolio_capital_movements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.portfolio_capital_movements TO authenticated;
GRANT SELECT ON TABLE public.portfolio_capital_movements TO service_role;

-- 2. Execution time of a ledger row -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.portfolio_transaction_times (
  transaction_id UUID PRIMARY KEY REFERENCES public.portfolio_transactions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  portfolio_id UUID NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  executed_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_portfolio_transaction_times_scope
  ON public.portfolio_transaction_times (user_id, portfolio_id);

ALTER TABLE public.portfolio_transaction_times ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS portfolio_transaction_times_select_own ON public.portfolio_transaction_times;
CREATE POLICY portfolio_transaction_times_select_own
ON public.portfolio_transaction_times
FOR SELECT
TO authenticated
USING (
  auth.uid() = user_id
  AND EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = portfolio_id AND p.user_id = auth.uid())
);
REVOKE ALL ON TABLE public.portfolio_transaction_times FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.portfolio_transaction_times TO authenticated;
GRANT SELECT ON TABLE public.portfolio_transaction_times TO service_role;

-- 3. Opening capital from the current manual value (idempotent) -------------------------------
INSERT INTO public.portfolio_capital_movements (user_id, portfolio_id, movement_type, amount, occurred_at, note)
SELECT s.user_id, s.portfolio_id, 'OPENING', s.initial_capital,
       COALESCE(s.capital_updated_at, s.created_at, NOW()),
       'ยอดทุนตั้งต้นที่ย้ายมาจากช่องเงินลงทุนสะสม (v1.41.62)'
FROM public.user_settings s
JOIN public.portfolios p ON p.id = s.portfolio_id AND p.user_id = s.user_id
WHERE s.initial_capital > 0
  -- Re-run safe: once a portfolio has any movement, initial_capital is already derived from them.
  AND NOT EXISTS (
    SELECT 1 FROM public.portfolio_capital_movements m
    WHERE m.user_id = s.user_id AND m.portfolio_id = s.portfolio_id
  )
ON CONFLICT DO NOTHING;

-- 4. RPCs ---------------------------------------------------------------------------------------
-- Effect of one movement on the Dime cash: DEPOSIT adds, WITHDRAW removes, OPENING does not move cash.
CREATE OR REPLACE FUNCTION public.capital_movement_cash_effect(p_type TEXT, p_amount NUMERIC)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_type WHEN 'DEPOSIT' THEN p_amount WHEN 'WITHDRAW' THEN -p_amount ELSE 0 END
$$;
REVOKE ALL ON FUNCTION public.capital_movement_cash_effect(TEXT, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.capital_movement_cash_effect(TEXT, NUMERIC) TO service_role;

-- Applies a cash delta and recomputes initial_capital from the movements. Caller must hold the
-- user_settings row lock (FOR UPDATE) for the same (user, portfolio).
CREATE OR REPLACE FUNCTION public.apply_capital_totals(p_user_id UUID, p_portfolio_id UUID, p_cash_delta NUMERIC)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
  v_dime NUMERIC;
  v_capital NUMERIC;
BEGIN
  SELECT COALESCE(SUM(CASE m.movement_type WHEN 'WITHDRAW' THEN -m.amount ELSE m.amount END), 0)
  INTO v_capital
  FROM public.portfolio_capital_movements m
  WHERE m.user_id = p_user_id AND m.portfolio_id = p_portfolio_id;
  IF v_capital < 0 THEN
    RAISE EXCEPTION 'capital cannot be negative';
  END IF;

  -- Check before UPDATE: the user_settings_dime_nonnegative constraint would otherwise fire first
  -- with a generic message. The caller already holds this row lock.
  SELECT s.dime_balance + p_cash_delta INTO v_dime
  FROM public.user_settings s
  WHERE s.user_id = p_user_id AND s.portfolio_id = p_portfolio_id;
  IF v_dime IS NULL THEN
    RAISE EXCEPTION 'portfolio settings not found';
  END IF;
  IF v_dime < 0 THEN
    RAISE EXCEPTION 'insufficient dime balance';
  END IF;

  UPDATE public.user_settings s
  SET initial_capital = v_capital,
      capital_updated_at = v_now,
      dime_balance = v_dime,
      dime_updated_at = CASE WHEN p_cash_delta <> 0 THEN v_now ELSE s.dime_updated_at END
  WHERE s.user_id = p_user_id AND s.portfolio_id = p_portfolio_id;

  RETURN jsonb_build_object('initial_capital', v_capital, 'dime_balance', v_dime, 'cash_delta', p_cash_delta);
END;
$$;
REVOKE ALL ON FUNCTION public.apply_capital_totals(UUID, UUID, NUMERIC) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.save_capital_movement(
  p_user_id UUID,
  p_portfolio_id UUID,
  p_id UUID,
  p_type TEXT,
  p_amount NUMERIC,
  p_occurred_at TIMESTAMPTZ,
  p_note TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_type TEXT := UPPER(BTRIM(p_type));
  v_note TEXT := NULLIF(BTRIM(p_note), '');
  v_old public.portfolio_capital_movements%ROWTYPE;
  v_delta NUMERIC;
  v_id UUID;
  v_result JSONB;
BEGIN
  IF p_user_id IS NULL OR p_portfolio_id IS NULL OR p_occurred_at IS NULL THEN
    RAISE EXCEPTION 'required capital input missing';
  END IF;
  IF v_type IS NULL OR v_type NOT IN ('OPENING', 'DEPOSIT', 'WITHDRAW') THEN
    RAISE EXCEPTION 'invalid capital movement type';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999999.99 OR trunc(p_amount, 2) <> p_amount THEN
    RAISE EXCEPTION 'invalid capital amount';
  END IF;
  IF p_occurred_at > clock_timestamp() + INTERVAL '1 day' THEN
    RAISE EXCEPTION 'capital time is in the future';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'invalid note';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = p_portfolio_id AND p.user_id = p_user_id) THEN
    RAISE EXCEPTION 'portfolio not found';
  END IF;

  -- Same lock order as record_synced_trade: settings row first, then the ledger rows.
  INSERT INTO public.user_settings (user_id, portfolio_id, dime_balance)
  VALUES (p_user_id, p_portfolio_id, 0)
  ON CONFLICT (user_id, portfolio_id) DO NOTHING;
  PERFORM 1 FROM public.user_settings s
  WHERE s.user_id = p_user_id AND s.portfolio_id = p_portfolio_id
  FOR UPDATE;

  v_delta := public.capital_movement_cash_effect(v_type, p_amount);

  IF p_id IS NULL THEN
    IF v_type = 'OPENING' AND EXISTS (
      SELECT 1 FROM public.portfolio_capital_movements m
      WHERE m.user_id = p_user_id AND m.portfolio_id = p_portfolio_id AND m.movement_type = 'OPENING'
    ) THEN
      RAISE EXCEPTION 'opening capital already exists';
    END IF;
    INSERT INTO public.portfolio_capital_movements (user_id, portfolio_id, movement_type, amount, occurred_at, note)
    VALUES (p_user_id, p_portfolio_id, v_type, p_amount, p_occurred_at, v_note)
    RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v_old
    FROM public.portfolio_capital_movements m
    WHERE m.id = p_id AND m.user_id = p_user_id AND m.portfolio_id = p_portfolio_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'capital movement not found';
    END IF;
    IF v_old.movement_type <> v_type THEN
      RAISE EXCEPTION 'capital movement type cannot change';
    END IF;
    v_delta := v_delta - public.capital_movement_cash_effect(v_old.movement_type, v_old.amount);
    UPDATE public.portfolio_capital_movements m
    SET amount = p_amount, occurred_at = p_occurred_at, note = v_note, updated_at = clock_timestamp()
    WHERE m.id = p_id
    RETURNING m.id INTO v_id;
  END IF;

  v_result := public.apply_capital_totals(p_user_id, p_portfolio_id, v_delta);
  RETURN v_result || jsonb_build_object('id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.save_capital_movement(UUID, UUID, UUID, TEXT, NUMERIC, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_capital_movement(UUID, UUID, UUID, TEXT, NUMERIC, TIMESTAMPTZ, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.delete_capital_movement(
  p_user_id UUID,
  p_portfolio_id UUID,
  p_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_old public.portfolio_capital_movements%ROWTYPE;
  v_result JSONB;
BEGIN
  IF p_user_id IS NULL OR p_portfolio_id IS NULL OR p_id IS NULL THEN
    RAISE EXCEPTION 'required capital input missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = p_portfolio_id AND p.user_id = p_user_id) THEN
    RAISE EXCEPTION 'portfolio not found';
  END IF;
  PERFORM 1 FROM public.user_settings s
  WHERE s.user_id = p_user_id AND s.portfolio_id = p_portfolio_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'capital movement not found';
  END IF;

  DELETE FROM public.portfolio_capital_movements m
  WHERE m.id = p_id AND m.user_id = p_user_id AND m.portfolio_id = p_portfolio_id
  RETURNING m.* INTO v_old;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'capital movement not found';
  END IF;

  v_result := public.apply_capital_totals(
    p_user_id, p_portfolio_id, -public.capital_movement_cash_effect(v_old.movement_type, v_old.amount)
  );
  RETURN v_result || jsonb_build_object('id', v_old.id);
END;
$$;
REVOKE ALL ON FUNCTION public.delete_capital_movement(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_capital_movement(UUID, UUID, UUID) TO service_role;

-- Stores (or clears, when p_executed_at is NULL) the time of one owned ledger row.
CREATE OR REPLACE FUNCTION public.set_transaction_time_internal(
  p_user_id UUID,
  p_portfolio_id UUID,
  p_transaction_id UUID,
  p_executed_at TIMESTAMPTZ
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_trade_date DATE;
BEGIN
  SELECT t.trade_date INTO v_trade_date
  FROM public.portfolio_transactions t
  WHERE t.id = p_transaction_id AND t.user_id = p_user_id AND t.portfolio_id = p_portfolio_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'transaction not found';
  END IF;
  IF p_executed_at IS NULL THEN
    DELETE FROM public.portfolio_transaction_times WHERE transaction_id = p_transaction_id;
    RETURN;
  END IF;
  IF (p_executed_at AT TIME ZONE 'Asia/Bangkok')::DATE <> v_trade_date THEN
    RAISE EXCEPTION 'execution time does not match trade date';
  END IF;
  INSERT INTO public.portfolio_transaction_times (transaction_id, user_id, portfolio_id, executed_at)
  VALUES (p_transaction_id, p_user_id, p_portfolio_id, p_executed_at)
  ON CONFLICT (transaction_id) DO UPDATE
    SET executed_at = EXCLUDED.executed_at, updated_at = clock_timestamp();
END;
$$;
REVOKE ALL ON FUNCTION public.set_transaction_time_internal(UUID, UUID, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated, service_role;

-- Synced BUY/SELL plus its time in one transaction. Delegates to the unchanged record_synced_trade.
CREATE OR REPLACE FUNCTION public.record_synced_trade_at(
  p_user_id UUID, p_portfolio_id UUID, p_type TEXT, p_symbol TEXT, p_shares NUMERIC, p_price NUMERIC, p_fee NUMERIC,
  p_trade_date DATE, p_note TEXT, p_enc_key TEXT, p_executed_at TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF p_executed_at IS NOT NULL AND (p_executed_at AT TIME ZONE 'Asia/Bangkok')::DATE <> p_trade_date THEN
    RAISE EXCEPTION 'execution time does not match trade date';
  END IF;
  v_result := public.record_synced_trade(p_user_id, p_portfolio_id, p_type, p_symbol, p_shares, p_price, p_fee, p_trade_date, p_note, p_enc_key);
  IF p_executed_at IS NOT NULL THEN
    PERFORM public.set_transaction_time_internal(p_user_id, p_portfolio_id, (v_result->>'transaction_id')::UUID, p_executed_at);
  END IF;
  RETURN v_result || jsonb_build_object('executed_at', p_executed_at);
END;
$$;
REVOKE ALL ON FUNCTION public.record_synced_trade_at(UUID, UUID, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, DATE, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_synced_trade_at(UUID, UUID, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, DATE, TEXT, TEXT, TIMESTAMPTZ) TO service_role;

-- Manual ledger row plus its time in one transaction. Delegates to the unchanged save_portfolio_transaction.
CREATE OR REPLACE FUNCTION public.save_portfolio_transaction_at(
  p_user_id UUID, p_portfolio_id UUID, p_id UUID, p_type TEXT, p_symbol TEXT, p_shares NUMERIC, p_price NUMERIC,
  p_fee NUMERIC, p_amount NUMERIC, p_trade_date DATE, p_note TEXT, p_enc_key TEXT, p_executed_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF p_executed_at IS NOT NULL AND (p_executed_at AT TIME ZONE 'Asia/Bangkok')::DATE <> p_trade_date THEN
    RAISE EXCEPTION 'execution time does not match trade date';
  END IF;
  v_id := public.save_portfolio_transaction(p_user_id, p_portfolio_id, p_id, p_type, p_symbol, p_shares, p_price, p_fee, p_amount, p_trade_date, p_note, p_enc_key);
  PERFORM public.set_transaction_time_internal(p_user_id, p_portfolio_id, v_id, p_executed_at);
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_portfolio_transaction_at(UUID, UUID, UUID, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, DATE, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_portfolio_transaction_at(UUID, UUID, UUID, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, DATE, TEXT, TEXT, TIMESTAMPTZ) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

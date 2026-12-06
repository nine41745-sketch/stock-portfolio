-- v1.41.63: จำนวนหุ้นเก็บทศนิยม 8 ตำแหน่ง (หุ้นเศษส่วนของ Dime แสดง 8 ตำแหน่ง)
-- - holdings.shares / portfolio_transactions.shares: NUMERIC(15,6) -> NUMERIC(18,8)
--   ช่องจำนวนเต็มยัง 10 หลักเท่าเดิม ค่าเดิมไม่เปลี่ยน (แค่เติม 0 ท้าย)
-- - correct_latest_synced_trade: รับจำนวนหุ้นทศนิยมได้ 8 ตำแหน่ง (ราคาและค่าธรรมเนียมยัง 6 ตำแหน่ง)
-- snapshot ของการแก้รายการซื้อขายล่าสุด (to_jsonb) ยังใช้ได้ เพราะ jsonb เทียบตัวเลขตามค่า: 1.500000 = 1.50000000
-- ลำดับ deploy: Promote โค้ด v1.41.63 ก่อน แล้วจึงรันไฟล์นี้ แล้วรัน verify_share_precision_v1.41.63.sql
-- (โค้ดเก่าปฏิเสธ shares_exact ที่มี 8 ตำแหน่งตอนแก้รายการซื้อขาย)
-- รันซ้ำได้: ข้าม ALTER ถ้าคอลัมน์เป็น NUMERIC(18,8) แล้ว
BEGIN;

DO $migration$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['holdings', 'portfolio_transactions'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.table_name = v_table AND c.column_name = 'shares'
        AND c.numeric_precision = 18 AND c.numeric_scale = 8
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN shares TYPE NUMERIC(18,8)', v_table);
    END IF;
  END LOOP;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.correct_latest_synced_trade(
 p_user_id uuid,p_portfolio_id uuid,p_transaction_id uuid,p_expected_revision integer,
 p_shares numeric,p_price numeric,p_fee numeric,p_reason text,p_enc_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s trade_correction_internal.execution_state%ROWTYPE; v_old public.portfolio_transactions%ROWTYPE;
 v_temp public.portfolio_transactions%ROWTYPE; v_holding jsonb; v_plan jsonb; v_dime numeric; v_time timestamptz;
 v_result jsonb; v_after_holding jsonb; v_after_dime numeric; v_after_time timestamptz; v_after_ledger jsonb; v_status text;
BEGIN
 IF p_enc_key IS NULL OR p_enc_key='' OR p_expected_revision IS NULL OR p_expected_revision<0 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 8 AND 500
  OR p_shares IS NULL OR p_shares<=0 OR p_shares>999999999.999999 OR p_price IS NULL OR p_price<=0 OR p_price>9999999999999.999999
  OR p_fee IS NULL OR p_fee<0 OR p_fee>9999999999999.999999 OR trunc(p_shares,8)<>p_shares OR trunc(p_price,6)<>p_price OR trunc(p_fee,6)<>p_fee THEN RAISE EXCEPTION 'invalid correction input'; END IF;
 SELECT * INTO s FROM trade_correction_internal.execution_state WHERE transaction_id=p_transaction_id AND user_id=p_user_id AND portfolio_id=p_portfolio_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'correction snapshot unavailable'; END IF;
 -- Same lock order as plan execution: plan, portfolio cash, then holdings/ledger.
 IF s.plan_id IS NOT NULL THEN
   SELECT to_jsonb(p) INTO v_plan FROM public.trade_plans p WHERE id=s.plan_id AND user_id=p_user_id AND portfolio_id=p_portfolio_id FOR UPDATE;
 END IF;
 SELECT coalesce(dime_balance,0),dime_updated_at INTO v_dime,v_time FROM public.user_settings WHERE user_id=p_user_id AND portfolio_id=p_portfolio_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'correction state changed'; END IF;
 SELECT * INTO s FROM trade_correction_internal.execution_state WHERE transaction_id=p_transaction_id AND user_id=p_user_id AND portfolio_id=p_portfolio_id FOR UPDATE;
 IF s.revision<>p_expected_revision THEN RAISE EXCEPTION 'correction revision changed'; END IF;
 IF EXISTS(SELECT 1 FROM trade_correction_internal.execution_state WHERE user_id=p_user_id AND portfolio_id=p_portfolio_id AND execution_seq>s.execution_seq) THEN RAISE EXCEPTION 'correction not latest'; END IF;
 SELECT * INTO v_old FROM public.portfolio_transactions WHERE id=p_transaction_id AND user_id=p_user_id AND portfolio_id=p_portfolio_id FOR UPDATE;
 IF NOT FOUND OR NOT v_old.sync_portfolio THEN RAISE EXCEPTION 'correction trade unavailable'; END IF;
 SELECT to_jsonb(h) INTO v_holding FROM public.holdings h WHERE user_id=p_user_id AND portfolio_id=p_portfolio_id AND symbol=v_old.symbol FOR UPDATE;
 IF v_holding IS DISTINCT FROM s.after_holding OR v_dime IS DISTINCT FROM s.after_dime OR v_time IS DISTINCT FROM s.after_dime_updated_at
    OR to_jsonb(v_old) IS DISTINCT FROM s.ledger_after OR (s.plan_id IS NOT NULL AND v_plan IS DISTINCT FROM s.plan_after) THEN RAISE EXCEPTION 'correction state changed'; END IF;
 IF s.before_holding IS NOT NULL THEN
   INSERT INTO public.holdings SELECT * FROM jsonb_populate_record(NULL::public.holdings,s.before_holding)
   ON CONFLICT(id) DO UPDATE SET shares=excluded.shares,cost_basis_enc=excluded.cost_basis_enc,notes=excluded.notes,updated_at=excluded.updated_at;
 ELSE
   -- Avoid deleting a newly opened holding and cascading its analysis records.
   UPDATE public.holdings SET shares=0,cost_basis_enc=NULL WHERE user_id=p_user_id AND portfolio_id=p_portfolio_id AND symbol=v_old.symbol;
 END IF;
 UPDATE public.user_settings SET dime_balance=s.before_dime,dime_updated_at=clock_timestamp() WHERE user_id=p_user_id AND portfolio_id=p_portfolio_id;
 v_result := trade_correction_internal.record_synced_trade_core(p_user_id,p_portfolio_id,v_old.transaction_type,v_old.symbol,p_shares,p_price,p_fee,v_old.trade_date,v_old.note,p_enc_key);
 SELECT * INTO STRICT v_temp FROM public.portfolio_transactions WHERE id=(v_result->>'transaction_id')::uuid;
 INSERT INTO trade_correction_internal.write_permit VALUES(pg_backend_pid(),txid_current(),v_temp.id,'DELETE'),(pg_backend_pid(),txid_current(),v_old.id,'UPDATE');
 DELETE FROM public.portfolio_transactions WHERE id=v_temp.id;
 UPDATE public.portfolio_transactions SET shares=v_temp.shares,price_enc=v_temp.price_enc,fee_enc=v_temp.fee_enc,updated_at=clock_timestamp() WHERE id=v_old.id;
 DELETE FROM trade_correction_internal.write_permit WHERE backend_pid=pg_backend_pid() AND transaction_xid=txid_current();
 IF s.plan_id IS NOT NULL THEN
   v_status := CASE WHEN v_old.transaction_type='SELL' AND (v_result->>'holding_shares')::numeric<=0 THEN 'CLOSED' ELSE 'ENTERED' END;
   UPDATE public.trade_plans SET status=v_status,updated_at=clock_timestamp() WHERE id=s.plan_id AND user_id=p_user_id AND portfolio_id=p_portfolio_id;
   SELECT to_jsonb(p) INTO v_plan FROM public.trade_plans p WHERE id=s.plan_id;
 END IF;
 SELECT to_jsonb(h) INTO v_after_holding FROM public.holdings h WHERE user_id=p_user_id AND portfolio_id=p_portfolio_id AND symbol=v_old.symbol;
 SELECT dime_balance,dime_updated_at INTO v_after_dime,v_after_time FROM public.user_settings WHERE user_id=p_user_id AND portfolio_id=p_portfolio_id;
 SELECT to_jsonb(t) INTO v_after_ledger FROM public.portfolio_transactions t WHERE id=v_old.id;
 INSERT INTO trade_correction_internal.audit(transaction_id,user_id,portfolio_id,revision,reason_enc,ledger_before,ledger_after,holding_before,holding_after,dime_before,dime_after)
 VALUES(v_old.id,p_user_id,p_portfolio_id,s.revision+1,extensions.pgp_sym_encrypt(btrim(p_reason),p_enc_key)::text,to_jsonb(v_old),v_after_ledger,v_holding,v_after_holding,v_dime,v_after_dime);
 UPDATE trade_correction_internal.execution_state SET revision=s.revision+1,after_holding=v_after_holding,after_dime=v_after_dime,after_dime_updated_at=v_after_time,ledger_after=v_after_ledger,plan_after=v_plan WHERE transaction_id=v_old.id;
 RETURN v_result || jsonb_build_object('transaction_id',v_old.id,'correction_revision',s.revision+1,'trade_plan_status',v_status);
END; $$;
REVOKE ALL ON FUNCTION public.correct_latest_synced_trade(uuid,uuid,uuid,integer,numeric,numeric,numeric,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.correct_latest_synced_trade(uuid,uuid,uuid,integer,numeric,numeric,numeric,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;

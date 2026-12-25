import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { noPortfolioResponse, resolveActivePortfolio } from '@/lib/portfolio-context'
import {
  parseTransactionInput,
  TransactionValidationError,
} from '@/lib/transaction-validation'
import { splitAfterTrade } from '@/lib/stock-splits'
import { loadRecordedSplits } from '@/lib/stock-splits-server'

function migrationRequired() {
  return NextResponse.json({
    error: 'Auto Sync ซื้อ/ขายยังไม่ได้ติดตั้งฐานข้อมูล',
    migration_required: true,
    migration: 'supabase/migration_transaction_autosync_v1.27.1.sql',
  }, { status: 503 })
}

function isMigrationMissing(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  const code = String(error.code ?? '')
  const message = String(error.message ?? '').toLowerCase()
  return ['42883', '42703', 'PGRST202', 'PGRST204', 'PGRST205'].includes(code)
    || message.includes('record_synced_trade')
    || message.includes('sync_portfolio')
}

function mappedTradeError(message: string): { message: string; status: number } {
  const normalized = message.toLowerCase()
  if (normalized.includes('insufficient dime balance')) {
    return { message: 'เงินใน Dime ไม่พอสำหรับรายการซื้อนี้ กรุณาอัปเดตยอด Dime ก่อน', status: 409 }
  }
  if (normalized.includes('holding not found')) {
    return { message: 'ไม่พบหุ้นนี้ในพอร์ต จึงไม่สามารถบันทึกรายการขายได้', status: 409 }
  }
  if (normalized.includes('sell shares exceed holding')) {
    return { message: 'จำนวนหุ้นที่ขายมากกว่าจำนวนหุ้นที่มีในพอร์ต', status: 409 }
  }
  if (normalized.includes('existing cost basis missing')) {
    return { message: 'หุ้นเดิมยังไม่มีต้นทุนเฉลี่ย กรุณาใส่ต้นทุนเดิมก่อนซื้อเพิ่ม', status: 409 }
  }
  if (normalized.includes('sell fee exceeds proceeds')) {
    return { message: 'ค่าธรรมเนียมมากกว่ามูลค่าขาย', status: 400 }
  }
  if (normalized.includes('execution time does not match trade date')) {
    return { message: 'เวลาที่ทำรายการต้องอยู่ในวันที่ของรายการ (เวลาไทย)', status: 400 }
  }
  if (normalized.includes('invalid') || normalized.includes('required')) {
    return { message: 'ข้อมูลซื้อ/ขายไม่ถูกต้อง', status: 400 }
  }
  return { message: 'บันทึกซื้อ/ขายแบบ Auto Sync ไม่สำเร็จ', status: 500 }
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const portfolio = await resolveActivePortfolio(user.id, supabase)
  if (portfolio.mode === 'empty') return noPortfolioResponse()
  if (portfolio.mode !== 'portfolio') return migrationRequired()

  let input
  try {
    const parsed = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new TransactionValidationError('ข้อมูลธุรกรรมไม่ถูกต้อง')
    }
    input = parseTransactionInput(parsed as Record<string, unknown>)
  } catch (error) {
    if (error instanceof TransactionValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'ข้อมูลธุรกรรมไม่ถูกต้อง' }, { status: 400 })
  }

  if (input.transaction_type !== 'BUY' && input.transaction_type !== 'SELL') {
    return NextResponse.json({ error: 'Auto Sync รองรับเฉพาะ BUY และ SELL' }, { status: 400 })
  }

  const serviceClient = await createServiceClient()
  // v1.46.0: พอร์ตถูกปรับเป็นหุ้นหลังแตกพาร์แล้ว รายการที่ลงวันที่ก่อนหน้านั้นเป็นหุ้นคนละหน่วย
  try {
    const splits = await loadRecordedSplits(serviceClient, { userId: user.id, portfolioId: portfolio.portfolioId })
    const later = splitAfterTrade(input.symbol, input.trade_date, splits ?? [])
    if (later) {
      return NextResponse.json({ error: `${later.symbol} แตกพาร์เมื่อ ${later.effective_date} และปรับพอร์ตแล้ว จึงบันทึกรายการย้อนหลังก่อนวันนั้นแบบปรับพอร์ตอัตโนมัติไม่ได้ ให้เพิ่มเองที่หน้าธุรกรรม แล้วแก้จำนวนหุ้นในพอร์ต` }, { status: 409 })
    }
  } catch (error) {
    console.error('[trades] stock splits load failed:', error)
    return NextResponse.json({ error: 'ตรวจข้อมูลการแตกพาร์ไม่สำเร็จ จึงยังไม่บันทึก กรุณาลองใหม่' }, { status: 500 })
  }
  const tradeArgs = {
    p_user_id: user.id,
    p_portfolio_id: portfolio.portfolioId,
    p_type: input.transaction_type,
    p_symbol: input.symbol,
    p_shares: input.shares,
    p_price: input.price,
    p_fee: input.fee,
    p_trade_date: input.trade_date,
    p_note: input.note,
    p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY!,
  }
  // v1.41.62: มีเวลา → บันทึกพร้อมเวลาในทรานแซกชันเดียว; ถ้ายังไม่ได้รัน migration ใช้ RPC เดิม (ไม่มีเวลา)
  let executedAtSaved = false
  let { data, error } = input.executed_at
    ? await serviceClient.rpc('record_synced_trade_at', { ...tradeArgs, p_executed_at: input.executed_at })
    : await serviceClient.rpc('record_synced_trade', tradeArgs)
  if (input.executed_at && !error) executedAtSaved = true
  if (input.executed_at && error && ['42883', 'PGRST202'].includes(String(error.code ?? ''))) {
    ({ data, error } = await serviceClient.rpc('record_synced_trade', tradeArgs))
  }

  if (error) {
    if (isMigrationMissing(error)) return migrationRequired()
    console.error('[trades:POST] record_synced_trade failed:', error)
    const mapped = mappedTradeError(String(error.message ?? ''))
    return NextResponse.json({ error: mapped.message }, { status: mapped.status })
  }

  const result = data && typeof data === 'object' && !Array.isArray(data)
    ? data as Record<string, unknown>
    : {}

  return NextResponse.json({ ok: true, ...result, executed_at_saved: executedAtSaved })
}

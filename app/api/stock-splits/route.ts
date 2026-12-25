import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { noPortfolioResponse, resolveActivePortfolio } from '@/lib/portfolio-context'
import { parseSplitInput, SplitValidationError, type SplitInput } from '@/lib/stock-splits'
import { isSplitTableMissing, loadRecordedSplits, loadSplitState, loadUndatedTrades } from '@/lib/stock-splits-server'
import { parseTransactionId } from '@/lib/transaction-validation'

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } }

const SAME_DAY = 'same day trades need an answer'
const HOLDING_CHANGED_SINCE = 'holding changed after split'

const ERRORS: Record<string, { message: string; status: number }> = {
  [SAME_DAY]: { message: 'มีรายการซื้อขายที่ลงวันที่ตรงกับวันแตกพาร์แต่ไม่มีเวลา กรุณาตอบว่าแต่ละรายการเกิดก่อนหรือหลังแตกพาร์', status: 409 },
  'holding not adjusted yet': { message: 'จำนวนหุ้นในพอร์ตยังเท่ากับก่อนแตกพาร์ ให้เลือก “ให้ระบบปรับ” หรือแก้จำนวนหุ้นและต้นทุนในพอร์ตก่อน', status: 409 },
  'invalid split input': { message: 'ข้อมูลการแตกพาร์ไม่ถูกต้อง', status: 400 },
  'split date is in the future': { message: 'วันที่มีผลยังมาไม่ถึง (นับตามวันที่ในสหรัฐ)', status: 400 },
  'portfolio not found': { message: 'ไม่พบพอร์ตนี้', status: 404 },
  'split not found': { message: 'ไม่พบรายการแตกพาร์นี้ กรุณาโหลดใหม่', status: 404 },
  'holding not found': { message: 'ไม่มีหุ้นตัวนี้ในพอร์ต ถ้าขายไปหมดแล้วให้เลือก “แก้จำนวนหุ้นในพอร์ตไปแล้ว”', status: 409 },
  'split already recorded': { message: 'บันทึกการแตกพาร์ของหุ้นนี้ในช่วงวันเดียวกันไว้แล้ว', status: 409 },
  'no shares before split date': { message: 'ไม่มีหุ้นตัวนี้ก่อนวันที่มีผล จึงไม่ต้องปรับ กรุณาตรวจวันที่อีกครั้ง', status: 409 },
  'holding already adjusted': { message: 'จำนวนหุ้นในพอร์ตเป็นหลังแตกพาร์แล้ว ให้เลือก “แก้จำนวนหุ้นในพอร์ตไปแล้ว” เพื่อไม่ให้คูณซ้ำ', status: 409 },
  'ledger does not match holding': { message: 'จำนวนหุ้นในพอร์ตไม่ตรงกับธุรกรรม ระบบจึงไม่เดาให้ ดูตาราง “ตรวจเทียบพอร์ต” หรือแก้จำนวนหุ้นในพอร์ตเองแล้วเลือก “แก้จำนวนหุ้นในพอร์ตไปแล้ว”', status: 409 },
  'sell after split date': { message: 'มีรายการขายหลังวันแตกพาร์อยู่แล้ว ระบบจึงไม่เดาต้นทุนให้ กรุณาแก้จำนวนหุ้นและต้นทุนในพอร์ตเอง แล้วเลือก “แก้จำนวนหุ้นในพอร์ตไปแล้ว”', status: 409 },
  'invalid split result': { message: 'จำนวนหุ้นหลังแตกพาร์อยู่นอกช่วงที่ระบบรองรับ กรุณาตรวจอัตราส่วน', status: 409 },
  'holding changed after split': { message: 'หุ้นตัวนี้เปลี่ยนไปหลังบันทึกการแตกพาร์แล้ว จึงยกเลิกอัตโนมัติไม่ได้', status: 409 },
  'undo the newer split first': { message: 'มีการแตกพาร์ที่บันทึกทีหลัง ต้องยกเลิกรายการนั้นก่อน', status: 409 },
  'holding changed': { message: 'จำนวนหุ้นเปลี่ยนไประหว่างตรวจ กรุณาตรวจตัวเลขใหม่', status: 409 },
}

function notInstalled() {
  return NextResponse.json({
    error: 'ยังไม่ได้ติดตั้งฐานข้อมูลสำหรับบันทึกการแตกพาร์',
    migration_required: true,
    migration: 'supabase/migration_stock_splits_v1.46.0.sql',
  }, { status: 503 })
}

function failure(label: string, error: { code?: string; message?: string }) {
  if (isSplitTableMissing(error)) return notInstalled()
  const known = ERRORS[String(error.message ?? '')]
  if (known) return NextResponse.json({ error: known.message }, { status: known.status })
  console.error(`[stock-splits:${label}] failed:`, error)
  return NextResponse.json({ error: 'บันทึกการแตกพาร์ไม่สำเร็จ' }, { status: 500 })
}

async function owner(emptyPortfolio?: () => NextResponse) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const portfolio = await resolveActivePortfolio(user.id, supabase)
  if (portfolio.mode === 'empty') return { response: emptyPortfolio ? emptyPortfolio() : noPortfolioResponse() }
  if (portfolio.mode !== 'portfolio') return { response: notInstalled() }
  return { supabase, userId: user.id, portfolioId: portfolio.portfolioId }
}

// GET /api/stock-splits — รายการที่บันทึกแล้วและที่รอยืนยัน; ?recorded=1 ไม่ถามผู้ให้บริการราคา
export async function GET(request: NextRequest) {
  // ยังไม่มีพอร์ต = ไม่มีอะไรให้ตรวจ ไม่ใช่ความผิดพลาด
  const context = await owner(() => NextResponse.json({ available: true, recorded: [], pending: [], unchecked: [] }, NO_STORE))
  if ('response' in context) return context.response
  const { supabase, userId, portfolioId } = context
  const scope = { userId, portfolioId }
  try {
    const service = await createServiceClient()
    if (request.nextUrl.searchParams.get('recorded') === '1') {
      const recorded = await loadRecordedSplits(service, scope)
      return NextResponse.json({ available: recorded !== null, recorded: recorded ?? [], pending: [], unchecked: [] }, NO_STORE)
    }
    const { data, error } = await supabase
      .from('holdings')
      .select('symbol, shares, created_at')
      .eq('user_id', userId)
      .eq('portfolio_id', portfolioId)
      .gt('shares', 0)
    if (error) throw new Error(`load holdings: ${error.message}`)
    const holdings = (data ?? []).map(row => ({ symbol: String(row.symbol), shares: Number(row.shares), created_at: row.created_at as string | null }))
    return NextResponse.json(await loadSplitState(service, scope, holdings), NO_STORE)
  } catch (error) {
    console.error('[stock-splits:GET] failed:', error)
    return NextResponse.json({ error: 'โหลดข้อมูลการแตกพาร์ไม่สำเร็จ' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const context = await owner()
  if ('response' in context) return context.response
  let input: SplitInput
  try {
    const parsed = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new SplitValidationError('ข้อมูลการแตกพาร์ไม่ถูกต้อง')
    const todayEt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    input = parseSplitInput(parsed as Record<string, unknown>, todayEt)
  } catch (error) {
    return NextResponse.json({ error: error instanceof SplitValidationError ? error.message : 'ข้อมูลการแตกพาร์ไม่ถูกต้อง' }, { status: 400 })
  }
  const service = await createServiceClient()
  const { data, error } = await service.rpc('record_stock_split', {
    p_user_id: context.userId,
    p_portfolio_id: context.portfolioId,
    p_symbol: input.symbol,
    p_effective_date: input.effective_date,
    p_numerator: input.numerator,
    p_denominator: input.denominator,
    p_mode: input.mode,
    p_expected_shares: input.expected_shares,
    p_dry_run: input.dry_run,
    p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY!,
    p_trades_before: input.trades_before,
    p_trades_after: input.trades_after,
  })
  if (error?.message === SAME_DAY) {
    try {
      const trades = await loadUndatedTrades(service, { userId: context.userId, portfolioId: context.portfolioId }, input.symbol, input.effective_date)
      return NextResponse.json({ error: ERRORS[SAME_DAY].message, same_day_trades: trades }, { status: 409 })
    } catch (loadError) {
      return failure('POST', loadError as Error)
    }
  }
  if (error) return failure('POST', error)
  return NextResponse.json({ ok: true, ...(data as Record<string, unknown>) }, NO_STORE)
}

export async function DELETE(request: NextRequest) {
  const context = await owner()
  if ('response' in context) return context.response
  let id: string
  try {
    id = parseTransactionId(request.nextUrl.searchParams.get('id'))
  } catch {
    return NextResponse.json({ error: 'รายการแตกพาร์ไม่ถูกต้อง' }, { status: 400 })
  }
  const service = await createServiceClient()
  const recordOnly = request.nextUrl.searchParams.get('record_only') === '1'
  const { data, error } = await service.rpc('undo_stock_split', {
    p_user_id: context.userId,
    p_portfolio_id: context.portfolioId,
    p_split_id: id,
    p_record_only: recordOnly,
    p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY!,
  })
  // พอร์ตเปลี่ยนไปแล้วคืนค่าเดิมไม่ได้ หน้าจอจึงเสนอให้ลบเฉพาะบันทึก
  if (error?.message === HOLDING_CHANGED_SINCE) return NextResponse.json({ error: ERRORS[HOLDING_CHANGED_SINCE].message, record_only_possible: true }, { status: 409 })
  if (error) return failure('DELETE', error)
  return NextResponse.json({ ok: true, ...(data as Record<string, unknown>) }, NO_STORE)
}

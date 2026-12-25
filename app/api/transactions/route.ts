import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { noPortfolioResponse, resolveActivePortfolio } from '@/lib/portfolio-context'
import { loadTransactionMutationFlags } from '@/lib/transaction-metadata'
import { replayLedgerShares, type PerformanceTransactionType, type SplitEvent } from '@/lib/performance'
import { appliedSplits, markTradesBeforeSplit, splitTradeMessage, splitTradeProblem, type RecordedSplit } from '@/lib/stock-splits'
import { loadRecordedSplits, withTradeTimes } from '@/lib/stock-splits-server'
import {
  parseTransactionId,
  parseTransactionInput,
  TransactionValidationError,
  type TransactionInput,
} from '@/lib/transaction-validation'

interface TransactionRow {
  id: string
  sync_portfolio: boolean
  correction_revision: number | null
  correction_values?: { shares: string; price: string; fee: string }
  transaction_type: string
  symbol: string | null
  shares: number | null
  price: number | null
  fee: number | null
  amount: number | null
  trade_date: string
  note: string | null
  created_at: string
  updated_at: string
  executed_at: string | null
}

function isMigrationMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  const code = String(error.code ?? '')
  const message = String(error.message ?? '').toLowerCase()
  return ['42883', '42P01', 'PGRST202', 'PGRST205'].includes(code)
    || message.includes('get_decrypted_portfolio_transactions')
    || message.includes('portfolio_transactions') && message.includes('does not exist')
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function roundShares(value: number): number {
  // v1.41.63: จำนวนหุ้นทศนิยม 8 ตำแหน่ง
  return Math.round((value + Number.EPSILON) * 100_000_000) / 100_000_000
}

function normalizeRows(data: any[] | null): TransactionRow[] {
  return (data ?? []).map(row => ({
    id: String(row.id),
    sync_portfolio: row.sync_portfolio !== false,
    correction_revision: Number.isInteger(row.correction_revision) ? row.correction_revision : null,
    transaction_type: String(row.transaction_type),
    symbol: row.symbol === null ? null : String(row.symbol),
    shares: asNumber(row.shares),
    price: asNumber(row.price),
    fee: asNumber(row.fee),
    amount: asNumber(row.amount),
    trade_date: String(row.trade_date),
    note: row.note === null ? null : String(row.note),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    executed_at: null,
  }))
}

function buildSummary(items: TransactionRow[]) {
  const summary = { buy: 0, sell: 0, opening: 0, dividend: 0, deposit: 0, withdraw: 0 }
  for (const item of items) {
    const gross = (item.shares ?? 0) * (item.price ?? 0)
    const fee = item.fee ?? 0
    switch (item.transaction_type) {
      case 'BUY': summary.buy += gross + fee; break
      case 'SELL': summary.sell += gross - fee; break
      case 'OPENING_POSITION': summary.opening += gross; break
      case 'DIVIDEND': summary.dividend += item.amount ?? 0; break
      case 'DEPOSIT': summary.deposit += item.amount ?? 0; break
      case 'WITHDRAW': summary.withdraw += item.amount ?? 0; break
    }
  }
  return summary
}

function buildReconciliation(items: Array<TransactionRow & { before_split?: boolean }>, holdings: Array<{ symbol: string; shares: number }>, splits: SplitEvent[]) {
  // v1.46.0: รายการก่อนวันแตกพาร์ถูกแปลงเป็นหุ้นปัจจุบันก่อนเทียบ
  const ledger = replayLedgerShares(items.map(item => ({ ...item, transaction_type: item.transaction_type as PerformanceTransactionType })), splits)

  const holdingMap = new Map(holdings.map(row => [row.symbol.toUpperCase(), row.shares]))
  const symbols = [...new Set([...holdingMap.keys(), ...ledger.keys()])].sort()
  return symbols.map(symbol => {
    const holdingShares = roundShares(holdingMap.get(symbol) ?? 0)
    const ledgerShares = roundShares(ledger.get(symbol) ?? 0)
    const difference = roundShares(ledgerShares - holdingShares)
    return {
      symbol,
      holding_shares: holdingShares,
      ledger_shares: ledgerShares,
      difference,
      is_match: Math.abs(difference) < 0.000000005, // v1.41.63: ครึ่งหน่วยของ 1e-8
    }
  })
}

async function requireUser() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { supabase, user: null, portfolio: null }
  const portfolio = await resolveActivePortfolio(user.id, supabase)
  if (portfolio.mode === 'empty') return { supabase, user, portfolio, response: noPortfolioResponse() }
  return { supabase, user, portfolio }
}

export async function GET() {
  const context = await requireUser()
  if ('response' in context) return context.response
  const { supabase, user, portfolio } = context
  if (!user || !portfolio) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()
  const rpcArgs = portfolio.mode === 'portfolio'
    ? { p_user_id: user.id, p_portfolio_id: portfolio.portfolioId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
    : { p_user_id: user.id, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
  const { data, error } = await serviceClient.rpc('get_decrypted_portfolio_transactions', rpcArgs)

  if (error) {
    if (isMigrationMissing(error)) {
      return NextResponse.json({
        error: 'Transaction Ledger ยังไม่ได้ติดตั้งฐานข้อมูล',
        migration_required: true,
        migration: 'supabase/migration_transactions_v1.21.0.sql',
      }, { status: 503 })
    }
    console.error('[transactions:GET] decrypt failed:', error)
    return NextResponse.json({ error: 'โหลดธุรกรรมไม่สำเร็จ' }, { status: 500 })
  }

  let holdingsQuery = supabase
    .from('holdings')
    .select('symbol, shares')
    .eq('user_id', user.id)
  if (portfolio.mode === 'portfolio') holdingsQuery = holdingsQuery.eq('portfolio_id', portfolio.portfolioId)
  const { data: holdingRows, error: holdingsError } = await holdingsQuery

  if (holdingsError) {
    console.error('[transactions:GET] holdings reconciliation failed:', holdingsError)
    return NextResponse.json({ error: 'ตรวจเทียบ Holdings ไม่สำเร็จ' }, { status: 500 })
  }

  // The historical decrypt RPC omits the immutable Auto Sync classification.
  // Load it from the same owned portfolio and fail closed if metadata is incomplete.
  const rawItems = (data ?? []) as any[]
  let items: TransactionRow[] = []
  if (rawItems.length) {
    try {
      const flags = await loadTransactionMutationFlags(rawItems.map(row => String(row.id)), ids => {
        let query = serviceClient.from('portfolio_transactions').select('id, sync_portfolio')
          .eq('user_id', user.id).in('id', ids)
        if (portfolio.mode === 'portfolio') query = query.eq('portfolio_id', portfolio.portfolioId)
        return query
      })
      items = normalizeRows(rawItems.map(row => ({ ...row, sync_portfolio: flags.get(String(row.id)) })))
    } catch {
      return NextResponse.json({ error: 'ตรวจสอบสิทธิ์แก้ไขธุรกรรมไม่สำเร็จ กรุณาโหลดใหม่' }, { status: 503 })
    }
  }
  // v1.41.62: เวลาที่ทำรายการเก็บแยกตาราง (ไม่เพิ่มคอลัมน์ใน portfolio_transactions เพื่อไม่ให้ snapshot ของ correction เพี้ยน)
  if (portfolio.mode === 'portfolio' && items.length) {
    const { data: times, error: timesError } = await serviceClient
      .from('portfolio_transaction_times')
      .select('transaction_id, executed_at')
      .eq('user_id', user.id)
      .eq('portfolio_id', portfolio.portfolioId)
    if (timesError && !isMigrationMissing(timesError)) console.error('[transactions:GET] time load failed:', timesError)
    const timeById = new Map((times ?? []).map(row => [String(row.transaction_id), String(row.executed_at)]))
    items = items.map(item => ({ ...item, executed_at: timeById.get(item.id) ?? null }))
  }
  if (portfolio.mode === 'portfolio' && items.some(item => item.sync_portfolio)) {
    const { data: capabilities, error: capabilityError } = await serviceClient.rpc('get_trade_correction_capability', { p_user_id: user.id, p_portfolio_id: portfolio.portfolioId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! })
    // Optional, forward-compatible capability: legacy installations remain read-only.
    if (capabilityError && !['42883', 'PGRST202'].includes(capabilityError.code)) return NextResponse.json({ error: 'ตรวจสอบสถานะการแก้ไขธุรกรรมไม่สำเร็จ' }, { status: 503 })
    const revisions = new Map<string, { revision: number; values: { shares: string; price: string; fee: string } }>()
    for (const row of (capabilities ?? []) as Array<{ transaction_id: string; revision: number; shares_exact: string; price_exact: string; fee_exact: string }>) {
      const decimal = (value: unknown): value is string => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)
      if (typeof row.transaction_id === 'string' && Number.isInteger(row.revision) && row.revision >= 0 && decimal(row.shares_exact) && decimal(row.price_exact) && decimal(row.fee_exact)) revisions.set(row.transaction_id, { revision: row.revision, values: { shares: row.shares_exact, price: row.price_exact, fee: row.fee_exact } })
    }
    items = items.map(item => ({ ...item, correction_revision: revisions.get(item.id)?.revision ?? null, correction_values: revisions.get(item.id)?.values }))
  }
  const holdings = (holdingRows ?? []).map(row => ({
    symbol: String(row.symbol).toUpperCase(),
    shares: Number(row.shares),
  }))

  let splits: RecordedSplit[]
  let ledgerRows: Array<TransactionRow & { before_split?: boolean }>
  try {
    const scope = { userId: user.id, portfolioId: portfolio.portfolioId }
    splits = appliedSplits(await loadRecordedSplits(serviceClient, scope) ?? [])
    ledgerRows = markTradesBeforeSplit(await withTradeTimes(serviceClient, scope, items, splits), splits)
  } catch (error) {
    console.error('[transactions:GET] stock splits failed:', error)
    return NextResponse.json({ error: 'โหลดข้อมูลการแตกพาร์ไม่สำเร็จ จึงยังเทียบจำนวนหุ้นไม่ได้' }, { status: 500 })
  }

  return NextResponse.json({
    items,
    summary: buildSummary(items),
    reconciliation: buildReconciliation(ledgerRows, holdings, splits),
    portfolio: portfolio.mode === 'portfolio'
      ? { id: portfolio.portfolioId, name: portfolio.portfolio.name }
      : null,
  }, { headers: { 'Cache-Control': 'no-store' } })
}

async function saveTransaction(request: NextRequest, id: string | null) {
  const context = await requireUser()
  if ('response' in context) return context.response
  const { user, portfolio } = context
  if (!user || !portfolio) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let input: TransactionInput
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

  const serviceClient = await createServiceClient()
  // v1.46.0: รายการของวันแตกพาร์ต้องมีเวลา ไม่อย่างนั้นบอกไม่ได้ว่าเป็นหุ้นก่อนหรือหลังแตกพาร์
  if (input.symbol && input.shares !== null) {
    try {
      const splits = await loadRecordedSplits(serviceClient, { userId: user.id, portfolioId: portfolio.portfolioId })
      const problem = splitTradeProblem(input, splits ?? [])
      if (problem?.kind === 'TIME_NEEDED') return NextResponse.json({ error: splitTradeMessage(problem) }, { status: 409 })
    } catch (error) {
      console.error('[transactions] stock splits load failed:', error)
      return NextResponse.json({ error: 'ตรวจข้อมูลการแตกพาร์ไม่สำเร็จ จึงยังไม่บันทึก กรุณาลองใหม่' }, { status: 500 })
    }
  }
  const baseArgs = {
    p_user_id: user.id,
    p_id: id,
    p_type: input.transaction_type,
    p_symbol: input.symbol,
    p_shares: input.shares,
    p_price: input.price,
    p_fee: input.fee,
    p_amount: input.amount,
    p_trade_date: input.trade_date,
    p_note: input.note,
    p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY!,
  }
  const rpcArgs = portfolio.mode === 'portfolio'
    ? { ...baseArgs, p_portfolio_id: portfolio.portfolioId }
    : baseArgs
  // v1.41.62: พอร์ตแบบหลายพอร์ตบันทึกเวลา (หรือล้างเวลา) ไปพร้อมรายการ; ถ้ายังไม่ได้รัน migration ใช้ RPC เดิม
  let { data, error } = portfolio.mode === 'portfolio'
    ? await serviceClient.rpc('save_portfolio_transaction_at', { ...rpcArgs, p_executed_at: input.executed_at })
    : await serviceClient.rpc('save_portfolio_transaction', rpcArgs)
  if (portfolio.mode === 'portfolio' && error && ['42883', 'PGRST202'].includes(String(error.code ?? ''))) {
    ({ data, error } = await serviceClient.rpc('save_portfolio_transaction', rpcArgs))
  }
  if (error?.code === 'P0001' && error.message === 'execution time does not match trade date') {
    return NextResponse.json({ error: 'เวลาที่ทำรายการต้องอยู่ในวันที่ของรายการ (เวลาไทย)' }, { status: 400 })
  }

  if (error) {
    if (error.code === 'P0001' && error.message === 'synced transaction is immutable') {
      return NextResponse.json({ error: 'รายการซื้อ/ขายจริงที่ Sync แล้วแก้ไขไม่ได้ เพื่อป้องกันยอดหุ้นและเงินไม่ตรงกัน', code: 'SYNCED_TRANSACTION_IMMUTABLE' }, { status: 409 })
    }
    if (isMigrationMissing(error)) {
      return NextResponse.json({
        error: 'Transaction Ledger ยังไม่ได้ติดตั้งฐานข้อมูล',
        migration_required: true,
        migration: 'supabase/migration_transactions_v1.21.0.sql',
      }, { status: 503 })
    }
    console.error(`[transactions:${id ? 'PUT' : 'POST'}] save failed:`, error)
    return NextResponse.json({ error: 'บันทึกธุรกรรมไม่สำเร็จ' }, { status: 500 })
  }

  return NextResponse.json({ id: String(data) })
}

export async function POST(request: NextRequest) {
  return saveTransaction(request, null)
}

export async function PUT(request: NextRequest) {
  let id: string
  try {
    id = parseTransactionId(request.nextUrl.searchParams.get('id'))
  } catch (error) {
    if (error instanceof TransactionValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Transaction id ไม่ถูกต้อง' }, { status: 400 })
  }
  return saveTransaction(request, id)
}

export async function DELETE(request: NextRequest) {
  const context = await requireUser()
  if ('response' in context) return context.response
  const { user, portfolio } = context
  if (!user || !portfolio) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let id: string
  try {
    id = parseTransactionId(request.nextUrl.searchParams.get('id'))
  } catch (error) {
    if (error instanceof TransactionValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Transaction id ไม่ถูกต้อง' }, { status: 400 })
  }

  const serviceClient = await createServiceClient()
  let query = serviceClient
    .from('portfolio_transactions')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)
  if (portfolio.mode === 'portfolio') query = query.eq('portfolio_id', portfolio.portfolioId)
  const { data: deleted, error } = await query.select('id').maybeSingle()

  if (error) {
    if (error.code === 'P0001' && error.message === 'synced transaction is immutable') {
      return NextResponse.json({ error: 'รายการซื้อ/ขายจริงที่ Sync แล้วลบไม่ได้ เพื่อป้องกันยอดหุ้นและเงินไม่ตรงกัน', code: 'SYNCED_TRANSACTION_IMMUTABLE' }, { status: 409 })
    }
    if (isMigrationMissing(error)) {
      return NextResponse.json({
        error: 'Transaction Ledger ยังไม่ได้ติดตั้งฐานข้อมูล',
        migration_required: true,
        migration: 'supabase/migration_transactions_v1.21.0.sql',
      }, { status: 503 })
    }
    console.error('[transactions:DELETE] failed:', error)
    return NextResponse.json({ error: 'ลบธุรกรรมไม่สำเร็จ' }, { status: 500 })
  }
  if (!deleted) return NextResponse.json({ error: 'ไม่พบธุรกรรมในพอร์ตนี้' }, { status: 404 })

  return NextResponse.json({ ok: true })
}

import type { SupabaseClient } from '@supabase/supabase-js'
import YahooFinance from 'yahoo-finance2'
import { cacheGet, cacheSet } from '@/lib/cache'
import type { SplitEvent } from '@/lib/performance'
import { toHistorySymbol } from '@/lib/provider-symbol'
import { findPendingSplits, type PendingSplit, type RecordedSplit, type SplitHolding, type SplitLedgerRow } from '@/lib/stock-splits'

const yahooFinance = new YahooFinance()
const PROVIDER_DEADLINE_MS = 4_000
const PROVIDER_CONCURRENCY = 4
const PROVIDER_CACHE_SEC = 60 * 60
const MAX_LOOKBACK_YEARS = 5

export interface SplitScope { userId: string; portfolioId: string | null }

export interface SplitState {
  // false = ยังไม่ได้รัน migration: ปิดทั้งฟังก์ชัน (เจ้าของยืนยันไม่ได้ จึงไม่พักคำแนะนำ)
  available: boolean
  recorded: RecordedSplit[]
  pending: PendingSplit[]
  // หุ้นที่ถามผู้ให้บริการราคาไม่สำเร็จ
  unchecked: string[]
}

export function isSplitTableMissing(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return ['42P01', '42883', 'PGRST202', 'PGRST205'].includes(String(error.code ?? ''))
}

/** null = ยังไม่ได้ติดตั้งตาราง; error อื่นโยนออก เพราะคำนวณโดยไม่รู้การแตกพาร์จะได้ตัวเลขผิด */
export async function loadRecordedSplits(service: SupabaseClient, scope: SplitScope): Promise<RecordedSplit[] | null> {
  if (!scope.portfolioId) return null
  const { data, error } = await service
    .from('portfolio_stock_splits')
    .select('id, symbol, effective_date, numerator, denominator, mode, shares_before, shares_after, created_at')
    .eq('user_id', scope.userId)
    .eq('portfolio_id', scope.portfolioId)
    .order('effective_date', { ascending: false })
  if (error) {
    if (isSplitTableMissing(error)) return null
    throw new Error(`load stock splits: ${error.message}`)
  }
  return (data ?? []).map(row => ({
    id: String(row.id),
    symbol: String(row.symbol).toUpperCase(),
    effective_date: String(row.effective_date),
    numerator: Number(row.numerator),
    denominator: Number(row.denominator),
    mode: row.mode as RecordedSplit['mode'],
    shares_before: row.shares_before === null ? null : Number(row.shares_before),
    shares_after: row.shares_after === null ? null : Number(row.shares_after),
    created_at: String(row.created_at),
  }))
}

async function fetchProviderSplits(symbol: string, since: string, signal: AbortSignal): Promise<SplitEvent[] | null> {
  const key = `stock-splits:${symbol}:${since}`
  const cached = cacheGet<SplitEvent[]>(key)
  if (cached) return cached
  try {
    const result = await yahooFinance.chart(toHistorySymbol(symbol), {
      period1: new Date(`${since}T00:00:00Z`),
      interval: '1mo',
      events: 'split',
    }, { fetchOptions: { signal } })
    const splits = (result.events?.splits ?? []).map(split => ({
      symbol,
      effective_date: new Date(split.date).toISOString().slice(0, 10),
      numerator: split.numerator,
      denominator: split.denominator,
    }))
    cacheSet(key, splits, PROVIDER_CACHE_SEC)
    return splits
  } catch (error) {
    console.warn(`[stock-splits] provider check failed for ${symbol}:`, error instanceof Error ? error.message : error)
    return null
  }
}

function sinceDate(holding: SplitHolding, ledger: SplitLedgerRow[], now: Date): string {
  const floor = new Date(now)
  floor.setUTCFullYear(floor.getUTCFullYear() - MAX_LOOKBACK_YEARS)
  const dates = ledger.filter(row => row.symbol?.toUpperCase() === holding.symbol).map(row => row.trade_date)
  const created = Date.parse(holding.created_at ?? '')
  if (Number.isFinite(created)) dates.push(new Date(created).toISOString().slice(0, 10))
  const earliest = dates.sort()[0] ?? now.toISOString().slice(0, 10)
  const minimum = floor.toISOString().slice(0, 10)
  return earliest < minimum ? minimum : earliest
}

/** การแตกพาร์ที่บันทึกแล้วและที่รอยืนยันของหุ้นที่ถืออยู่ ถ้าถาม Yahoo ไม่ได้ คำแนะนำเดินต่อและรายงานใน unchecked */
export async function loadSplitState(
  service: SupabaseClient,
  scope: SplitScope,
  holdings: SplitHolding[],
  now: Date = new Date(),
): Promise<SplitState> {
  const recorded = await loadRecordedSplits(service, scope)
  if (recorded === null || !scope.portfolioId) return { available: false, recorded: [], pending: [], unchecked: [] }
  const held = holdings.filter(row => Number(row.shares) > 0).map(row => ({ ...row, symbol: row.symbol.toUpperCase(), shares: Number(row.shares) }))
  if (!held.length) return { available: true, recorded, pending: [], unchecked: [] }

  const { data, error } = await service
    .from('portfolio_transactions')
    .select('symbol, transaction_type, shares, trade_date')
    .eq('user_id', scope.userId)
    .eq('portfolio_id', scope.portfolioId)
    .in('transaction_type', ['BUY', 'SELL', 'OPENING_POSITION'])
    .in('symbol', held.map(row => row.symbol))
    .limit(5000)
  if (error) throw new Error(`load ledger for stock splits: ${error.message}`)
  const ledger: SplitLedgerRow[] = (data ?? []).map(row => ({
    symbol: String(row.symbol).toUpperCase(),
    transaction_type: row.transaction_type as SplitLedgerRow['transaction_type'],
    shares: row.shares === null ? null : Number(row.shares),
    trade_date: String(row.trade_date),
  }))

  const signal = AbortSignal.timeout(PROVIDER_DEADLINE_MS)
  const pending: PendingSplit[] = []
  const unchecked: string[] = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(PROVIDER_CONCURRENCY, held.length) }, async () => {
    while (next < held.length) {
      const holding = held[next++]
      const providerSplits = await fetchProviderSplits(holding.symbol, sinceDate(holding, ledger, now), signal)
      if (providerSplits === null) unchecked.push(holding.symbol)
      else pending.push(...findPendingSplits({ holding, providerSplits, recorded, ledger, nowMs: now.getTime() }))
    }
  }))
  return {
    available: true,
    recorded,
    pending: pending.sort((a, b) => a.symbol.localeCompare(b.symbol) || a.effective_date.localeCompare(b.effective_date)),
    unchecked: unchecked.sort(),
  }
}

import type { SupabaseClient } from '@supabase/supabase-js'
import YahooFinance from 'yahoo-finance2'
import { cacheGet, cacheSet } from '@/lib/cache'
import type { SplitEvent } from '@/lib/performance'
import { toHistorySymbol } from '@/lib/provider-symbol'
import type { DetailedAnalysisResult } from '@/types'
import { getResultTimestamp } from '@/lib/latest-analysis'
import { findPendingSplits, isSplitSizedJump, splitPause, type PendingSplit, type RecordedSplit, type SplitHolding, type SplitLedgerRow } from '@/lib/stock-splits'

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
    .select('id, symbol, effective_date, numerator, denominator, mode, shares_before, shares_after, trades_before, created_at')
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
    trades_before: Array.isArray(row.trades_before) ? row.trades_before.map(String) : [],
    created_at: String(row.created_at),
  }))
}

/** เติมเวลาทำรายการให้เฉพาะแถวที่ลงวันที่ตรงกับวันแตกพาร์ของหุ้นตัวนั้น (แถวอื่นวันที่บอกได้เองว่าก่อนหรือหลัง) */
export async function withTradeTimes<T extends { id: string; symbol: string | null; trade_date: string }>(
  service: SupabaseClient,
  scope: SplitScope,
  rows: readonly T[],
  splits: ReadonlyArray<Pick<SplitEvent, 'symbol' | 'effective_date'>>,
): Promise<Array<T & { executed_at?: string | null }>> {
  const splitDays = new Set(splits.map(split => `${split.symbol.toUpperCase()} ${split.effective_date}`))
  const ids = rows.filter(row => splitDays.has(`${row.symbol?.toUpperCase()} ${row.trade_date}`)).map(row => row.id)
  if (!ids.length || !scope.portfolioId) return [...rows]
  const { data, error } = await service
    .from('portfolio_transaction_times')
    .select('transaction_id, executed_at')
    .eq('user_id', scope.userId)
    .eq('portfolio_id', scope.portfolioId)
    .in('transaction_id', ids)
  if (error) throw new Error(`load trade times for stock splits: ${error.message}`)
  const times = new Map((data ?? []).map(row => [String(row.transaction_id), String(row.executed_at)]))
  return rows.map(row => times.has(row.id) ? { ...row, executed_at: times.get(row.id) } : row)
}

export interface UndatedTrade { id: string; transaction_type: string; shares: number; created_at: string }

/** รายการของวันแตกพาร์ที่ไม่มีเวลา: เจ้าของต้องตอบว่าซื้อขายก่อนหรือหลังแตกพาร์ */
export async function loadUndatedTrades(service: SupabaseClient, scope: SplitScope, symbol: string, date: string): Promise<UndatedTrade[]> {
  const { data, error } = await service
    .from('portfolio_transactions')
    .select('id, symbol, transaction_type, shares, trade_date, created_at')
    .eq('user_id', scope.userId)
    .eq('portfolio_id', scope.portfolioId)
    .eq('symbol', symbol)
    .eq('trade_date', date)
    .in('transaction_type', ['BUY', 'SELL', 'OPENING_POSITION'])
    .order('created_at', { ascending: true })
  if (error) throw new Error(`load split day trades: ${error.message}`)
  const rows = await withTradeTimes(service, scope, (data ?? []).map(row => ({
    id: String(row.id), symbol: String(row.symbol), transaction_type: String(row.transaction_type),
    shares: Number(row.shares), trade_date: String(row.trade_date), created_at: String(row.created_at),
  })), [{ symbol, effective_date: date }])
  return rows.filter(row => !row.executed_at).map(({ id, transaction_type, shares, created_at }) => ({ id, transaction_type, shares, created_at }))
}

export interface StoredAnalysis { result: DetailedAnalysisResult; analysedAtMs: number }

/** ผลล่าสุดนอกรอบหลังตลาดปิด (เจ้าของกดวิเคราะห์เอง รอบก่อนตลาดเปิด หรือป้ายราคาเปลี่ยนแรง) */
export async function loadLatestStoredAnalyses(service: SupabaseClient, scope: SplitScope, symbols: readonly string[]): Promise<Map<string, StoredAnalysis>> {
  if (!symbols.length) return new Map()
  let query = service.from('manual_latest_analyses').select('symbol, result, analysed_at').eq('user_id', scope.userId).in('symbol', [...symbols])
  if (scope.portfolioId) query = query.eq('portfolio_id', scope.portfolioId)
  const { data, error } = await query
  if (error) throw new Error(`load latest stored analyses: ${error.message}`)
  return new Map((data ?? []).filter(row => row.result).map(row => {
    const result = row.result as DetailedAnalysisResult
    return [String(row.symbol).toUpperCase(), { result, analysedAtMs: getResultTimestamp(result, String(row.analysed_at)) }]
  }))
}

export interface UncheckedJump { jump: { before: number; after: number }; baseline: DetailedAnalysisResult }

/** หุ้นที่ถาม Yahoo ไม่สำเร็จและราคาห่างจากรอบหลังตลาดปิดล่าสุดขนาดการแตกพาร์: จำนวนหุ้นกับราคาอาจคนละหน่วย จึงถือว่าไม่รู้มูลค่า */
export async function loadUncheckedJumps(
  service: SupabaseClient,
  scope: SplitScope,
  state: Pick<SplitState, 'recorded' | 'unchecked'>,
  priceOf: (symbol: string) => number | null | undefined,
): Promise<Map<string, UncheckedJump>> {
  const jumps = new Map<string, UncheckedJump>()
  if (!state.unchecked.length) return jumps
  let query = service.from('daily_analyses').select('symbol, result, analysis_date').eq('user_id', scope.userId).in('symbol', state.unchecked)
    .is('error', null).order('analysis_date', { ascending: false }).limit(500)
  if (scope.portfolioId) query = query.eq('portfolio_id', scope.portfolioId)
  const { data, error } = await query
  if (error) throw new Error(`load previous analyses for unchecked splits: ${error.message}`)
  const seen = new Set<string>()
  for (const row of data ?? []) {
    const symbol = String(row.symbol).toUpperCase()
    const baseline = row.result as DetailedAnalysisResult | null
    if (seen.has(symbol) || !baseline?.technical) continue
    seen.add(symbol)
    const before = baseline.technical.lastClose
    const after = priceOf(symbol)
    // ราคาเปลี่ยนเพราะการแตกพาร์ที่บันทึกแล้ว = จำนวนหุ้นถูกปรับแล้ว
    if (before == null || after == null || !isSplitSizedJump(after, before)) continue
    if (splitPause(symbol, getResultTimestamp(baseline, `${row.analysis_date}T00:00:00+07:00`), state.recorded, [])) continue
    jumps.set(symbol, { jump: { before, after }, baseline })
  }
  return jumps
}

// v1.46.0: ผลเดิมใช้กับราคาใหม่ไม่ได้ จึงทับด้วยเครื่องหมาย priceJump ให้หน้าจอซ่อนและขึ้นป้าย (วิเคราะห์ใหม่รอบถัดไปหรือกดเองจะมาแทน)
// ข้อความทั้งหมดเป็นข้อความคงที่ของระบบ ไม่มีข้อความจาก AI
// เก็บเป็น "ถือต่อ" และไม่มีตัวเลขซื้อขาย เพื่อให้แอปรุ่นก่อนที่ไม่รู้จักเครื่องหมายนี้ไม่แสดงคำสั่งซื้อขายเดิม
export async function savePriceJump(service: SupabaseClient, scope: SplitScope, symbol: string, baseline: DetailedAnalysisResult, jump: { before: number; after: number }) {
  const text = `ราคาเปลี่ยนจาก $${jump.before} เป็น $${jump.after} อาจเป็นการแตกพาร์/รวมพาร์หรือข่าวสำคัญ ผลวิเคราะห์เดิมจึงใช้ไม่ได้ กรุณาตรวจกับแอปโบรกเกอร์แล้ววิเคราะห์ใหม่หลังตลาดเปิด`
  const analysedAt = new Date().toISOString()
  const marker: DetailedAnalysisResult = {
    symbol,
    disclaimer: baseline.disclaimer,
    technicalSummary: '',
    newsImpact: [],
    risksAndOpportunities: { caution: text, opportunity: '' },
    recommendation: { action: 'HOLD', buyConditions: '', sellConditions: '' },
    risks: [],
    summary: text,
    analysedAt,
    sector: baseline.sector,
    business: baseline.business,
    technical: baseline.technical,
    usedPrice: jump.after,
    usedNews: [],
    analysisMode: 'PREMARKET_TRIGGER',
    baselineAction: baseline.recommendation.action,
    baselineAnalysedAt: baseline.analysedAt,
    priceJump: jump,
  }
  return service.rpc('save_latest_manual_analysis', {
    p_user_id: scope.userId,
    ...(scope.portfolioId ? { p_portfolio_id: scope.portfolioId } : {}),
    p_symbol: symbol,
    p_result: marker,
    p_analysed_at: analysedAt,
  })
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
    .select('id, symbol, transaction_type, shares, trade_date')
    .eq('user_id', scope.userId)
    .eq('portfolio_id', scope.portfolioId)
    .in('transaction_type', ['BUY', 'SELL', 'OPENING_POSITION'])
    .in('symbol', held.map(row => row.symbol))
    .limit(5000)
  if (error) throw new Error(`load ledger for stock splits: ${error.message}`)
  const rows: SplitLedgerRow[] = (data ?? []).map(row => ({
    id: String(row.id),
    symbol: String(row.symbol).toUpperCase(),
    transaction_type: row.transaction_type as SplitLedgerRow['transaction_type'],
    shares: row.shares === null ? null : Number(row.shares),
    trade_date: String(row.trade_date),
  }))

  const signal = AbortSignal.timeout(PROVIDER_DEADLINE_MS)
  const provider: Array<{ holding: (typeof held)[number]; splits: SplitEvent[] }> = []
  const unchecked: string[] = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(PROVIDER_CONCURRENCY, held.length) }, async () => {
    while (next < held.length) {
      const holding = held[next++]
      const providerSplits = await fetchProviderSplits(holding.symbol, sinceDate(holding, rows, now), signal)
      if (providerSplits === null) unchecked.push(holding.symbol)
      else if (providerSplits.length) provider.push({ holding, splits: providerSplits })
    }
  }))
  const ledger = await withTradeTimes(service, scope, rows, [...recorded, ...provider.flatMap(item => item.splits)])
  const pending = provider.flatMap(item => findPendingSplits({ holding: item.holding, providerSplits: item.splits, recorded, ledger, nowMs: now.getTime() }))
  return {
    available: true,
    recorded,
    pending: pending.sort((a, b) => a.symbol.localeCompare(b.symbol) || a.effective_date.localeCompare(b.effective_date)),
    unchecked: unchecked.sort(),
  }
}

import { replayLedgerShares, type PerformanceTransactionType, type SplitEvent } from '@/lib/performance'

// v1.46.0: การแตกพาร์/รวมพาร์ — กติกาบริสุทธิ์ (ไม่เรียกเครือข่ายหรือฐานข้อมูล)
// ADJUSTED = ระบบแปลงหุ้นและต้นทุนในพอร์ตให้ · LEDGER_ONLY = เจ้าของแก้หุ้นในพอร์ตไปแล้ว บันทึกไว้แปลงประวัติเท่านั้น
// DISMISSED = เจ้าของยืนยันว่าไม่ใช่การแตกพาร์ (ไม่ถูกนำไปคำนวณ)
export type SplitMode = 'ADJUSTED' | 'LEDGER_ONLY' | 'DISMISSED'

export interface RecordedSplit extends SplitEvent {
  id: string
  mode: SplitMode
  shares_before: number | null
  shares_after: number | null
  // รายการของวันแตกพาร์ที่ไม่มีเวลา ซึ่งเจ้าของตอบว่าซื้อขายก่อนแตกพาร์
  trades_before: string[]
  created_at: string
}

export interface SplitLedgerRow {
  id: string
  executed_at?: string | null
  symbol: string | null
  transaction_type: PerformanceTransactionType
  shares: number | null
  trade_date: string
}

export interface SplitHolding {
  symbol: string
  shares: number
  created_at?: string | null
}

export interface PendingSplit extends SplitEvent {
  // true = จำนวนหุ้นในพอร์ตยังเป็นก่อนแตกพาร์ (หรือพิสูจน์ไม่ได้) จึงต้องพักคำแนะนำ
  blocking: boolean
  // true = อัตราไม่ปกติ (แยกบริษัทลูก หรือรวมพาร์พร้อมแยกบริษัท) ระบบไม่รู้ว่าจำนวนหุ้นเปลี่ยนไหม แจ้งให้ตรวจกับโบรกเกอร์เท่านั้น
  unusual: boolean
  // จำนวนหุ้นที่ควรเป็นหลังแตกพาร์ทุกครั้งที่รออยู่ ใช้นับน้ำหนักในพอร์ตระหว่างรอยืนยัน
  // null = ธุรกรรมอธิบายหุ้นในพอร์ตไม่ครบ เจ้าของอาจแก้จำนวนไปแล้วหรือยังก็ได้ จึงไม่คูณอัตราให้และถือว่าไม่รู้มูลค่า
  adjusted_shares: number | null
}

// PRICE_JUMP = รอบก่อนตลาดเปิดพบราคาเปลี่ยนแรงผิดปกติ ผลเดิมใช้ไม่ได้จนกว่าจะวิเคราะห์ใหม่
export type SplitPauseKind = 'UNCONFIRMED' | 'OLD_RESULT' | 'PRICE_JUMP'

export const MAX_SPLIT_PART = 10_000
// วันที่ที่เจ้าของกรอกอาจต่างจากของ Yahoo ได้ไม่กี่วัน
export const SPLIT_DATE_TOLERANCE_DAYS = 7
const LEDGER_MATCH_TOLERANCE = 0.000001
/** ราคาปิดที่เก่ากว่านี้ไม่ใช้เป็นฐานเทียบว่าราคาเปลี่ยนแรง (ครอบคลุมวันหยุดยาวและรอบที่พลาดไม่กี่วัน) */
export const PRICE_BASELINE_MAX_MS = 10 * 86_400_000
// สหรัฐเริ่มซื้อขายก่อนตลาดเปิดเวลา 4:00 น. นิวยอร์ก — ราคาก่อนเวลานี้ของวันที่มีผลยังเป็นราคาก่อนแตกพาร์
const SPLIT_PRICE_HOUR = 'T08:00:00Z'

export const splitEffectiveMs = (split: Pick<SplitEvent, 'effective_date'>): number => Date.parse(`${split.effective_date}${SPLIT_PRICE_HOUR}`)

// Yahoo รายงานการแยกบริษัทลูกเป็น "split" ด้วย (เช่น WDC 1323:1000 ก.พ. 2025) ซึ่งจำนวนหุ้นไม่เปลี่ยน
// การแตกพาร์จริงมีฝั่งหนึ่งเป็นเลขน้อย ๆ (10:1, 3:2, 21:20, 1:25)
export function isShareSplit(split: Pick<SplitEvent, 'numerator' | 'denominator'>): boolean {
  const { numerator, denominator } = split
  return Number.isInteger(numerator) && Number.isInteger(denominator)
    && numerator > 0 && denominator > 0 && numerator !== denominator
    && Math.max(numerator, denominator) <= MAX_SPLIT_PART
    && Math.min(numerator, denominator) <= 20
}

const US_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' })
export const usMarketDate = (iso: string): string | null => {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? US_DATE.format(ms) : null
}

interface TradeMoment { id?: string; trade_date: string; executed_at?: string | null }

/**
 * วันที่ในธุรกรรมเป็นวันที่ไทย แต่วันแตกพาร์เป็นวันที่สหรัฐ: ไม้หลังเที่ยงคืนไทยของคืนก่อนแตกพาร์ลงวันที่ตรงกับวันแตกพาร์พอดี
 * มีเวลา = เทียบวันที่สหรัฐ, ไม่มีเวลา = ใช้คำตอบของเจ้าของ (ต้องตรงกับ stock_split_internal.traded_before)
 */
export function tradedBeforeSplit(trade: TradeMoment, split: { effective_date: string; trades_before?: readonly string[] }): boolean {
  if (trade.trade_date !== split.effective_date) return trade.trade_date < split.effective_date
  const marketDate = trade.executed_at ? usMarketDate(trade.executed_at) : null
  if (marketDate !== null) return marketDate < split.effective_date
  return trade.id !== undefined && (split.trades_before ?? []).includes(trade.id)
}

/** ติดป้ายรายการของวันแตกพาร์ที่ซื้อขายก่อนแตกพาร์ ก่อนส่งเข้าการคำนวณใน lib/performance.ts */
export function markTradesBeforeSplit<T extends TradeMoment & { symbol: string | null }>(
  rows: readonly T[],
  splits: ReadonlyArray<{ symbol: string; effective_date: string; trades_before?: readonly string[] }>,
): Array<T & { before_split?: boolean }> {
  return rows.map(row => splits.some(split => split.symbol.toUpperCase() === row.symbol?.toUpperCase()
    && split.effective_date === row.trade_date && tradedBeforeSplit(row, split)) ? { ...row, before_split: true } : row)
}

export function appliedSplits<T extends { mode: SplitMode }>(splits: readonly T[]): T[] {
  return splits.filter(split => split.mode !== 'DISMISSED')
}

const daysApart = (a: string, b: string): number => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000

// บันทึกได้ไม่เกิน MAX_SPLIT_PART ต่อฝั่ง; อัตราของการแยกบริษัทบางรายการใหญ่กว่านั้น จึงย่อให้พอแสดงและบันทึกว่า "ไม่ใช่การแตกพาร์" ได้
function recordableRatio(numerator: number, denominator: number): { numerator: number; denominator: number } | null {
  if (!(numerator > 0 && denominator > 0) || numerator === denominator) return null
  if (Number.isInteger(numerator) && Number.isInteger(denominator) && Math.max(numerator, denominator) <= MAX_SPLIT_PART) return { numerator, denominator }
  const ratio = Math.max(numerator, denominator) / Math.min(numerator, denominator)
  let small = 1000
  while (small > 1 && ratio * small > MAX_SPLIT_PART) small /= 10
  const large = Math.round(ratio * small)
  if (large === small || large > MAX_SPLIT_PART) return null
  return numerator > denominator ? { numerator: large, denominator: small } : { numerator: small, denominator: large }
}

export function findPendingSplits(input: {
  holding: SplitHolding
  providerSplits: readonly SplitEvent[]
  recorded: readonly RecordedSplit[]
  ledger: readonly SplitLedgerRow[]
  nowMs: number
}): PendingSplit[] {
  const symbol = input.holding.symbol.toUpperCase()
  const own = <T extends { symbol: string | null }>(rows: readonly T[]) => rows.filter(row => row.symbol?.toUpperCase() === symbol)
  const recorded = own(input.recorded)
  const ledger = own(input.ledger).filter(row => ['BUY', 'SELL', 'OPENING_POSITION'].includes(row.transaction_type))
  const applied = appliedSplits(recorded)
  const total = (rows: SplitLedgerRow[], splits: ReadonlyArray<SplitEvent & { trades_before?: string[] }>) =>
    replayLedgerShares(markTradesBeforeSplit(rows, splits), splits).get(symbol) ?? 0
  const before = total(ledger, applied)
  // หุ้นในพอร์ตที่ไม่มีธุรกรรมรองรับ (เช่น พอร์ตที่ตั้งไว้ก่อนเริ่มจดธุรกรรม)
  const unexplained = input.holding.shares - before
  const createdMs = Date.parse(input.holding.created_at ?? '')
  // รายการของวันแตกพาร์ที่ยังไม่มีเวลาอาจอยู่ฝั่งไหนก็ได้ จึงตรวจทั้งสองแบบ
  const everyId = ledger.map(row => row.id)
  // และแบบนับเฉพาะรายการซื้อไว้ก่อน ซึ่งเป็นกรณีที่มีหุ้นก่อนแตกพาร์มากที่สุด
  const buyIds = ledger.filter(row => row.transaction_type !== 'SELL').map(row => row.id)

  const missing: Array<SplitEvent & { unusual: boolean }> = []
  for (const split of own(input.providerSplits)) {
    if (!(splitEffectiveMs(split) <= input.nowMs)) continue
    if (recorded.some(row => daysApart(row.effective_date, split.effective_date) <= SPLIT_DATE_TOLERANCE_DAYS)) continue
    const earlier = applied.filter(row => row.effective_date < split.effective_date)
    const heldInLedger = [[], everyId, buyIds].some(trades_before =>
      total(ledger.filter(row => tradedBeforeSplit(row, { ...split, trades_before })), earlier) > LEDGER_MATCH_TOLERANCE)
    const heldOutsideLedger = unexplained > LEDGER_MATCH_TOLERANCE && createdMs < splitEffectiveMs(split)
    if (!heldInLedger && !heldOutsideLedger) continue
    if (isShareSplit(split)) missing.push({ symbol, effective_date: split.effective_date, numerator: split.numerator, denominator: split.denominator, unusual: false })
    else {
      const ratio = recordableRatio(split.numerator, split.denominator)
      if (ratio) missing.push({ symbol, effective_date: split.effective_date, ...ratio, unusual: true })
    }
  }

  const real = missing.filter(split => !split.unusual)
  const after = (trades_before: string[]) => total(ledger, [...applied, ...real.map(split => ({ ...split, trades_before }))])
  const matches = (value: number) => Math.abs(input.holding.shares - value) <= LEDGER_MATCH_TOLERANCE
  const alreadyAdjusted = ledger.length > 0 && !matches(before) && (matches(after([])) || matches(after(everyId)))
  // รู้จำนวนหลังแตกพาร์แน่ชัดเมื่อธุรกรรมตรงกับพอร์ต และไม่มีรายการวันแตกพาร์ที่ยังไม่รู้ว่าเกิดก่อนหรือหลัง
  const undated = ledger.some(row => !row.executed_at && real.some(split => split.effective_date === row.trade_date))
  const certain = ledger.length > 0 && matches(before) && !undated
  const adjusted_shares = alreadyAdjusted || !real.length ? input.holding.shares : certain ? after([]) : null
  return missing
    .map(split => ({ ...split, blocking: !split.unusual && !alreadyAdjusted, adjusted_shares }))
    .sort((a, b) => a.effective_date.localeCompare(b.effective_date))
}

/** คำแนะนำที่ใช้ไม่ได้: ยังไม่ยืนยันการแตกพาร์ หรือวิเคราะห์ไว้ก่อนแตกพาร์/ก่อนปรับพอร์ต (ราคาและต้นทุนคนละหน่วย) */
export function splitPause(
  symbolInput: string,
  analysedAtMs: number,
  recorded: readonly RecordedSplit[],
  pending: readonly PendingSplit[],
): SplitPauseKind | null {
  const symbol = symbolInput.toUpperCase()
  if (pending.some(split => split.symbol === symbol && split.blocking)) return 'UNCONFIRMED'
  const oldResult = appliedSplits(recorded).some(split => {
    if (split.symbol.toUpperCase() !== symbol) return false
    const confirmedMs = split.mode === 'ADJUSTED' ? Date.parse(split.created_at) : 0
    return analysedAtMs < Math.max(splitEffectiveMs(split), Number.isFinite(confirmedMs) ? confirmedMs : 0)
  })
  return oldResult ? 'OLD_RESULT' : null
}

export interface ClientSplitState {
  recorded: RecordedSplit[]
  pending: PendingSplit[]
  // หุ้นที่ถาม Yahoo ไม่สำเร็จ: ผลยังแสดง แต่ต้องบอกว่ายังไม่ได้ตรวจ
  unchecked: string[]
}

/**
 * ผลวิเคราะห์ที่แสดงได้: ตัดของหุ้นที่พักไว้ออกก่อนแสดง (หน้าพอร์ตและคำแนะนำวันนี้ใช้ตัวเดียวกัน)
 * ผลที่ไม่มีเวลาวิเคราะห์ถือว่าเก่า
 */
export function withoutPausedAnalyses<A extends { analysedAt?: string | null; priceJump?: unknown }>(
  analyses: Record<string, A>,
  analysisDates: Record<string, string>,
  heldSymbols: readonly string[],
  state: ClientSplitState,
): { analyses: Record<string, A>; analysisDates: Record<string, string>; splitPauses: Record<string, SplitPauseKind>; splitUnchecked: string[]; splitUnusual: string[] } {
  const splitPauses: Record<string, SplitPauseKind> = {}
  for (const symbol of new Set([...heldSymbols, ...Object.keys(analyses)])) {
    const analysis = analyses[symbol]
    const analysedAt = analysis ? Date.parse(analysis.analysedAt ?? '') : Number.POSITIVE_INFINITY
    const pause = splitPause(symbol, Number.isNaN(analysedAt) ? 0 : analysedAt, state.recorded, state.pending) ?? (analysis?.priceJump ? 'PRICE_JUMP' : null)
    if (pause) splitPauses[symbol.toUpperCase()] = pause
  }
  const visible = <T,>(rows: Record<string, T>) => Object.fromEntries(Object.entries(rows).filter(([symbol]) => !splitPauses[symbol.toUpperCase()]))
  return {
    analyses: visible(analyses),
    analysisDates: visible(analysisDates),
    splitPauses,
    splitUnchecked: state.unchecked,
    splitUnusual: state.pending.filter(split => split.unusual).map(split => split.symbol),
  }
}

/** หุ้นที่รอยืนยันยังนับน้ำหนักในพอร์ตให้ถูก: แปลงจำนวนและต้นทุนในหน่วยความจำเท่านั้น ไม่บันทึก */
export function withPendingSplits<T extends { symbol: string; shares: number | string; cost_basis?: number | string | null }>(
  rows: readonly T[],
  pending: readonly PendingSplit[],
): T[] {
  return rows.map(row => {
    const adjusted = pending.find(split => split.blocking && split.symbol === String(row.symbol).toUpperCase())?.adjusted_shares
    if (adjusted == null) return row // null: จำนวนหุ้นไม่แน่ชัด ผู้เรียกต้องไม่นับมูลค่า (ดู unknownShareSymbols)
    const cost = row.cost_basis == null ? row.cost_basis : Number(row.cost_basis) * Number(row.shares) / adjusted
    return { ...row, shares: adjusted, cost_basis: cost }
  })
}

/** หุ้นที่ไม่รู้จำนวนที่แท้จริง (รอยืนยันแบบประมาณไม่ได้ หรืออัตราไม่ปกติ): ไม่นับมูลค่า เพื่อให้เพดานสัดส่วนตรวจแบบระวังไว้ก่อน */
export function unknownShareSymbols(pending: readonly PendingSplit[]): string[] {
  return [...new Set(pending.filter(split => split.unusual || (split.blocking && split.adjusted_shares === null)).map(split => split.symbol))]
}

/** ผลที่วิเคราะห์ไว้หลังรอบหลังตลาดปิดล่าสุดด้วยราคาใกล้ราคาใหม่แล้ว = ยังใช้ได้ ไม่ทับด้วยป้ายราคาเปลี่ยนแรง */
export function keepsNewerResult(
  latest: { result: { priceJump?: unknown; usedPrice?: number | null }; analysedAtMs: number } | undefined,
  baselineAtMs: number,
  price: number,
): boolean {
  return Boolean(latest && !latest.result.priceJump && latest.analysedAtMs > baselineAtMs
    && latest.result.usedPrice != null && !isSplitSizedJump(price, latest.result.usedPrice))
}

/** ราคาและจำนวนของไม้ล่าสุดในหน่วยหุ้นปัจจุบัน (ด่านกันซื้อซ้ำเทียบกับราคาวันนี้) */
export function adjustPastTrade<T extends TradeMoment & { shares: number | null; price: number | null }>(
  trade: T,
  symbol: string,
  splits: readonly RecordedSplit[],
): T {
  const ratio = appliedSplits(splits)
    .filter(split => split.symbol.toUpperCase() === symbol.toUpperCase() && tradedBeforeSplit(trade, split))
    .reduce((value, split) => value * split.numerator / split.denominator, 1)
  if (ratio === 1) return trade
  return {
    ...trade,
    shares: trade.shares === null ? null : trade.shares * ratio,
    price: trade.price === null ? null : trade.price / ratio,
  }
}

interface TrackRecordPrices {
  symbol: string
  analysis_date: string
  action: string
  price_at_analysis: number
  price_now: number
  evaluated_date: string
  pct_change: number
  is_correct: boolean
}

/** สถิติ AI: ถ้ามีการแตกพาร์คั่นระหว่างวันวิเคราะห์กับวันวัดผล เทียบราคาในหน่วยเดียวกัน (เกณฑ์ถูก/ผิดเดียวกับ get_track_record) */
export function adjustTrackRecord<T extends TrackRecordPrices>(rows: readonly T[], splits: readonly RecordedSplit[]): T[] {
  return rows.map(row => {
    // รอบวิเคราะห์ของวันที่มีผลรันก่อนตลาดเปิด จึงยังเป็นราคาก่อนแตกพาร์
    const ratio = appliedSplits(splits)
      .filter(split => split.symbol.toUpperCase() === row.symbol.toUpperCase()
        && split.effective_date >= row.analysis_date && split.effective_date < row.evaluated_date)
      .reduce((value, split) => value * split.numerator / split.denominator, 1)
    const price = Number(row.price_at_analysis) / ratio
    const now = Number(row.price_now)
    if (ratio === 1 || !(price > 0) || !Number.isFinite(now)) return row
    const change = (now - price) / price
    const correct = row.action === 'BUY' ? now > price
      : row.action === 'SELL_ALL' || row.action === 'SELL_PARTIAL' ? now < price
        : row.action === 'HOLD' && Math.abs(change) <= 0.05
    return { ...row, price_at_analysis: price, pct_change: Math.round(change * 10_000) / 100, is_correct: correct }
  })
}

/** ตัวเลขสรุปของการ์ด Track Record หลังปรับแถวแล้ว (รูปแบบและการเรียงเดียวกับ /api/track-record) */
export function adjustTrackRecordSummary<R extends TrackRecordPrices, D extends { rows?: R[] }>(data: D, splits: readonly RecordedSplit[]): D {
  const original = data.rows ?? []
  const rows = adjustTrackRecord(original, splits)
  if (rows.every((row, index) => row === original[index])) return data
  const score = (list: readonly R[]) => {
    const correct = list.filter(row => row.is_correct).length
    return { total: list.length, correct, winRatePct: Math.round((correct / list.length) * 1000) / 10 }
  }
  return {
    ...data,
    rows,
    overall: score(rows),
    bySymbol: [...new Set(rows.map(row => row.symbol))]
      .map(symbol => ({ symbol, ...score(rows.filter(row => row.symbol === symbol)) }))
      .sort((a, b) => b.winRatePct - a.winRatePct),
  }
}

export interface SplitTradeProblem { split: RecordedSplit; kind: 'BEFORE_SPLIT' | 'TIME_NEEDED' }

/**
 * รายการใหม่เทียบกับการแตกพาร์ที่บันทึกแล้ว: BEFORE_SPLIT = จำนวนหุ้นคนละหน่วยกับพอร์ตที่ปรับแล้ว
 * TIME_NEEDED = ลงวันที่ตรงกับวันแตกพาร์แต่ไม่มีเวลา จึงบอกไม่ได้ว่าก่อนหรือหลัง
 */
export function splitTradeProblem(trade: { symbol: string | null; trade_date: string; executed_at?: string | null }, splits: readonly RecordedSplit[]): SplitTradeProblem | null {
  const own = appliedSplits(splits).filter(split => split.symbol.toUpperCase() === trade.symbol?.toUpperCase())
  const before = own.find(split => tradedBeforeSplit({ trade_date: trade.trade_date, executed_at: trade.executed_at }, split))
  if (before) return { split: before, kind: 'BEFORE_SPLIT' }
  const undated = trade.executed_at ? undefined : own.find(split => split.effective_date === trade.trade_date)
  return undated ? { split: undated, kind: 'TIME_NEEDED' } : null
}

export function splitTradeMessage({ split, kind }: SplitTradeProblem): string {
  return kind === 'BEFORE_SPLIT'
    ? `${split.symbol} แตกพาร์เมื่อ ${split.effective_date} และปรับพอร์ตแล้ว จึงบันทึกรายการก่อนแตกพาร์แบบปรับพอร์ตอัตโนมัติไม่ได้ ให้เพิ่มเองที่หน้าธุรกรรม แล้วแก้จำนวนหุ้นในพอร์ต`
    : `${split.symbol} แตกพาร์วันที่ ${split.effective_date} (วันที่สหรัฐ) กรุณาใส่เวลาที่ทำรายการ (เวลาไทย) ที่หน้าธุรกรรม เพื่อให้รู้ว่าเป็นหุ้นก่อนหรือหลังแตกพาร์`
}

// ก่อนตลาดเปิดของวันแตกพาร์ Yahoo ยังไม่รายงาน แต่ราคาเปลี่ยนแล้ว: ราคาที่ต่างจากรอบก่อนเกินเท่านี้ใช้วิเคราะห์ต่อไม่ได้
export function isSplitSizedJump(price: number | null | undefined, previousClose: number | null | undefined): boolean {
  if (!(typeof price === 'number' && price > 0) || !(typeof previousClose === 'number' && previousClose > 0)) return false
  const ratio = price / previousClose
  return ratio <= 0.55 || ratio >= 1.8
}

const US_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
// เผื่อให้ราคาแรกของวันมาถึงผู้ให้บริการราคา
const LIVE_PRICE_FROM = '09:35'

/**
 * ก่อนตลาดเปิด ราคาสดอาจยังเป็นราคาปิดของวันก่อน (ราคาก่อนแตกพาร์) ผลที่ใช้ราคานั้นต้องไม่มาแทนป้ายราคาเปลี่ยนแรงของเช้าวันเดียวกัน
 */
export function isPriceFromBeforeJump(jump: { after: number }, markedAtMs: number, price: number | null, nowMs: number): boolean {
  if (US_DATE.format(markedAtMs) !== US_DATE.format(nowMs) || US_TIME.format(nowMs) >= LIVE_PRICE_FROM) return false
  return price === null || isSplitSizedJump(price, jump.after)
}

export class SplitValidationError extends Error {}

export interface SplitInput extends SplitEvent {
  mode: SplitMode
  expected_shares: number | null
  dry_run: boolean
  trades_before: string[]
  trades_after: string[]
}

export function parseSplitInput(body: Record<string, unknown>, todayEt: string): SplitInput {
  const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase() : ''
  if (!/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(symbol)) throw new SplitValidationError('ชื่อย่อหุ้นไม่ถูกต้อง')
  const date = typeof body.effective_date === 'string' ? body.effective_date : ''
  const parsed = Date.parse(`${date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date) {
    throw new SplitValidationError('วันที่มีผลไม่ถูกต้อง')
  }
  if (date > todayEt) throw new SplitValidationError('วันที่มีผลยังมาไม่ถึง (นับตามวันที่ในสหรัฐ)')
  const part = (value: unknown): number => {
    const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
    if (!Number.isInteger(number) || number < 1 || number > MAX_SPLIT_PART) throw new SplitValidationError('อัตราส่วนต้องเป็นจำนวนเต็ม 1 ถึง 10,000')
    return number
  }
  const numerator = part(body.numerator)
  const denominator = part(body.denominator)
  if (numerator === denominator) throw new SplitValidationError('อัตราส่วนก่อนและหลังต้องไม่เท่ากัน')
  const mode = body.mode
  if (mode !== 'ADJUSTED' && mode !== 'LEDGER_ONLY' && mode !== 'DISMISSED') throw new SplitValidationError('วิธีบันทึกไม่ถูกต้อง')
  const expected = body.expected_shares == null ? null : Number(body.expected_shares)
  if (expected !== null && !Number.isFinite(expected)) throw new SplitValidationError('จำนวนหุ้นไม่ถูกต้อง')
  const ids = (value: unknown): string[] => {
    if (value == null) return []
    if (!Array.isArray(value) || value.length > 200 || !value.every(id => typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) {
      throw new SplitValidationError('คำตอบของรายการวันแตกพาร์ไม่ถูกต้อง')
    }
    return value as string[]
  }
  return {
    symbol, effective_date: date, numerator, denominator, mode, expected_shares: expected, dry_run: body.dry_run === true,
    trades_before: ids(body.trades_before), trades_after: ids(body.trades_after),
  }
}

/** ราคาที่ผู้ใช้ตั้งไว้ (แผนเทรด/กฎเตือน) ก่อนบันทึกการแตกพาร์ = อาจเป็นราคาก่อนแตกพาร์ เตือนให้ตรวจ ไม่แก้ให้ */
export function priceSetBeforeSplit(symbol: string | null, updatedAt: string, recorded: readonly RecordedSplit[]): RecordedSplit | null {
  const updatedMs = Date.parse(updatedAt)
  if (!symbol || !Number.isFinite(updatedMs)) return null
  return appliedSplits(recorded).find(split => split.symbol.toUpperCase() === symbol.toUpperCase() && updatedMs < Date.parse(split.created_at)) ?? null
}

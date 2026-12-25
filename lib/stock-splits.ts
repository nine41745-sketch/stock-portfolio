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
  created_at: string
}

export interface SplitLedgerRow {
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
}

export type SplitPauseKind = 'UNCONFIRMED' | 'OLD_RESULT'

export const MAX_SPLIT_PART = 10_000
// วันที่ที่เจ้าของกรอกอาจต่างจากของ Yahoo ได้ไม่กี่วัน
export const SPLIT_DATE_TOLERANCE_DAYS = 7
const LEDGER_MATCH_TOLERANCE = 0.000001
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

export function appliedSplits<T extends { mode: SplitMode }>(splits: readonly T[]): T[] {
  return splits.filter(split => split.mode !== 'DISMISSED')
}

const daysApart = (a: string, b: string): number => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000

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

  const missing = own(input.providerSplits).filter(split => {
    if (!isShareSplit(split) || !(splitEffectiveMs(split) <= input.nowMs)) return false
    if (recorded.some(row => daysApart(row.effective_date, split.effective_date) <= SPLIT_DATE_TOLERANCE_DAYS)) return false
    if (!ledger.length) return Boolean(input.holding.created_at) && Date.parse(input.holding.created_at!) < splitEffectiveMs(split)
    const heldBefore = replayLedgerShares(ledger.filter(row => row.trade_date < split.effective_date), []).get(symbol) ?? 0
    return heldBefore > LEDGER_MATCH_TOLERANCE
  })
  if (!missing.length) return []

  const before = replayLedgerShares(ledger, applied).get(symbol) ?? 0
  const after = replayLedgerShares(ledger, [...applied, ...missing]).get(symbol) ?? 0
  const matches = (value: number) => Math.abs(input.holding.shares - value) <= LEDGER_MATCH_TOLERANCE
  const alreadyAdjusted = ledger.length > 0 && matches(after) && !matches(before)
  return missing
    .map(split => ({
      symbol,
      effective_date: split.effective_date,
      numerator: split.numerator,
      denominator: split.denominator,
      blocking: !alreadyAdjusted,
    }))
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
}

/**
 * ผลวิเคราะห์ที่แสดงได้: ตัดของหุ้นที่พักไว้ออกก่อนแสดง (หน้าพอร์ตและคำแนะนำวันนี้ใช้ตัวเดียวกัน)
 * ผลที่ไม่มีเวลาวิเคราะห์ถือว่าเก่า
 */
export function withoutPausedAnalyses<A extends { analysedAt?: string | null }>(
  analyses: Record<string, A>,
  analysisDates: Record<string, string>,
  heldSymbols: readonly string[],
  state: ClientSplitState,
): { analyses: Record<string, A>; analysisDates: Record<string, string>; splitPauses: Record<string, SplitPauseKind> } {
  const splitPauses: Record<string, SplitPauseKind> = {}
  for (const symbol of new Set([...heldSymbols, ...Object.keys(analyses)])) {
    const analysis = analyses[symbol]
    const analysedAt = analysis ? Date.parse(analysis.analysedAt ?? '') : Number.POSITIVE_INFINITY
    const pause = splitPause(symbol, Number.isNaN(analysedAt) ? 0 : analysedAt, state.recorded, state.pending)
    if (pause) splitPauses[symbol.toUpperCase()] = pause
  }
  const visible = <T,>(rows: Record<string, T>) => Object.fromEntries(Object.entries(rows).filter(([symbol]) => !splitPauses[symbol.toUpperCase()]))
  return { analyses: visible(analyses), analysisDates: visible(analysisDates), splitPauses }
}

/** หุ้นที่รอยืนยันยังนับน้ำหนักในพอร์ตให้ถูก: แปลงจำนวนและต้นทุนในหน่วยความจำเท่านั้น ไม่บันทึก */
export function withPendingSplits<T extends { symbol: string; shares: number | string; cost_basis?: number | string | null }>(
  rows: readonly T[],
  pending: readonly PendingSplit[],
): T[] {
  return rows.map(row => {
    const ratio = pending
      .filter(split => split.blocking && split.symbol === String(row.symbol).toUpperCase())
      .reduce((value, split) => value * split.numerator / split.denominator, 1)
    if (ratio === 1) return row
    const cost = row.cost_basis == null ? row.cost_basis : Number(row.cost_basis) / ratio
    return { ...row, shares: Number(row.shares) * ratio, cost_basis: cost }
  })
}

/** ราคาและจำนวนของไม้ล่าสุดในหน่วยหุ้นปัจจุบัน (ด่านกันซื้อซ้ำเทียบกับราคาวันนี้) */
export function adjustPastTrade<T extends { shares: number | null; price: number | null; trade_date: string }>(
  trade: T,
  symbol: string,
  splits: readonly RecordedSplit[],
): T {
  const ratio = appliedSplits(splits)
    .filter(split => split.symbol.toUpperCase() === symbol.toUpperCase() && split.effective_date > trade.trade_date)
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

/** รายการซื้อขายที่ปรับพอร์ตอัตโนมัติ ลงวันที่ก่อนแตกพาร์ที่บันทึกแล้วไม่ได้ (จำนวนหุ้นคนละหน่วยกับพอร์ต) */
export function splitAfterTrade(symbol: string | null, tradeDate: string, splits: readonly RecordedSplit[]): RecordedSplit | null {
  return appliedSplits(splits).find(split => split.symbol.toUpperCase() === symbol?.toUpperCase() && split.effective_date > tradeDate) ?? null
}

// ก่อนตลาดเปิดของวันแตกพาร์ Yahoo ยังไม่รายงาน แต่ราคาเปลี่ยนแล้ว: ราคาที่ต่างจากรอบก่อนเกินเท่านี้ใช้วิเคราะห์ต่อไม่ได้
export function isSplitSizedJump(price: number | null | undefined, previousClose: number | null | undefined): boolean {
  if (!(typeof price === 'number' && price > 0) || !(typeof previousClose === 'number' && previousClose > 0)) return false
  const ratio = price / previousClose
  return ratio <= 0.55 || ratio >= 1.8
}

export class SplitValidationError extends Error {}

export interface SplitInput extends SplitEvent {
  mode: SplitMode
  expected_shares: number | null
  dry_run: boolean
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
  return { symbol, effective_date: date, numerator, denominator, mode, expected_shares: expected, dry_run: body.dry_run === true }
}

/** ราคาที่ผู้ใช้ตั้งไว้ (แผนเทรด/กฎเตือน) ก่อนบันทึกการแตกพาร์ = อาจเป็นราคาก่อนแตกพาร์ เตือนให้ตรวจ ไม่แก้ให้ */
export function priceSetBeforeSplit(symbol: string | null, updatedAt: string, recorded: readonly RecordedSplit[]): RecordedSplit | null {
  const updatedMs = Date.parse(updatedAt)
  if (!symbol || !Number.isFinite(updatedMs)) return null
  return appliedSplits(recorded).find(split => split.symbol.toUpperCase() === symbol.toUpperCase() && updatedMs < Date.parse(split.created_at)) ?? null
}

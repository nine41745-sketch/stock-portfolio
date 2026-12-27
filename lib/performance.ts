export type PerformanceTransactionType = 'BUY' | 'SELL' | 'OPENING_POSITION' | 'DIVIDEND' | 'DEPOSIT' | 'WITHDRAW'

export interface PerformanceTransaction {
  id: string
  transaction_type: PerformanceTransactionType
  symbol: string | null
  shares: number | null
  price: number | null
  fee: number | null
  amount: number | null
  trade_date: string
  created_at?: string | null
  // v1.46.0: ลงวันที่เดียวกับวันแตกพาร์ แต่ซื้อขายก่อนแตกพาร์ (ตั้งโดย markTradesBeforeSplit ใน lib/stock-splits.ts)
  before_split?: boolean
}

export interface PerformanceHolding {
  symbol: string
  shares: number
  cost_basis: number | null
  current_price: number | null
}

export interface ClosedTrade {
  symbol: string
  trade_date: string
  shares: number
  proceeds: number
  cost: number
  pnl: number
  pnl_pct: number | null
}

export interface SymbolPerformance {
  symbol: string
  holding_shares: number
  ledger_shares: number
  difference: number
  is_match: boolean
  current_price: number | null
  market_value: number | null
  open_cost: number | null
  realized_pnl: number
  unrealized_pnl: number | null
  dividends: number
  total_pnl: number | null
  closed_trades: number
  wins: number
  losses: number
}

export interface PerformanceSummary {
  realized_pnl: number
  unrealized_pnl: number | null
  dividends: number
  total_pnl: number | null
  market_value: number | null
  open_cost: number | null
  deposits: number
  withdrawals: number
  net_cash_flow: number
  gross_buys: number
  net_sells: number
  opening_cost: number
  closed_trades: number
  wins: number
  losses: number
  win_rate_pct: number | null
  best_trade: ClosedTrade | null
  worst_trade: ClosedTrade | null
  ledger_complete: boolean
  pricing_complete: boolean
  warnings: string[]
}

export interface PerformanceResult {
  summary: PerformanceSummary
  by_symbol: SymbolPerformance[]
  closed_trades: ClosedTrade[]
}

export interface HistoricalPricePoint {
  date: string
  close: number
}

export interface PerformanceCurvePoint {
  date: string
  pnl: number
  realized_pnl: number
  unrealized_pnl: number
  dividends: number
  gross_invested: number
  // v1.41.70: มูลค่าหุ้นที่ถืออยู่ ณ วันนั้น (จำนวน × ราคาปิด) ใช้คำนวณมูลค่าพอร์ตสูงสุด
  market_value: number
  return_on_gross_invested_pct: number | null
}

// v1.46.0: การแตกพาร์/รวมพาร์ที่เจ้าของยืนยัน (numerator:denominator เช่น 10:1 = 1 หุ้นเดิมเป็น 10 หุ้น)
// รายการซื้อขายเดิมไม่ถูกแก้ — จำนวนหุ้นถูกแปลงตอนคำนวณ และเงินลงทุนรวมไม่เปลี่ยน
export interface SplitEvent {
  symbol: string
  effective_date: string
  numerator: number
  denominator: number
}

const SHARE_UNITS = 100_000_000

// ต้องให้ผลตรงกับ stock_split_internal.scale_shares ใน supabase/migration_stock_splits_v1.46.0.sql (ปัดครึ่งขึ้นที่ 8 ตำแหน่ง)
export function scaleShares(shares: number, numerator: number, denominator: number): number {
  const units = BigInt(Math.round(Math.abs(shares) * SHARE_UNITS))
  const n = BigInt(numerator)
  const d = BigInt(denominator)
  const scaled = Number((BigInt(2) * units * n + d) / (BigInt(2) * d)) / SHARE_UNITS
  return shares < 0 ? -scaled : scaled
}

// อัตรารวมของการแตกพาร์ที่มีผลหลังวันที่ระบุ (ใช้กับราคาตามปฏิทินสหรัฐ ราคาของวันที่มีผลเป็นราคาหลังแตกพาร์แล้ว)
export function splitRatioAfter(splits: readonly SplitEvent[], date: string): number {
  return splits.reduce((ratio, split) => split.effective_date > date ? ratio * split.numerator / split.denominator : ratio, 1)
}

// จำนวนหุ้นคงเหลือต่อหุ้นจากรายการทั้งหมด โดยแปลงตามการแตกพาร์ตามลำดับวันที่
export function replayLedgerShares(
  transactions: ReadonlyArray<Pick<PerformanceTransaction, 'transaction_type' | 'symbol' | 'shares' | 'trade_date' | 'before_split'>>,
  splits: readonly SplitEvent[],
): Map<string, number> {
  const totals = new Map<string, number>()
  const events = [
    ...transactions.map(tx => ({ date: tx.trade_date, order: tx.before_split ? 0 : 2, tx, split: null as SplitEvent | null })),
    ...splits.map(split => ({ date: split.effective_date, order: 1, tx: null, split })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)
  for (const { tx, split } of events) {
    if (split) {
      const symbol = split.symbol.toUpperCase()
      const total = totals.get(symbol)
      if (total !== undefined) totals.set(symbol, scaleShares(total, split.numerator, split.denominator))
      continue
    }
    if (!tx?.symbol || tx.shares === null) continue
    const sign = tx.transaction_type === 'BUY' || tx.transaction_type === 'OPENING_POSITION' ? 1 : tx.transaction_type === 'SELL' ? -1 : 0
    if (!sign) continue
    const symbol = tx.symbol.toUpperCase()
    totals.set(symbol, round((totals.get(symbol) ?? 0) + sign * tx.shares, SHARE_DECIMALS))
  }
  return totals
}

export interface PeakPnl {
  date: string
  pnl: number
  return_on_gross_invested_pct: number | null
}

// v1.41.61: กำไรสูงสุดตั้งแต่เริ่มพอร์ต = วันที่ P/L สะสม (รับรู้ + ยังไม่รับรู้ + ปันผล) สูงสุดบนกราฟรายวัน
// ต้องเรียกกับกราฟเต็มก่อน downsample ไม่อย่างนั้นจุดสูงสุดอาจหลุด; ถ้าไม่เคยมีกำไร (> 0) คืน null
// ถ้า P/L เท่ากัน ใช้วันแรกที่ทำได้
export function findPeakPnl(points: PerformanceCurvePoint[]): PeakPnl | null {
  let peak: PerformanceCurvePoint | null = null
  for (const point of points) {
    if (!Number.isFinite(point.pnl) || point.pnl <= 0) continue
    if (!peak || point.pnl > peak.pnl) peak = point
  }
  if (!peak) return null
  const pct = peak.return_on_gross_invested_pct
  return {
    date: peak.date,
    pnl: peak.pnl,
    return_on_gross_invested_pct: typeof pct === 'number' && Number.isFinite(pct) ? pct : null,
  }
}

// v1.41.70: มูลค่าพอร์ตสูงสุด = วันที่ (มูลค่าหุ้น + เงินสด Dime) สูงสุดบนกราฟรายวัน
// เงินสด Dime ย้อนหลังคำนวณถอยจากยอดปัจจุบัน: cash(D) = ยอดปัจจุบัน − ผลของเหตุการณ์เงินสดที่เกิดหลังวัน D
// (ไม่ต้องรู้ยอดตั้งต้น และไม่พึ่งวันที่ของรายการ OPENING ซึ่งไม่ขยับเงินสด); เหตุการณ์วันเดียวกับ D นับรวมใน D
export interface CashEvent {
  date: string
  amount: number
}

export interface CapitalCashMovement {
  movement_type: 'OPENING' | 'DEPOSIT' | 'WITHDRAW'
  amount: number
  occurred_at: string
}

export interface PeakPortfolioValue {
  date: string
  value: number
  stock_value: number
  cash: number
}

function finiteOrZero(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000

// วันที่ตามเวลาไทย ให้ตรงกับ trade_date; ใช้วันที่ UTC จะทำให้รายการช่วง 00:00–06:59 น. ไปอยู่วันก่อนหน้า
function bangkokDate(timestamp: string): string {
  const time = Date.parse(timestamp)
  return Number.isFinite(time) ? new Date(time + BANGKOK_OFFSET_MS).toISOString().slice(0, 10) : timestamp.slice(0, 10)
}

export function buildCashEvents(
  transactions: PerformanceTransaction[],
  movements: CapitalCashMovement[],
): CashEvent[] {
  const events: CashEvent[] = []
  for (const item of transactions) {
    if (item.transaction_type === 'BUY' && item.shares !== null && item.price !== null) {
      events.push({ date: item.trade_date, amount: -(item.shares * item.price + finiteOrZero(item.fee)) })
    } else if (item.transaction_type === 'SELL' && item.shares !== null && item.price !== null) {
      events.push({ date: item.trade_date, amount: item.shares * item.price - finiteOrZero(item.fee) })
    } else if (item.transaction_type === 'DIVIDEND') {
      events.push({ date: item.trade_date, amount: finiteOrZero(item.amount) })
    }
  }
  // OPENING ไม่ขยับเงินสด Dime (ดู migration v1.41.62); DEPOSIT/WITHDRAW ของ Ledger ธุรกรรมเดิมไม่ใช่เงินสด Dime จึงไม่นับ
  for (const movement of movements) {
    if (movement.movement_type === 'DEPOSIT') events.push({ date: bangkokDate(movement.occurred_at), amount: movement.amount })
    else if (movement.movement_type === 'WITHDRAW') events.push({ date: bangkokDate(movement.occurred_at), amount: -movement.amount })
  }
  return events.filter(event => Number.isFinite(event.amount)).sort((a, b) => a.date.localeCompare(b.date))
}

// points ต้องเป็นกราฟเต็มก่อน downsample; คืน null เมื่อไม่มีจุด; ถ้ามูลค่าเท่ากันใช้วันแรก
export function findPeakPortfolioValue(
  points: PerformanceCurvePoint[],
  events: CashEvent[],
  currentCash: number,
): PeakPortfolioValue | null {
  if (!Number.isFinite(currentCash)) return null
  const total = events.reduce((sum, event) => sum + event.amount, 0)
  const ordered = [...points].sort((a, b) => a.date.localeCompare(b.date))
  let eventIndex = 0
  let cumulative = 0
  let peak: PeakPortfolioValue | null = null
  for (const point of ordered) {
    while (eventIndex < events.length && events[eventIndex].date <= point.date) {
      cumulative += events[eventIndex].amount
      eventIndex += 1
    }
    if (!Number.isFinite(point.market_value)) continue
    const cash = currentCash - total + cumulative
    const value = point.market_value + cash
    if (!Number.isFinite(value)) continue
    if (!peak || value > peak.value) {
      peak = { date: point.date, value: money(value), stock_value: money(point.market_value), cash: money(cash) }
    }
  }
  return peak
}

interface Lot {
  shares: number
  unit_cost: number
}

interface LedgerState {
  lots: Map<string, Lot[]>
  realizedBySymbol: Map<string, number>
  dividendsBySymbol: Map<string, number>
  closedTrades: ClosedTrade[]
  realizedPnl: number
  dividends: number
  deposits: number
  withdrawals: number
  grossBuys: number
  netSells: number
  openingCost: number
  grossInvested: number
  warnings: string[]
}

// Floating-point tolerance must be smaller than one valid share unit (NUMERIC(18,8) since v1.41.63, 1e-8);
// otherwise a micro-share lot or SELL is silently skipped.
const EPS = 0.000000001
const SHARE_DECIMALS = 8

function round(value: number, decimals = 6): number {
  const factor = 10 ** decimals
  return Math.round((value + Number.EPSILON) * factor) / factor
}

function money(value: number): number {
  return round(value, 2)
}

function sortedTransactions(transactions: PerformanceTransaction[]): PerformanceTransaction[] {
  return [...transactions].sort((a, b) => {
    const dateDiff = a.trade_date.localeCompare(b.trade_date)
    if (dateDiff !== 0) return dateDiff
    const createdDiff = String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''))
    if (createdDiff !== 0) return createdDiff
    return a.id.localeCompare(b.id)
  })
}

function createState(): LedgerState {
  return {
    lots: new Map(),
    realizedBySymbol: new Map(),
    dividendsBySymbol: new Map(),
    closedTrades: [],
    realizedPnl: 0,
    dividends: 0,
    deposits: 0,
    withdrawals: 0,
    grossBuys: 0,
    netSells: 0,
    openingCost: 0,
    grossInvested: 0,
    warnings: [],
  }
}

function addLot(state: LedgerState, symbol: string, shares: number, totalCost: number) {
  const lots = state.lots.get(symbol) ?? []
  lots.push({ shares, unit_cost: totalCost / shares })
  state.lots.set(symbol, lots)
}

function consumeLots(state: LedgerState, symbol: string, requestedShares: number): { cost: number; complete: boolean } {
  const lots = state.lots.get(symbol) ?? []
  const availableShares = round(lots.reduce((sum, lot) => sum + lot.shares, 0), SHARE_DECIMALS)

  // Reject an over-sell before mutating FIFO lots. This keeps the rejected
  // transaction atomic: later valid SELL rows still see the original lots.
  if (requestedShares - availableShares > EPS) {
    return { cost: 0, complete: false }
  }

  let remaining = requestedShares
  let cost = 0

  while (remaining > EPS && lots.length > 0) {
    const lot = lots[0]
    const used = Math.min(remaining, lot.shares)
    cost += used * lot.unit_cost
    lot.shares = round(lot.shares - used, SHARE_DECIMALS)
    remaining = round(remaining - used, SHARE_DECIMALS)
    if (lot.shares <= EPS) lots.shift()
  }

  state.lots.set(symbol, lots)
  return { cost, complete: remaining <= EPS }
}

// v1.46.0: แปลงทุก lot ที่เหลืออยู่ในวันที่แตกพาร์ ต้นทุนรวมเท่าเดิม และผลรวมหุ้นเท่ากับการแปลงยอดรวม (lot สุดท้ายรับเศษ)
// รายการขายก่อนหน้านั้นจับคู่ไปแล้วด้วยจำนวนเดิม จึงไม่ถูกแตะ
function applySplit(state: LedgerState, split: SplitEvent) {
  const symbol = split.symbol.toUpperCase()
  const lots = state.lots.get(symbol)
  if (!lots?.length) return
  let remaining = scaleShares(round(lots.reduce((sum, lot) => sum + lot.shares, 0), SHARE_DECIMALS), split.numerator, split.denominator)
  let carriedCost = 0
  const next: Lot[] = []
  lots.forEach((lot, index) => {
    const cost = lot.shares * lot.unit_cost + carriedCost
    const shares = index === lots.length - 1
      ? remaining
      : Math.min(scaleShares(lot.shares, split.numerator, split.denominator), remaining)
    if (shares <= EPS) {
      carriedCost = cost
      return
    }
    carriedCost = 0
    remaining = round(remaining - shares, SHARE_DECIMALS)
    next.push({ shares, unit_cost: cost / shares })
  })
  const last = next.at(-1)
  if (carriedCost > 0 && last) last.unit_cost += carriedCost / last.shares
  state.lots.set(symbol, next)
}

type LedgerEvent = { date: string; order: number } & ({ tx: PerformanceTransaction } | { split: SplitEvent })

// วันเดียวกันเรียงเป็น: รายการก่อนแตกพาร์ → การแตกพาร์ → รายการอื่น (ลำดับเดียวกับ replayLedgerShares)
function ledgerEvents(transactions: PerformanceTransaction[], splits: readonly SplitEvent[]): LedgerEvent[] {
  const events: LedgerEvent[] = [
    ...sortedTransactions(transactions).map(tx => ({ date: tx.trade_date, order: tx.before_split ? 0 : 2, tx })),
    ...splits.map(split => ({ date: split.effective_date, order: 1, split })),
  ]
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)
}

function applyEvent(state: LedgerState, event: LedgerEvent) {
  if ('split' in event) applySplit(state, event.split)
  else applyTransaction(state, event.tx)
}

function applyTransaction(state: LedgerState, item: PerformanceTransaction) {
  const type = item.transaction_type

  if (type === 'DEPOSIT') {
    state.deposits += item.amount ?? 0
    return
  }
  if (type === 'WITHDRAW') {
    state.withdrawals += item.amount ?? 0
    return
  }
  if (type === 'DIVIDEND') {
    const amount = item.amount ?? 0
    state.dividends += amount
    if (item.symbol) state.dividendsBySymbol.set(item.symbol, (state.dividendsBySymbol.get(item.symbol) ?? 0) + amount)
    return
  }

  if (!item.symbol || item.shares === null || item.price === null) return
  const symbol = item.symbol.toUpperCase()
  const shares = item.shares
  const gross = shares * item.price
  const fee = item.fee ?? 0

  if (type === 'BUY' || type === 'OPENING_POSITION') {
    const totalCost = type === 'BUY' ? gross + fee : gross
    addLot(state, symbol, shares, totalCost)
    state.grossInvested += totalCost
    if (type === 'BUY') state.grossBuys += totalCost
    else state.openingCost += totalCost
    return
  }

  if (type === 'SELL') {
    const proceeds = gross - fee
    const consumed = consumeLots(state, symbol, shares)
    if (!consumed.complete) {
      state.warnings.push(`${symbol}: มีรายการขายมากกว่าจำนวนหุ้นใน Ledger จึงไม่รวมรายการขายวันที่ ${item.trade_date} ใน Realized P/L`)
      return
    }

    // Only a valid SELL is allowed to affect aggregate proceeds.
    state.netSells += proceeds
    const pnl = proceeds - consumed.cost
    const trade: ClosedTrade = {
      symbol,
      trade_date: item.trade_date,
      shares: round(shares, SHARE_DECIMALS),
      proceeds: money(proceeds),
      cost: money(consumed.cost),
      pnl: money(pnl),
      pnl_pct: consumed.cost > 0 ? round((pnl / consumed.cost) * 100, 2) : null,
    }
    state.closedTrades.push(trade)
    state.realizedPnl += pnl
    state.realizedBySymbol.set(symbol, (state.realizedBySymbol.get(symbol) ?? 0) + pnl)
  }
}

function ledgerShares(state: LedgerState, symbol: string): number {
  return round((state.lots.get(symbol) ?? []).reduce((sum, lot) => sum + lot.shares, 0), SHARE_DECIMALS)
}

function ledgerOpenCost(state: LedgerState, symbol: string): number {
  return (state.lots.get(symbol) ?? []).reduce((sum, lot) => sum + lot.shares * lot.unit_cost, 0)
}

export function calculatePerformance(
  transactions: PerformanceTransaction[],
  holdings: PerformanceHolding[],
  splits: readonly SplitEvent[] = [],
): PerformanceResult {
  const state = createState()
  for (const event of ledgerEvents(transactions, splits)) applyEvent(state, event)

  const holdingMap = new Map(holdings.map(row => [row.symbol.toUpperCase(), row]))
  const symbols = [...new Set([
    ...holdingMap.keys(),
    ...state.lots.keys(),
    ...state.realizedBySymbol.keys(),
    ...state.dividendsBySymbol.keys(),
  ])].sort()

  let marketValue = 0
  let openCost = 0
  let unrealizedPnl = 0
  let pricingComplete = true
  let costComplete = true
  let ledgerComplete = state.warnings.length === 0
  const warnings = [...state.warnings]

  const bySymbol: SymbolPerformance[] = symbols.map(symbol => {
    const holding = holdingMap.get(symbol)
    const holdingShares = round(holding?.shares ?? 0, SHARE_DECIMALS)
    const ledgerQty = ledgerShares(state, symbol)
    const difference = round(ledgerQty - holdingShares, SHARE_DECIMALS)
    const isMatch = Math.abs(difference) < EPS
    if (!isMatch) {
      ledgerComplete = false
      warnings.push(`${symbol}: Ledger ${ledgerQty} หุ้น แต่ Holdings ${holdingShares} หุ้น`)
    }

    const currentPrice = holding?.current_price ?? null
    const value = currentPrice === null ? null : holdingShares * currentPrice
    if (holdingShares > EPS && currentPrice === null) pricingComplete = false

    let basis: number | null = null
    if (holdingShares <= EPS) {
      basis = 0
    } else if (holding?.cost_basis !== null && holding?.cost_basis !== undefined) {
      basis = holding.cost_basis * holdingShares
    } else if (isMatch) {
      basis = ledgerOpenCost(state, symbol)
    } else {
      costComplete = false
    }

    const unrealized = value !== null && basis !== null ? value - basis : null
    const realized = state.realizedBySymbol.get(symbol) ?? 0
    const dividends = state.dividendsBySymbol.get(symbol) ?? 0
    const total = unrealized === null ? null : realized + unrealized + dividends

    if (value !== null) marketValue += value
    if (basis !== null) openCost += basis
    if (unrealized !== null) unrealizedPnl += unrealized

    const trades = state.closedTrades.filter(trade => trade.symbol === symbol)
    return {
      symbol,
      holding_shares: holdingShares,
      ledger_shares: ledgerQty,
      difference,
      is_match: isMatch,
      current_price: currentPrice === null ? null : money(currentPrice),
      market_value: value === null ? null : money(value),
      open_cost: basis === null ? null : money(basis),
      realized_pnl: money(realized),
      unrealized_pnl: unrealized === null ? null : money(unrealized),
      dividends: money(dividends),
      total_pnl: total === null ? null : money(total),
      closed_trades: trades.length,
      wins: trades.filter(trade => trade.pnl > 0).length,
      losses: trades.filter(trade => trade.pnl < 0).length,
    }
  })

  if (!pricingComplete) warnings.push('ราคาปัจจุบันของบางหุ้นโหลดไม่สำเร็จ จึงยังสรุป Market Value / Unrealized P&L ไม่ครบ')
  if (!costComplete) warnings.push('บางหุ้นไม่มี Cost Basis และ Ledger ไม่ตรงกับ Holdings จึงยังคำนวณ Unrealized P/L ไม่ครบ')

  const closedTrades = [...state.closedTrades].sort((a, b) => b.trade_date.localeCompare(a.trade_date))
  const wins = closedTrades.filter(trade => trade.pnl > 0).length
  const losses = closedTrades.filter(trade => trade.pnl < 0).length
  const bestTrade = closedTrades.length ? closedTrades.reduce((best, trade) => trade.pnl > best.pnl ? trade : best) : null
  const worstTrade = closedTrades.length ? closedTrades.reduce((worst, trade) => trade.pnl < worst.pnl ? trade : worst) : null
  const unrealizedReady = pricingComplete && costComplete
  const totalPnl = unrealizedReady ? state.realizedPnl + unrealizedPnl + state.dividends : null

  return {
    summary: {
      realized_pnl: money(state.realizedPnl),
      unrealized_pnl: unrealizedReady ? money(unrealizedPnl) : null,
      dividends: money(state.dividends),
      total_pnl: totalPnl === null ? null : money(totalPnl),
      market_value: pricingComplete ? money(marketValue) : null,
      open_cost: costComplete ? money(openCost) : null,
      deposits: money(state.deposits),
      withdrawals: money(state.withdrawals),
      net_cash_flow: money(state.deposits - state.withdrawals),
      gross_buys: money(state.grossBuys),
      net_sells: money(state.netSells),
      opening_cost: money(state.openingCost),
      closed_trades: closedTrades.length,
      wins,
      losses,
      win_rate_pct: closedTrades.length ? round((wins / closedTrades.length) * 100, 2) : null,
      best_trade: bestTrade,
      worst_trade: worstTrade,
      ledger_complete: ledgerComplete,
      pricing_complete: pricingComplete,
      warnings: [...new Set(warnings)],
    },
    by_symbol: bySymbol,
    closed_trades: closedTrades,
  }
}

export function buildPerformanceCurve(
  transactions: PerformanceTransaction[],
  pricesBySymbol: Record<string, HistoricalPricePoint[]>,
  tradingDates: string[],
  splits: readonly SplitEvent[] = [],
  // การแตกพาร์ที่ผู้ให้บริการราคาใช้ปรับราคาย้อนหลัง (รวมการแยกบริษัทลูก) ใช้แปลงกลับเป็นราคาจริงของวันนั้น
  priceAdjustments: Record<string, SplitEvent[]> = {},
): PerformanceCurvePoint[] {
  const events = ledgerEvents(transactions, splits)
  const state = createState()
  const lookups = new Map<string, Map<string, number>>()
  const lastPrice = new Map<string, number>()

  for (const [symbol, points] of Object.entries(pricesBySymbol)) {
    lookups.set(symbol.toUpperCase(), new Map(points.map(point => [point.date, point.close])))
  }

  let eventIndex = 0
  const result: PerformanceCurvePoint[] = []

  for (const date of [...tradingDates].sort()) {
    while (eventIndex < events.length && events[eventIndex].date <= date) {
      applyEvent(state, events[eventIndex])
      eventIndex += 1
    }

    for (const [symbol, lookup] of lookups.entries()) {
      const price = lookup.get(date)
      if (typeof price === 'number' && Number.isFinite(price)) lastPrice.set(symbol, price)
    }

    let unrealized = 0
    let marketValue = 0
    let hasOpenPositionWithoutPrice = false
    for (const symbol of state.lots.keys()) {
      const shares = ledgerShares(state, symbol)
      if (shares <= EPS) continue
      const adjustedPrice = lastPrice.get(symbol)
      if (adjustedPrice === undefined) {
        hasOpenPositionWithoutPrice = true
        break
      }
      const price = adjustedPrice * splitRatioAfter(priceAdjustments[symbol] ?? [], date)
      marketValue += shares * price
      unrealized += shares * price - ledgerOpenCost(state, symbol)
    }

    if (hasOpenPositionWithoutPrice) continue
    const pnl = state.realizedPnl + state.dividends + unrealized
    result.push({
      date,
      pnl: money(pnl),
      realized_pnl: money(state.realizedPnl),
      unrealized_pnl: money(unrealized),
      dividends: money(state.dividends),
      gross_invested: money(state.grossInvested),
      market_value: money(marketValue),
      return_on_gross_invested_pct: state.grossInvested > 0 ? round((pnl / state.grossInvested) * 100, 2) : null,
    })
  }

  return result
}

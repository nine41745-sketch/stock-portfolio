// v1.45.0: a last look before a real trade is saved. It never blocks: a far-off price only asks for one more confirmation,
// and when the market price cannot be read the trade is saved as before.
export const PRICE_GAP_WARNING_PCT = 25
const TOTAL_MATCH_PCT = 10
const MARKET_PRICE_TIMEOUT_MS = 5000

export type TradeSide = 'BUY' | 'SELL'

export interface TradePriceCheck {
  status: 'OK' | 'FAR' | 'UNKNOWN'
  gapPct: number | null
  likely: 'TOTAL' | 'SWAPPED' | null
}

const positive = (value: number): boolean => Number.isFinite(value) && value > 0
const gap = (value: number, reference: number): number => ((value - reference) / reference) * 100
const usd = (value: number): string => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Money that leaves (BUY) or reaches (SELL) the Dime balance; null until shares and price are filled in. */
export function tradeCashAmount(side: TradeSide, shares: number, price: number, fee: number): number | null {
  if (!positive(shares) || !positive(price) || !Number.isFinite(fee) || fee < 0) return null
  return side === 'BUY' ? shares * price + fee : shares * price - fee
}

export function tradeCashText(side: TradeSide, shares: number, price: number, fee: number): string | null {
  const amount = tradeCashAmount(side, shares, price, fee)
  if (amount === null) return null
  return side === 'BUY' ? `หักเงินสด Dime ${usd(amount)}` : `เงินเข้า Dime ${amount < 0 ? '-' : ''}${usd(Math.abs(amount))}`
}

export function checkTradePrice(shares: number, price: number, marketPrice: number | null): TradePriceCheck {
  if (marketPrice === null || !positive(marketPrice) || !positive(price) || !positive(shares)) return { status: 'UNKNOWN', gapPct: null, likely: null }
  const gapPct = gap(price, marketPrice)
  if (Math.abs(gapPct) <= PRICE_GAP_WARNING_PCT) return { status: 'OK', gapPct, likely: null }
  const likely = Math.abs(gap(price, shares * marketPrice)) <= TOTAL_MATCH_PCT ? 'TOTAL'
    : Math.abs(gap(shares, marketPrice)) <= PRICE_GAP_WARNING_PCT ? 'SWAPPED' : null
  return { status: 'FAR', gapPct, likely }
}

/** The question shown before saving, or null when nothing looks wrong. */
export function tradePriceWarning(input: { side: TradeSide; symbol: string; shares: number; price: number; fee: number; marketPrice: number | null }): string | null {
  const check = checkTradePrice(input.shares, input.price, input.marketPrice)
  if (check.status !== 'FAR' || check.gapPct === null || input.marketPrice === null) return null
  const direction = check.gapPct > 0 ? 'สูงกว่า' : 'ต่ำกว่า'
  return [
    `ราคาที่กรอก ${usd(input.price)} ต่อหุ้น ${direction}ราคาตลาดล่าสุดของ ${input.symbol} (${usd(input.marketPrice)}) ${Math.round(Math.abs(check.gapPct)).toLocaleString('en-US')}%`,
    check.likely === 'TOTAL' ? 'อาจกรอกยอดเงินรวมแทนราคาต่อหุ้น' : check.likely === 'SWAPPED' ? 'อาจสลับช่องจำนวนหุ้นกับราคา' : null,
    `ถ้าบันทึก: ${tradeCashText(input.side, input.shares, input.price, input.fee) ?? '—'}`,
    'ถ้าเป็นรายการย้อนหลังหรือราคาถูกต้องแล้ว บันทึกต่อได้',
  ].filter(line => line !== null).join('\n')
}

/** Latest market price, or null when it cannot be read in time. */
export async function fetchMarketPrice(symbol: string): Promise<number | null> {
  const key = symbol.trim().toUpperCase()
  if (!key) return null
  try {
    const response = await fetch(`/api/prices?symbols=${encodeURIComponent(key)}`, { cache: 'no-store', signal: AbortSignal.timeout(MARKET_PRICE_TIMEOUT_MS) })
    if (!response.ok) return null
    const price = Number((await response.json() as { prices?: Record<string, unknown> }).prices?.[key])
    return positive(price) ? price : null
  } catch {
    return null
  }
}

import type { SupabaseClient } from '@supabase/supabase-js'
import type { HoldingWithPrice } from '@/types'

// v1.43.0: งบเติมเงินต่อเดือน (user_settings.monthly_topup_budget)
// เงินพร้อมช้อน = เงินใน Dime + งบเดือนนี้ที่ยังไม่ได้ใช้
// งบเดือนนี้ที่ยังไม่ได้ใช้ = max(0, งบ − ยอด DEPOSIT ที่บันทึกในเดือนนี้ตามเวลาไทย)
// งบ 0 (ค่าเริ่มต้น) = นับเฉพาะเงินใน Dime เหมือนก่อน v1.43.0 ทุกอย่าง
// ไม่ประมาณเงินที่ไม่มีบันทึก: อ่านงบไม่ได้ = งบ 0, อ่านยอดฝากไม่ได้ = ไม่ให้ใช้งบ (เหลือ 0)

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000

export interface TopupBudgetState {
  /** งบที่ตั้งไว้ต่อเดือน (USD) */
  budget: number
  /** ยอด DEPOSIT ที่บันทึกในเดือนนี้ (USD) หรือ null ถ้าอ่านไม่ได้ */
  depositsThisMonth: number | null
  /** งบเดือนนี้ที่ยังใช้ได้ (USD) */
  remaining: number
  /** เดือนตามเวลาไทย เช่น 2026-12 */
  month: string
}

function toNonNegative(value: unknown): number {
  const amount = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(amount) && amount > 0 ? amount : 0
}

/** ช่วงเดือนปฏิทินตามเวลาไทยที่ `now` อยู่ เป็น ISO UTC [start, end) */
export function bangkokMonthRange(now: Date = new Date()): { start: string; end: string; month: string } {
  const bkk = new Date(now.getTime() + BANGKOK_OFFSET_MS)
  const year = bkk.getUTCFullYear()
  const month = bkk.getUTCMonth()
  const start = new Date(Date.UTC(year, month, 1) - BANGKOK_OFFSET_MS)
  const end = new Date(Date.UTC(year, month + 1, 1) - BANGKOK_OFFSET_MS)
  return { start: start.toISOString(), end: end.toISOString(), month: `${year}-${String(month + 1).padStart(2, '0')}` }
}

/** งบเดือนนี้ที่ยังใช้ได้; ยอดฝากอ่านไม่ได้ (null) = 0 เพื่อไม่นับเงินที่ไม่รู้ว่ามีจริง */
export function remainingTopupBudget(budget: number, depositsThisMonth: number | null): number {
  const cap = toNonNegative(budget)
  if (cap === 0 || depositsThisMonth === null) return 0
  return Math.round(Math.max(0, cap - toNonNegative(depositsThisMonth)) * 100) / 100
}

export const NO_TOPUP_BUDGET: TopupBudgetState = { budget: 0, depositsThisMonth: 0, remaining: 0, month: '' }

/**
 * อ่านงบและยอดฝากของเดือนนี้ด้วย client ที่ส่งเข้ามา (service client ใน cron, client ของผู้ใช้ในปุ่มวิเคราะห์)
 * ไม่ throw: อ่านคอลัมน์งบไม่ได้ (เช่น migration v1.43.0 ยังไม่รัน) = งบ 0 และพฤติกรรมเหมือนเดิม
 */
export async function loadTopupBudget(
  supabase: SupabaseClient,
  scope: { userId: string; portfolioId: string | null },
  now: Date = new Date(),
): Promise<TopupBudgetState> {
  const range = bangkokMonthRange(now)
  let settingsQuery = supabase.from('user_settings').select('monthly_topup_budget').eq('user_id', scope.userId)
  if (scope.portfolioId) settingsQuery = settingsQuery.eq('portfolio_id', scope.portfolioId)
  const settings = await settingsQuery.maybeSingle()
  if (settings.error) {
    console.warn('[topup-budget] budget unavailable, using 0:', settings.error.message)
    return { ...NO_TOPUP_BUDGET, month: range.month }
  }
  const budget = toNonNegative((settings.data as { monthly_topup_budget?: unknown } | null)?.monthly_topup_budget)
  if (budget === 0) return { budget: 0, depositsThisMonth: 0, remaining: 0, month: range.month }

  // ยอดฝากผูกกับพอร์ต; โหมด legacy (ไม่มีพอร์ต) ไม่มีประวัติเติมทุน จึงไม่ใช้งบ
  if (!scope.portfolioId) return { budget, depositsThisMonth: null, remaining: 0, month: range.month }
  const deposits = await supabase
    .from('portfolio_capital_movements')
    .select('amount')
    .eq('user_id', scope.userId)
    .eq('portfolio_id', scope.portfolioId)
    .eq('movement_type', 'DEPOSIT')
    .gte('occurred_at', range.start)
    .lt('occurred_at', range.end)
  if (deposits.error) {
    console.warn('[topup-budget] deposits unavailable, budget not used:', deposits.error.message)
    return { budget, depositsThisMonth: null, remaining: 0, month: range.month }
  }
  const depositsThisMonth = Math.round(
    (deposits.data ?? []).reduce((sum, row) => sum + toNonNegative((row as { amount?: unknown }).amount), 0) * 100,
  ) / 100
  return { budget, depositsThisMonth, remaining: remainingTopupBudget(budget, depositsThisMonth), month: range.month }
}

// v1.43.0: ลำดับจัดสรรเงินให้หุ้นที่ AI เสนอ BUY — สัดส่วนในพอร์ตน้อยก่อน แล้วตามชื่อหุ้น
// ผลจึงซ้ำได้ทุกรอบและไม่ขึ้นกับลำดับที่ฐานข้อมูลคืนมา (หุ้นที่ไม่รู้มูลค่าไปท้ายสุด)
export function buyAllocationOrder<T extends { holding: Pick<HoldingWithPrice, 'symbol' | 'market_value'> }>(
  inputs: T[],
  isBuy: (symbol: string) => boolean,
  totalPortfolioValue: number | null,
): T[] {
  const weight = (input: T): number => {
    const value = input.holding.market_value
    if (totalPortfolioValue === null || totalPortfolioValue <= 0 || value == null || !Number.isFinite(value)) {
      return Number.POSITIVE_INFINITY
    }
    return value / totalPortfolioValue
  }
  const buys = inputs.filter(input => isBuy(input.holding.symbol))
  const others = inputs.filter(input => !isBuy(input.holding.symbol))
  const sortedBuys = buys.slice().sort((a, b) => {
    const diff = weight(a) - weight(b)
    if (diff !== 0 && Number.isFinite(diff)) return diff
    if (weight(a) !== weight(b)) return weight(a) === Number.POSITIVE_INFINITY ? 1 : -1
    return a.holding.symbol < b.holding.symbol ? -1 : a.holding.symbol > b.holding.symbol ? 1 : 0
  })
  return [...others, ...sortedBuys]
}

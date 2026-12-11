import {
  analyzePortfolioBatch as analyzePortfolioBatchBase,
  PortfolioBatchHoldingInput,
} from './portfolio-batch'
import { applyPositionSizing } from './position-sizing'
import { evaluateBuyRuleChecklist } from './buy-rule-checklist'

export * from './portfolio-batch'

// v1.43.0: ลำดับจัดสรรเงินให้หุ้นที่ AI เสนอ BUY — สัดส่วนในพอร์ตน้อยก่อน แล้วตามชื่อหุ้น
// ผลจึงซ้ำได้ทุกรอบและไม่ขึ้นกับลำดับที่ฐานข้อมูลคืนมา (หุ้นที่ไม่รู้มูลค่าไปท้ายสุด)
export function buyAllocationOrder(
  inputs: PortfolioBatchHoldingInput[],
  isBuy: (symbol: string) => boolean,
  totalPortfolioValue: number | null,
): PortfolioBatchHoldingInput[] {
  const weight = (input: PortfolioBatchHoldingInput): number => {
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

// Daily Batch wrapper: ใช้ action/SELL_ALL safeguard/parser เดิมทั้งหมด แล้วเติม sizing หลัง parse สำเร็จ
// BUY หลายตัวแชร์เงินใน Dime ก้อนเดียวกันและงบเติมเดือนนี้ก้อนเดียวกัน (หักสะสม ไม่นับซ้ำ)
// AI prompt ยังเห็นเฉพาะเงินใน Dime (cashBalance) เหมือนเดิม; งบเติมใช้ตอนจัดไม้ซื้อเท่านั้น
export async function analyzePortfolioBatch(
  inputs: PortfolioBatchHoldingInput[],
  cashBalance: number,
  totalPortfolioValue: number | null,
  topupBudget = 0,
) {
  const outcome = await analyzePortfolioBatchBase(inputs, cashBalance, totalPortfolioValue)
  if (outcome.error || Object.keys(outcome.results).length === 0) return outcome

  let remainingCash = Math.max(0, cashBalance)
  let remainingTopup = Number.isFinite(topupBudget) ? Math.max(0, topupBudget) : 0
  const investablePortfolioValue = totalPortfolioValue === null
    ? null
    : Math.max(0, totalPortfolioValue) + Math.max(0, cashBalance)
  const sizedResults = { ...outcome.results }
  const ordered = buyAllocationOrder(
    inputs,
    symbol => sizedResults[symbol]?.recommendation?.action === 'BUY' && !sizedResults[symbol]?.error,
    totalPortfolioValue,
  )

  for (const input of ordered) {
    const symbol = input.holding.symbol
    const analysis = sizedResults[symbol]
    if (!analysis) continue

    const sized = applyPositionSizing(
      analysis,
      input.holding,
      input.technical,
      cashBalance,
      totalPortfolioValue,
      input.earnings,
      remainingCash,
      investablePortfolioValue,
      remainingTopup,
    )
    // v1.41.59: เช็กลิสต์เงื่อนไข BUY ที่ระบบคำนวณเอง (แสดงผลอย่างเดียว ไม่เปลี่ยน action) ใช้งบซื้อทั้งก้อน ไม่ใช่ remainingCash
    sizedResults[symbol] = {
      ...sized.result,
      buyRuleCheck: evaluateBuyRuleChecklist(input.holding, input.technical, input.earnings, cashBalance),
    }
    remainingCash = Math.max(0, remainingCash - (sized.buyCashUsed - sized.topUpUsed))
    remainingTopup = Math.max(0, remainingTopup - sized.topUpUsed)
  }

  return { ...outcome, results: sizedResults }
}

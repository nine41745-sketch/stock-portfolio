import {
  analyzePortfolioBatch as analyzePortfolioBatchBase,
  PortfolioBatchHoldingInput,
} from './portfolio-batch'
import { applyPositionSizing } from './position-sizing'
import { applyEarningsBuyGuard } from './earnings-guard'
import { evaluateBuyRuleChecklist } from './buy-rule-checklist'
import { evaluateFundamentalFlags } from './fundamental-flags'
import { buyAllocationOrder } from './topup-budget'

export * from './portfolio-batch'

// Daily Batch wrapper: ใช้ action/SELL_ALL safeguard/parser เดิมทั้งหมด แล้วเติม sizing หลัง parse สำเร็จ
// BUY หลายตัวแชร์เงินใน Dime ก้อนเดียวกันและงบเติมเดือนนี้ก้อนเดียวกัน (หักสะสม ไม่นับซ้ำ)
// AI prompt ยังเห็นเฉพาะเงินใน Dime (cashBalance) เหมือนเดิม; งบเติมใช้ตอนจัดไม้ซื้อเท่านั้น
export async function analyzePortfolioBatch(
  inputs: PortfolioBatchHoldingInput[],
  cashBalance: number,
  totalPortfolioValue: number | null,
  topupBudget = 0,
  // v1.45.3: มูลค่าของหุ้นที่รู้ราคา ใช้ตรวจเพดานเมื่อ totalPortfolioValue เป็น null (AI ยังเห็น N/A เหมือนเดิม)
  knownPortfolioValue: number | null = null,
) {
  const outcome = await analyzePortfolioBatchBase(inputs, cashBalance, totalPortfolioValue)
  if (outcome.error || Object.keys(outcome.results).length === 0) return outcome

  let remainingCash = Math.max(0, cashBalance)
  let remainingTopup = Number.isFinite(topupBudget) ? Math.max(0, topupBudget) : 0
  const portfolioValue = totalPortfolioValue ?? knownPortfolioValue
  const investablePortfolioValue = portfolioValue === null
    ? null
    : Math.max(0, portfolioValue) + Math.max(0, cashBalance)
  const sizedResults = { ...outcome.results }
  // v1.45.2: ก่อนแบ่งเงิน — BUY ที่ติดช่วงงดซื้อก่อนงบต้องไม่กินเงินของตัวอื่น
  for (const input of inputs) {
    const analysis = sizedResults[input.holding.symbol]
    if (analysis) sizedResults[input.holding.symbol] = applyEarningsBuyGuard(analysis, input.earnings)
  }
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
      // v1.47.0: ป้ายเตือนจากงบและราคาที่ลงแรง แสดงผลอย่างเดียวเช่นกัน
      fundamentalFlags: evaluateFundamentalFlags(input.holding.fundamentals, input.technical, sized.result.sector),
    }
    remainingCash = Math.max(0, remainingCash - (sized.buyCashUsed - sized.topUpUsed))
    remainingTopup = Math.max(0, remainingTopup - sized.topUpUsed)
  }

  return { ...outcome, results: sizedResults }
}

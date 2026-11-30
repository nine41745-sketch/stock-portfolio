import {
  analyzePortfolioBatch as analyzePortfolioBatchBase,
  PortfolioBatchHoldingInput,
} from './portfolio-batch'
import { applyPositionSizing } from './position-sizing'
import { evaluateBuyRuleChecklist } from './buy-rule-checklist'

export * from './portfolio-batch'

// Daily Batch wrapper: ใช้ action/SELL_ALL safeguard/parser เดิมทั้งหมด แล้วเติม sizing หลัง parse สำเร็จ
// BUY หลายตัวแชร์ remainingCash ก้อนเดียวกัน ป้องกันคำแนะนำรวมกันใช้เงินสดเกินยอดที่มี
export async function analyzePortfolioBatch(
  ...args: Parameters<typeof analyzePortfolioBatchBase>
) {
  const [inputs, cashBalance, totalPortfolioValue] = args
  const outcome = await analyzePortfolioBatchBase(...args)
  if (outcome.error || Object.keys(outcome.results).length === 0) return outcome

  let remainingCash = Math.max(0, cashBalance)
  const investablePortfolioValue = totalPortfolioValue === null
    ? null
    : Math.max(0, totalPortfolioValue) + Math.max(0, cashBalance)
  const sizedResults = { ...outcome.results }

  for (const input of inputs as PortfolioBatchHoldingInput[]) {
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
    )
    // v1.41.59: เช็กลิสต์เงื่อนไข BUY ที่ระบบคำนวณเอง (แสดงผลอย่างเดียว ไม่เปลี่ยน action) ใช้งบซื้อทั้งก้อน ไม่ใช่ remainingCash
    sizedResults[symbol] = {
      ...sized.result,
      buyRuleCheck: evaluateBuyRuleChecklist(input.holding, input.technical, input.earnings, cashBalance),
    }
    remainingCash = Math.max(0, remainingCash - sized.buyCashUsed)
  }

  return { ...outcome, results: sizedResults }
}

import { analyzeHoldingDetailed as analyzeHoldingDetailedBase } from './groq'
import { applyPositionSizing } from './position-sizing'
import { evaluateBuyRuleChecklist } from './buy-rule-checklist'

// รักษา exports เดิมทั้งหมดให้ callers อื่นใช้งานต่อได้เหมือนเดิม
export * from './groq'

// Wrapper เฉพาะ v1.14.0: ไม่แตะ Decision Framework / SELL_ALL safeguard ใน lib/groq.ts
// แค่เติม deterministic sizing หลังผล AI ผ่าน safeguard เดิมเรียบร้อยแล้ว
export async function analyzeHoldingDetailed(
  ...args: Parameters<typeof analyzeHoldingDetailedBase>
) {
  const result = await analyzeHoldingDetailedBase(...args)
  const [holding, technical, cashBalance = 0, totalPortfolioValue = 0, , earnings = null] = args
  const investablePortfolioValue = totalPortfolioValue === null
    ? null
    : Math.max(0, totalPortfolioValue) + Math.max(0, cashBalance)

  const sized = applyPositionSizing(
    result,
    holding,
    technical,
    cashBalance,
    totalPortfolioValue,
    earnings,
    cashBalance,
    investablePortfolioValue,
  ).result
  // v1.41.59: เช็กลิสต์เงื่อนไข BUY ที่ระบบคำนวณเอง (แสดงผลอย่างเดียว ไม่เปลี่ยน action)
  return sized.error ? sized : { ...sized, buyRuleCheck: evaluateBuyRuleChecklist(holding, technical, earnings, cashBalance) }
}

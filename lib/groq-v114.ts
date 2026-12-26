import { analyzeHoldingDetailed as analyzeHoldingDetailedBase } from './groq'
import { applyPositionSizing } from './position-sizing'
import { applyEarningsBuyGuard } from './earnings-guard'
import { evaluateBuyRuleChecklist } from './buy-rule-checklist'
import { evaluateFundamentalFlags } from './fundamental-flags'

// รักษา exports เดิมทั้งหมดให้ callers อื่นใช้งานต่อได้เหมือนเดิม
export * from './groq'

// Wrapper เฉพาะ v1.14.0: ไม่แตะ Decision Framework / SELL_ALL safeguard ใน lib/groq.ts
// แค่เติม deterministic sizing หลังผล AI ผ่าน safeguard เดิมเรียบร้อยแล้ว
export async function analyzeHoldingDetailed(
  ...args: Parameters<typeof analyzeHoldingDetailedBase>
) {
  return analyzeHoldingDetailedWithTopup(0, null, ...args)
}

// v1.43.0: เหมือน analyzeHoldingDetailed แต่จัดไม้ซื้อโดยนับงบเติมเดือนนี้ที่เหลือด้วย (AI prompt ยังเห็นเฉพาะเงินใน Dime)
export async function analyzeHoldingDetailedWithTopup(
  topupBudget: number,
  // v1.45.3: มูลค่าของหุ้นที่รู้ราคา ใช้ตรวจเพดานเมื่อ totalPortfolioValue เป็น null
  knownPortfolioValue: number | null,
  ...args: Parameters<typeof analyzeHoldingDetailedBase>
) {
  const result = await analyzeHoldingDetailedBase(...args)
  const [holding, technical, cashBalance = 0, totalPortfolioValue = 0, , earnings = null] = args
  const portfolioValue = totalPortfolioValue ?? knownPortfolioValue
  const investablePortfolioValue = portfolioValue === null
    ? null
    : Math.max(0, portfolioValue) + Math.max(0, cashBalance)

  const sized = applyPositionSizing(
    applyEarningsBuyGuard(result, earnings),
    holding,
    technical,
    cashBalance,
    totalPortfolioValue,
    earnings,
    cashBalance,
    investablePortfolioValue,
    topupBudget,
  ).result
  // v1.41.59: เช็กลิสต์เงื่อนไข BUY ที่ระบบคำนวณเอง (แสดงผลอย่างเดียว ไม่เปลี่ยน action)
  // v1.47.0: ป้ายเตือนจากงบและราคาที่ลงแรง แสดงผลอย่างเดียวเช่นกัน
  return sized.error ? sized : {
    ...sized,
    buyRuleCheck: evaluateBuyRuleChecklist(holding, technical, earnings, cashBalance),
    fundamentalFlags: evaluateFundamentalFlags(holding.fundamentals, technical, sized.sector),
  }
}

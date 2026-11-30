// v1.41.59: เช็กลิสต์เงื่อนไข BUY ตามกฎใน prompt (lib/portfolio-batch.ts ข้อ 3, lib/groq.ts ข้อ 3) ที่ระบบคำนวณเอง
// ใช้แสดงว่า "เข้าเงื่อนไขซื้อตามกฎ แต่ AI ให้ถือต่อ" เท่านั้น ไม่เปลี่ยน action และไม่ส่งให้ AI เห็น (กันการชี้นำ)
// ฟังก์ชันบริสุทธิ์ ไม่มี runtime import (มีเฉพาะ import type) เพื่อให้เทสต์โหลดตรงด้วย strip-types
import type { BuyRuleCheck, EarningsInfo, HoldingWithPrice, TechnicalSnapshot } from '@/types'

export const BUY_RULE_RSI_MAX = 45
// prompt เขียนว่า "ใกล้/ต่ำกว่าแนวรับ" โดยไม่นิยามคำว่าใกล้ ระบบตีความเป็นราคาไม่เกินแนวรับ +3%
export const NEAR_SUPPORT_PCT = 3
export const EARNINGS_BLOCK_DAYS = 7
// เกณฑ์ SELL_PARTIAL ใน prompt: P&L>20%, RSI Day>70, หรือทะลุ Resistance/52W High/BB Upper พร้อม P&L>15%
// (lib/groq.ts เขียน "เกิน +20% ขึ้นไป" ซึ่งอ่านเป็น >=20 ได้ ใช้ >20 ตาม batch prompt และ downgrade SELL_ALL ที่ใช้ pnl_pct > 20; ต่างกันเฉพาะ P&L = 20.0 พอดี)
const SELL_PARTIAL_PNL = 20
const SELL_PARTIAL_RSI = 70
const SELL_PARTIAL_BREAKOUT_PNL = 15

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function positive(value: unknown): number | null {
  const n = finite(value)
  return n !== null && n > 0 ? n : null
}

export function evaluateBuyRuleChecklist(
  holding: Pick<HoldingWithPrice, 'current_price' | 'pnl_pct' | 'week52High'>,
  technical: Pick<TechnicalSnapshot, 'trend' | 'rsi14' | 'support' | 'resistance' | 'bollinger'> | null | undefined,
  earnings: Pick<EarningsInfo, 'daysUntil'> | null | undefined,
  buyingPower: number,
): BuyRuleCheck {
  const price = positive(holding.current_price)
  const pnl = finite(holding.pnl_pct)
  const rsi = finite(technical?.rsi14)
  const support = positive(technical?.support)

  const uptrend = technical?.trend === 'UPTREND'
  const rsiBelowMax = rsi !== null && rsi < BUY_RULE_RSI_MAX
  const nearSupport = price !== null && support !== null && price <= support * (1 + NEAR_SUPPORT_PCT / 100)

  const days = finite(earnings?.daysUntil)
  const earningsSoon = days !== null && days >= 0 && days <= EARNINGS_BLOCK_DAYS

  const breakoutLevels = [technical?.resistance, holding.week52High, technical?.bollinger?.upper].map(positive)
  const brokeOut = price !== null && breakoutLevels.some(level => level !== null && price > level)
  const sellPartialRule = (pnl !== null && pnl > SELL_PARTIAL_PNL)
    || (rsi !== null && rsi > SELL_PARTIAL_RSI)
    || (brokeOut && pnl !== null && pnl > SELL_PARTIAL_BREAKOUT_PNL)

  return {
    conditions: { uptrend, rsiBelowMax, nearSupport },
    blockers: { earningsSoon, sellPartialRule },
    eligible: (uptrend || rsiBelowMax || nearSupport) && !earningsSoon && !sellPartialRule,
    rsi,
    price,
    support,
    rsiMax: BUY_RULE_RSI_MAX,
    nearSupportPct: NEAR_SUPPORT_PCT,
    buyingPower: Math.max(0, finite(buyingPower) ?? 0),
  }
}

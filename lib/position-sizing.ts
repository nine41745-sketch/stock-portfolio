import { ActionSizing, DetailedAnalysisResult, EarningsInfo, HoldingWithPrice, TechnicalSnapshot } from '@/types'
import { MAX_POSITION_WEIGHT_PCT, appendDecisionStep } from '@/lib/analysis-execution-guard'

const PARTIAL_LEVELS = [5, 10, 15, 20, 25, 33, 50] as const

type Action = DetailedAnalysisResult['recommendation']['action']

export interface PositionSizingOutcome {
  result: DetailedAnalysisResult
  // เงินรวมที่ไม้ BUY นี้ใช้ (เงินใน Dime + งบเติม)
  buyCashUsed: number
  // v1.43.0: ส่วนของ buyCashUsed ที่ต้องเติมเงินเข้า Dime ก่อนซื้อ (มาจากงบเติมเงินรายเดือน)
  topUpUsed: number
}

function formatShares(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 4 })
}

function nearestAllowedAtOrBelow(value: number): number {
  let chosen: number = PARTIAL_LEVELS[0]
  for (const level of PARTIAL_LEVELS) {
    if (level <= value) chosen = level
  }
  return chosen
}

function positionWeightPct(holding: HoldingWithPrice, totalPortfolioValue: number | null): number | null {
  if (totalPortfolioValue === null || totalPortfolioValue <= 0 || holding.market_value == null) return null
  return (holding.market_value / totalPortfolioValue) * 100
}

function chooseBuyPct(
  holding: HoldingWithPrice,
  technical: TechnicalSnapshot,
  totalPortfolioValue: number | null,
): number {
  let pct = 15

  if (technical.rsi14 != null) {
    if (technical.rsi14 < 35) pct = 25
    else if (technical.rsi14 < 45) pct = Math.max(pct, 20)
  }

  if (
    holding.current_price != null &&
    technical.support != null &&
    holding.current_price <= technical.support * 1.02
  ) {
    pct = Math.max(pct, 20)
  }

  const weight = positionWeightPct(holding, totalPortfolioValue)
  if (weight != null) {
    // concentration risk มีอำนาจเป็น cap เหนือสัญญาณซื้อแรง
    if (weight >= 30) pct = Math.min(pct, 5)
    else if (weight >= 25) pct = Math.min(pct, 10)
    else if (weight >= 20) pct = Math.min(pct, 15)
  }

  return nearestAllowedAtOrBelow(pct)
}

function chooseSellPartialPct(
  holding: HoldingWithPrice,
  technical: TechnicalSnapshot,
  totalPortfolioValue: number | null,
): number {
  const pnl = holding.pnl_pct
  let pct = pnl != null && pnl >= 50 ? 33
    : pnl != null && pnl >= 30 ? 25
      : pnl != null && pnl >= 20 ? 20
        : pnl != null && pnl >= 15 ? 15
          : 10

  if (technical.rsi14 != null) {
    if (technical.rsi14 >= 80) pct = Math.max(pct, 33)
    else if (technical.rsi14 >= 75) pct = Math.max(pct, 25)
    else if (technical.rsi14 >= 70) pct = Math.max(pct, 20)
  }

  const weight = positionWeightPct(holding, totalPortfolioValue)
  if (weight != null) {
    if (weight >= 35) pct = Math.max(pct, 33)
    else if (weight >= 30) pct = Math.max(pct, 25)
    else if (weight >= 25) pct = Math.max(pct, 20)
  }

  return nearestAllowedAtOrBelow(pct)
}

function fitBuyPctToCash(
  desiredPct: number,
  shares: number,
  price: number,
  availableCash: number,
): { pct: number; sharesToBuy: number; cashUsed: number } {
  if (shares <= 0) return { pct: 0, sharesToBuy: 0, cashUsed: 0 }

  const candidates = PARTIAL_LEVELS.filter(level => level <= desiredPct).slice().reverse()
  for (const pct of candidates) {
    const sharesToBuy = shares * pct / 100
    const cashUsed = sharesToBuy * price
    if (cashUsed <= availableCash + 0.000001) return { pct, sharesToBuy, cashUsed }
  }

  return { pct: 0, sharesToBuy: 0, cashUsed: 0 }
}

function buildSizing(
  action: ActionSizing['action'],
  label: ActionSizing['label'],
  pct: number,
  shares: number,
  price: number | null,
): ActionSizing {
  const validPrice = price != null && Number.isFinite(price) && price > 0 ? price : null
  return {
    action,
    label,
    pct,
    shares,
    price: validPrice,
    usd: validPrice === null ? null : Math.round(shares * validPrice * 100) / 100,
  }
}

function roundUsd(value: number): number {
  return Math.round(value * 100) / 100
}

function prependPlan(prefix: string, existing: string): string {
  const clean = existing.trim()
  return clean && clean !== 'N/A' ? `${prefix} — ${clean}` : prefix
}

/**
 * แปลงทิศทาง BUY/SELL จาก AI ให้เป็น position sizing ที่ deterministic ฝั่ง server
 * เพื่อไม่ให้ LLM สุ่มเปอร์เซ็นต์เอง และให้ Manual + Daily Batch ใช้กติกาเดียวกัน.
 * เปอร์เซ็นต์คิดจาก "จำนวนหุ้นที่ถืออยู่ปัจจุบัน" ตาม requirement ของผู้ใช้.
 */
export function applyPositionSizing(
  analysis: DetailedAnalysisResult,
  holding: HoldingWithPrice,
  technical: TechnicalSnapshot,
  cashBalance: number,
  totalPortfolioValue: number | null,
  earnings: EarningsInfo | null = null,
  availableBuyCash = cashBalance,
  // v1.45.3: ถ้า totalPortfolioValue เป็น null (ราคาบางตัวหาย) ค่านี้คือมูลค่าเท่าที่รู้ราคา + เงินสด ซึ่งไม่เกินของจริง
  investablePortfolioValue: number | null = totalPortfolioValue,
  // v1.43.0: งบเติมเงินเดือนนี้ที่ยังเหลือ (0 = นับเฉพาะเงินใน Dime เหมือนเดิม)
  availableTopupBudget = 0,
): PositionSizingOutcome {
  if (analysis.error) return { result: analysis, buyCashUsed: 0, topUpUsed: 0 }

  const action: Action = analysis.recommendation.action
  const shares = Number.isFinite(holding.shares) ? Math.max(0, holding.shares) : 0
  const recommendation = { ...analysis.recommendation }
  let finalAction: Action = action
  let buyCashUsed = 0
  let topUpUsed = 0
  let downgradeGuard: 'BUY_CASH' | 'BUY_CAPACITY' | 'BUY_CAPACITY_UNKNOWN' | null = null
  let downgradeNote = ''
  // v1.41.51: ตัวเลขแผนที่คำนวณอยู่แล้ว เก็บเป็นฟิลด์ให้หน้าคำแนะนำวันนี้ใช้ (ไม่เปลี่ยน action)
  let sizing: ActionSizing | undefined
  const sizingPortfolioValue = investablePortfolioValue ?? totalPortfolioValue

  if (action === 'BUY') {
    if (shares <= 0) {
      recommendation.buyConditions = prependPlan(
        'ช้อนเพิ่ม: คำนวณ % จากจำนวนหุ้นเดิมไม่ได้ เพราะปัจจุบันถือ 0 หุ้น',
        recommendation.buyConditions,
      )
    } else {
      const desiredPct = chooseBuyPct(holding, technical, sizingPortfolioValue)
      const price = holding.current_price != null && holding.current_price > 0 ? holding.current_price : null
      // v1.45.3: คิดเพดานไม่ได้ = ไม่มีที่ว่าง (เดิมถือว่าไม่จำกัด). มูลค่าพอร์ตที่ขาดบางตัวน้อยกว่าของจริง
      // สัดส่วนที่คิดได้จึงไม่ต่ำกว่าของจริง: ผ่านเพดานแบบนี้ = ผ่านจริง
      const positionCapacityCash =
        price !== null &&
        sizingPortfolioValue !== null &&
        sizingPortfolioValue > 0 &&
        holding.market_value !== null
          ? Math.max(0, (MAX_POSITION_WEIGHT_PCT / 100) * sizingPortfolioValue - holding.market_value)
          : 0
      const dimeCash = Math.max(0, availableBuyCash)
      const topupCash = Number.isFinite(availableTopupBudget) ? Math.max(0, availableTopupBudget) : 0
      const effectiveBuyCash = Math.min(dimeCash + topupCash, positionCapacityCash)
      const fitted = price === null
        ? { pct: 0, sharesToBuy: 0, cashUsed: 0 }
        : fitBuyPctToCash(desiredPct, shares, price, effectiveBuyCash)

      if (fitted.pct === 0) {
        // เงินไม่พอแม้แต่ step ต่ำสุด 5%: ไม่แสดง BUY ที่ปฏิบัติจริงไม่ได้
        finalAction = 'HOLD'
        recommendation.action = 'HOLD'
        recommendation.buyConditions = ''
        recommendation.sellConditions = ''
        const capacityBlocked = price === null || positionCapacityCash + 0.000001 < price * shares * 0.05
        const capacityUnknown = capacityBlocked && (price === null || totalPortfolioValue === null)
        const cashNote = capacityUnknown
          ? price === null
            ? `ระบบปรับ BUY เป็น HOLD: โหลดราคาหุ้นตัวนี้ไม่ได้ จึงตรวจเงินและเพดานสัดส่วน ${MAX_POSITION_WEIGHT_PCT}% ไม่ได้`
            : `ระบบปรับ BUY เป็น HOLD: ราคาหุ้นบางตัวในพอร์ตโหลดไม่ได้ คิดจากราคาที่มีแล้วหุ้นนี้อาจเกินเพดานสัดส่วน ${MAX_POSITION_WEIGHT_PCT}%`
          : capacityBlocked
          ? `ระบบปรับ BUY เป็น HOLD: capacity ก่อนชนเพดาน concentration ${MAX_POSITION_WEIGHT_PCT}% ไม่พอสำหรับไม้ขั้นต่ำ 5% ของจำนวนหุ้นที่ถือ`
          : topupCash > 0
            // ยอดแรกในข้อความ = เงินพร้อมช้อนรวม (lib/action-plan.ts อ่านยอดแรกเป็นเงินที่พร้อมใช้)
            ? `ระบบปรับ BUY เป็น HOLD: เงินพร้อมช้อน $${(dimeCash + topupCash).toFixed(2)} (เงินใน Dime $${dimeCash.toFixed(2)} + งบเติมเดือนนี้ที่เหลือ $${topupCash.toFixed(2)}) ไม่พอช้อนขั้นต่ำ 5% ของจำนวนหุ้นที่ถือ`
            : `ระบบปรับ BUY เป็น HOLD: เงินสดใน Dime ที่พร้อมใช้ $${dimeCash.toFixed(2)} ไม่พอช้อนขั้นต่ำ 5% ของจำนวนหุ้นที่ถือ`
        downgradeGuard = capacityUnknown ? 'BUY_CAPACITY_UNKNOWN' : capacityBlocked ? 'BUY_CAPACITY' : 'BUY_CASH'
        downgradeNote = cashNote
        analysis = {
          ...analysis,
          risksAndOpportunities: {
            ...analysis.risksAndOpportunities,
            caution: analysis.risksAndOpportunities.caution
              ? `${cashNote} ${analysis.risksAndOpportunities.caution}`
              : cashNote,
          },
        }
      } else {
        buyCashUsed = fitted.cashUsed
        // ใช้งบเติมเฉพาะส่วนที่เกินเงินใน Dime; ไม่ใช่ guard override เพราะ action ยังเป็น BUY
        topUpUsed = fitted.cashUsed > dimeCash + 0.000001 ? roundUsd(fitted.cashUsed - dimeCash) : 0
        sizing = buildSizing('BUY', 'ช้อนเพิ่ม', fitted.pct, fitted.sharesToBuy, holding.current_price)
        if (topUpUsed > 0) sizing = { ...sizing, topUpUsd: topUpUsed }
        const cashSuffix = topUpUsed > 0
          ? ` · ต้องเติมเงินเข้า Dime ~$${topUpUsed.toFixed(2)} ก่อนซื้อ (จากงบเติมเดือนนี้)`
          : ''
        recommendation.buyConditions = prependPlan(
          `ช้อนเพิ่ม ${fitted.pct}% (~${formatShares(fitted.sharesToBuy)} หุ้น)${cashSuffix}`,
          recommendation.buyConditions,
        )
      }
    }
  } else if (action === 'SELL_PARTIAL') {
    // ขนาดการขายใช้เฉพาะมูลค่าพอร์ตที่ครบทุกตัว (เหมือนเดิม) เพราะสัดส่วนที่สูงเกินจริงจะทำให้ขายมากขึ้น
    const pct = chooseSellPartialPct(holding, technical, totalPortfolioValue === null ? null : sizingPortfolioValue)
    const sharesToSell = shares * pct / 100
    const label = (holding.pnl_pct ?? 0) > 0 ? 'ขายทำกำไร' : 'ลดพอร์ต'
    sizing = buildSizing('SELL_PARTIAL', label, pct, sharesToSell, holding.current_price)
    recommendation.sellConditions = prependPlan(
      `${label} ${pct}% (~${formatShares(sharesToSell)} หุ้น)`,
      recommendation.sellConditions,
    )
  } else if (action === 'SELL_ALL') {
    sizing = buildSizing('SELL_ALL', 'ขายทั้งหมด', 100, shares, holding.current_price)
    recommendation.sellConditions = prependPlan(
      `ขายทั้งหมด 100% (~${formatShares(shares)} หุ้น)`,
      recommendation.sellConditions,
    )
  } else {
    // HOLD = 0% โดยตั้งใจไม่สร้างข้อความซื้อ/ขายใหม่ เพื่อให้ UI ไม่ชวนทำธุรกรรมโดยไม่จำเป็น
  }

  // earnings ใกล้มาก: sizing ไม่ override action เดิม แต่เติมบริบทให้แผนที่ถูกสร้างขึ้นโปร่งใสขึ้น
  if (finalAction === 'BUY' && earnings != null && earnings.daysUntil <= 7 && recommendation.buyConditions) {
    recommendation.buyConditions += ` · ระวังประกาศงบในอีก ${earnings.daysUntil} วัน`
  }

  const sized: DetailedAnalysisResult = {
    ...analysis,
    recommendation: { ...recommendation, action: finalAction },
    // HOLD (รวมกรณี BUY ถูกลดเป็น HOLD) ไม่มีแผนซื้อ/ขาย จึงไม่มี sizing
    sizing: finalAction === action ? sizing : undefined,
  }

  return {
    result: downgradeGuard
      ? appendDecisionStep(sized, { guard: downgradeGuard, from: action, to: finalAction, note: downgradeNote })
      : sized,
    buyCashUsed,
    topUpUsed: finalAction === 'BUY' ? topUpUsed : 0,
  }
}

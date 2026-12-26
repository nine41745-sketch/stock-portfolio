// v1.41.51: สรุป "คำแนะนำวันนี้" ต่อหุ้นที่ถืออยู่ จากผลวิเคราะห์ล่าสุดที่บันทึกไว้แล้ว (ไม่เรียก AI)
// ฟังก์ชันบริสุทธิ์ ไม่มี runtime import (มีเฉพาะ import type) เพื่อให้เทสต์โหลดตรงด้วย strip-types
import type { AnalysisAction, BuyRuleCheck, DecisionTraceStep, DetailedAnalysisResult, FundamentalFlags, TechnicalSnapshot } from '@/types'

// v1.41.77: AWAIT_CASH = AI เสนอช้อนเพิ่มแต่ด่าน BUY_CASH ปรับเป็นถือต่อเพราะเงินไม่พอไม้ขั้นต่ำ
// แยกกลุ่มเพื่อแสดงผลเท่านั้น action สุทธิยังเป็น HOLD ไม่เปลี่ยนกติกาหรือผลการตัดสิน
export type PlanGroup = 'SELL_ALL' | 'SELL_PARTIAL' | 'BUY' | 'AWAIT_CASH' | 'HOLD' | 'NO_RESULT'

export const PLAN_GROUP_ORDER: PlanGroup[] = ['SELL_ALL', 'SELL_PARTIAL', 'BUY', 'AWAIT_CASH', 'HOLD', 'NO_RESULT']

export const PLAN_GROUP_LABEL: Record<PlanGroup, string> = {
  SELL_ALL: 'ขายทั้งหมด',
  SELL_PARTIAL: 'ขายบางส่วน',
  BUY: 'ช้อนเพิ่ม',
  AWAIT_CASH: 'รอเงินเพื่อช้อน',
  HOLD: 'ถือต่อ',
  NO_RESULT: 'ยังไม่มีผลวิเคราะห์',
}

// ไม้ซื้อขั้นต่ำ 5% ของจำนวนหุ้นที่ถือ (ต้องตรงกับ lib/position-sizing.ts)
export const MIN_BUY_STEP_PCT = 5

// v1.43.8: ระดับสังเกต (แสดงผลอย่างเดียว) — ราคาที่ถ้าลงถึงควรให้ระบบประเมินใหม่ ไม่ใช่คำสั่งซื้อ ไม่มีจำนวนหุ้น/เงิน/stop
// เลือกจาก [แนวรับ, EMA50, EMA100] ตัวที่ใกล้ราคาที่สุดที่อยู่ต่ำกว่าราคาอย่างน้อย 1 ATR
export type WatchLevelSource = 'SUPPORT' | 'EMA50' | 'EMA100'
export interface WatchLevel {
  price: number
  source: WatchLevelSource
  distanceAtr: number
  distancePct: number
}
export const WATCH_LEVEL_MIN_ATR = 1
export const WATCH_LEVEL_MAX_ATR = 4
export const WATCH_LEVEL_MAX_PCT = 15
// EMA ที่อยู่ห่างแนวรับไม่เกินนี้ (หน่วย ATR) ให้ยึดแนวรับแนวนอน
export const WATCH_LEVEL_EMA_NEAR_SUPPORT_ATR = 0.5
// อายุผลวิเคราะห์: เกินนี้ขึ้นป้าย "อาจเก่า" / ซ่อนระดับ (ประมาณการข้ามรอบตลาด — วิเคราะห์วันละ 1–2 รอบ)
export const WATCH_LEVEL_MAYBE_OLD_HOURS = 6
export const WATCH_LEVEL_EXPIRED_HOURS = 24

// v1.43.9: เกณฑ์เตือนไล่ราคา (แสดงผลอย่างเดียว) — ถ้าราคาสดสูงกว่าราคาตอนวิเคราะห์เกินค่านี้ สถานการณ์อาจเปลี่ยนแล้ว
// ใช้นิยามเดียวกับด่านกันซื้อซ้ำ (lib/analysis-execution-guard.ts: MIN_REBUY_PRICE_MOVE_PCT / ATR_MOVE_MULTIPLIER)
// ไฟล์นี้ห้ามมี runtime import จึงคัดลอกค่ามา และมีเทสต์ (scripts/test-watch-level.mjs) ตรวจว่าตรงกับซอร์สของด่านนั้น
export const CHASE_MIN_MOVE_PCT = 0.02
export const CHASE_ATR_MULTIPLIER = 0.75

// v1.43.10: ความเสี่ยงของไม้ที่แนะนำ (แสดงผลอย่างเดียว) — ถ้าราคาลงอีก 2 × ATR14 ไม้นี้ติดลบเท่าไหร่
// ใช้ ATR เป็นหน่วยวัดความผันผวนของหุ้นตัวนั้น ไม่ใช่แนวรับ/จุดตั้งขาย และเป็นตัวเลขอ้างอิง ไม่ใช่เพดานขาดทุน
export const RISK_ATR_MULTIPLE = 2

export type NumbersSource = 'structured' | 'text' | 'none'

export interface ActionPlanRow {
  symbol: string
  group: PlanGroup
  action: AnalysisAction | null
  // ป้ายเฉพาะ เช่น ช้อนเพิ่ม / ขายทำกำไร / ลดพอร์ต / ขายทั้งหมด / ถือต่อ
  label: string
  pct: number | null
  shares: number | null
  usd: number | null
  // ราคา ณ ตอนวิเคราะห์ (ใช้คำนวณ usd)
  price: number | null
  numbersSource: NumbersSource
  analysedAt: string | null
  analysisDate: string | null
  mode: string | null
  reason: string
  // ข้อความแผนเดิมจาก AI (ใช้แสดงเมื่อไม่มีตัวเลข)
  planText: string
  aiProposedAction: AnalysisAction | null
  guardSteps: DecisionTraceStep[]
  // v1.45.2: วันประกาศงบที่รู้ตอนวิเคราะห์ (YYYY-MM-DD) และกรณีโหลดไม่สำเร็จ (ผลเก่าไม่มีสถานะ = false)
  earningsDate: string | null
  earningsUnknown: boolean
  // v1.47.0: ป้ายเตือนจากงบและราคาที่ลงแรง แสดงผลอย่างเดียว (null = ผลเก่าที่ไม่มีข้อมูลนี้)
  fundamentalFlags: FundamentalFlags | null
  // v1.41.59: ผล HOLD ที่เข้าเงื่อนไข BUY ตามเช็กลิสต์ของระบบ (null = ไม่ใช่ HOLD, ไม่เข้าเงื่อนไข หรือผลเก่าที่ไม่มีเช็กลิสต์)
  holdDespiteBuyRule: { met: string[]; buyingPower: number; holdReason: string } | null
  // v1.41.77: กลุ่มรอเงิน — ไม้ขั้นต่ำ (USD ตามราคาตอนวิเคราะห์) เงินที่พร้อมใช้ตอนวิเคราะห์ และส่วนที่ขาด (null = คำนวณไม่ได้)
  awaitCash: { minBuyUsd: number | null; availableUsd: number | null; shortfallUsd: number | null } | null
  // v1.43.8: ระดับสังเกตของกลุ่มช้อนเพิ่ม/รอเงิน (null = ไม่มีข้อมูลพอ หรือไกล/ใกล้เกินเกณฑ์)
  watchLevel: WatchLevel | null
  // v1.43.9: เกณฑ์เตือนไล่ราคาของกลุ่มช้อนเพิ่มเท่านั้น (null = ไม่มี ATR หรือราคา)
  chaseLimit: ChaseLimit | null
  // v1.43.10: ความเสี่ยงของไม้ที่แนะนำเฉพาะการ์ดช้อนเพิ่มที่มีจำนวนหุ้น (null = ไม่มี ATR ราคา หรือจำนวนหุ้น)
  tradeRisk: TradeRisk | null
  // v1.44.0: การ์ดช้อนเพิ่ม (รวมที่เคยเป็นรอเงิน) บอกเป็นระดับราคาเท่านั้น ไม่มีจำนวนหุ้น/ยอดเงิน
  // ระดับ 2/3 + แนวรับใกล้ราคา (null = ไม่มี ATR หรือราคา)
  buyLevels: BuyLevels | null
  // ลงอีก 2×ATR คิดเป็นสัดส่วนของราคา (0.12 = 12%) ไม่มียอดเงิน
  riskPct: number | null
  // แนวโน้มตอนวิเคราะห์ (ใช้ขึ้นชิป "ช้อนสวนแนวโน้ม")
  trend: string | null
  // v1.43.0: BUY ที่ต้องเติมเงินเข้า Dime ก่อนซื้อ (USD จากงบเติมเงินรายเดือน; null = เงินใน Dime พอ)
  topUpUsd: number | null
  stale: boolean
}

export interface ActionPlanTotals {
  counts: Record<PlanGroup, number>
  buyUsd: number
  sellUsd: number
  // แถวที่ต้องซื้อ/ขายแต่ยังไม่มีตัวเลข (ผลเก่าที่อ่านข้อความไม่ได้)
  missingNumbers: number
  latestAnalysedAt: string | null
  // v1.43.0: ยอดรวมที่ต้องเติมเข้า Dime ก่อนทำตามแผนช้อนเพิ่ม
  topUpUsd: number
}

export interface ActionPlanInput {
  analyses: Record<string, DetailedAnalysisResult>
  analysisDates?: Record<string, string>
  staleSymbols?: string[]
  // หุ้นที่ถืออยู่ (shares > 0); ไม่ส่งมา = ใช้ symbol ที่มีผลวิเคราะห์
  heldSymbols?: string[]
  // จำนวนหุ้นที่ถือปัจจุบัน ใช้คำนวณไม้ขั้นต่ำของกลุ่มรอเงิน
  heldShares?: Record<string, number>
}

const REASON_MAX_CHARS = 220

// "ช้อนเพิ่ม 15% (~12.5 หุ้น)" / "ขายทำกำไร 20% (~3.2 หุ้น)" / "ลดพอร์ต 10% (~1,234.5 หุ้น)" / "ขายทั้งหมด 100% (~8 หุ้น)"
// รูปแบบนี้มาจาก lib/position-sizing.ts (prependPlan) — ผลที่บันทึกก่อน v1.41.51 มีแต่ข้อความ
const PLAN_TEXT_PATTERN = /(ช้อนเพิ่ม|ขายทำกำไร|ลดพอร์ต|ขายทั้งหมด)\s+(\d+(?:\.\d+)?)%\s*\(~\s*(\d[\d,]*(?:\.\d+)?)\s*หุ้น\)/

export interface ParsedPlanText {
  label: string
  pct: number
  shares: number
}

export function parsePlanText(text: unknown): ParsedPlanText | null {
  if (typeof text !== 'string') return null
  const match = PLAN_TEXT_PATTERN.exec(text)
  if (!match) return null
  const pct = Number(match[2])
  const shares = Number(match[3].replace(/,/g, ''))
  if (!Number.isFinite(pct) || !Number.isFinite(shares) || shares < MIN_PLAN_SHARES) return null
  return { label: match[1], pct, shares }
}

const round2 = (value: number): number => Math.round(value * 100) / 100

// ป้ายที่ยอมรับได้ของแต่ละ action (ข้อความแผนที่ป้ายไม่ตรง action ถือว่าอ่านไม่ได้ ไม่เอามารวมยอด)
const ALLOWED_PLAN_LABELS: Record<'BUY' | 'SELL_PARTIAL' | 'SELL_ALL', string[]> = {
  BUY: ['ช้อนเพิ่ม'],
  SELL_PARTIAL: ['ขายทำกำไร', 'ลดพอร์ต'],
  SELL_ALL: ['ขายทั้งหมด'],
}
// จำนวนหุ้นต่ำกว่านี้ปัดเป็น 0 ในข้อความ (ทศนิยม 4 ตำแหน่ง) จึงไม่ถือเป็นแผน
const MIN_PLAN_SHARES = 0.0001

function validPrice(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function groupOf(action: AnalysisAction): PlanGroup {
  return action === 'SELL_ALL' ? 'SELL_ALL' : action === 'SELL_PARTIAL' ? 'SELL_PARTIAL' : action === 'BUY' ? 'BUY' : 'HOLD'
}

function compactReason(summary: unknown): string {
  if (typeof summary !== 'string') return ''
  return summary.replace(/\s+/g, ' ').trim().slice(0, REASON_MAX_CHARS)
}

function emptyRow(symbol: string, stale: boolean): ActionPlanRow {
  return {
    symbol,
    group: 'NO_RESULT',
    action: null,
    label: PLAN_GROUP_LABEL.NO_RESULT,
    pct: null,
    shares: null,
    usd: null,
    price: null,
    numbersSource: 'none',
    analysedAt: null,
    analysisDate: null,
    mode: null,
    reason: '',
    planText: '',
    aiProposedAction: null,
    guardSteps: [],
    earningsDate: null,
    earningsUnknown: false,
    fundamentalFlags: null,
    holdDespiteBuyRule: null,
    awaitCash: null,
    watchLevel: null,
    chaseLimit: null,
    tradeRisk: null,
    buyLevels: null,
    riskPct: null,
    trend: null,
    topUpUsd: null,
    stale,
  }
}

export interface TradeRisk {
  // สัดส่วนที่ราคาลงจากราคาตอนวิเคราะห์ (0.12 = 12%) ไม่เกิน 100%
  movePct: number
  // จำนวนหุ้นของไม้นี้ × ระยะที่ลง ปัดเป็นเซนต์ ไม่เกินมูลค่าไม้ — อาจขาดทุนมากกว่านี้ได้
  lossUsd: number
}

export function pickTradeRisk(
  technical: Partial<Pick<TechnicalSnapshot, 'atr14'>> | null | undefined,
  price: number | null,
  shares: number | null,
): TradeRisk | null {
  const px = positive(price)
  const atr = positive(technical?.atr14)
  const qty = positive(shares)
  if (px === null || atr === null || qty === null) return null
  const drop = Math.min(RISK_ATR_MULTIPLE * atr, px)
  return { movePct: Math.round((drop / px) * 10000) / 10000, lossUsd: Math.round(qty * drop * 100) / 100 }
}

// v1.44.2: หัวข้อการ์ดถือต่อของด่านกันซื้อซ้ำ (SCALE_IN_GUARD) อ่านจากเหตุผลจริงที่ด่านบันทึกไว้ใน note
// ฝั่งซื้อไม่มีเงื่อนไข 24 ชม. (มีแค่ห่าง 4 ชม. กับ "ราคาต้องเปลี่ยนจากไม้ล่าสุด") — ห้ามพูดถึง 24 ชม. ที่นี่
export function scaleInGuardHeadline(note: string | null | undefined): string {
  const text = typeof note === 'string' ? note : ''
  if (text.includes('ไม่มี New Trigger')) {
    const move = /เกณฑ์ movement ขั้นต่ำ ([0-9]+(?:\.[0-9]+)?)%/.exec(text)?.[1]
    return move
      ? `ถือต่อ · ราคายังไม่ห่างจากไม้ล่าสุดพอ (ต้องห่าง ≥ ${move}%)`
      : 'ถือต่อ · ราคายังไม่ห่างจากไม้ล่าสุดพอ'
  }
  if (text.includes('anti-loop 4 ชั่วโมง')) return 'ถือต่อ · เพิ่งบันทึกซื้อไม่ถึง 4 ชม.'
  if (text.includes('เพดาน concentration')) return 'ถือต่อ · สัดส่วนหุ้นนี้เต็มเพดานแล้ว'
  if (/ตรวจเวลา Auto Sync|อยู่ข้างหน้าเวลาระบบ|ข้อมูล Position\/Technical|คำนวณน้ำหนักหุ้น|ข้อมูลราคาไม่ครบ/.test(text)) {
    return 'ถือต่อ · ข้อมูลตรวจซื้อซ้ำไม่ครบ จึงพักไว้ก่อน'
  }
  return 'ถือต่อ · ด่านกันซื้อซ้ำยังไม่ปลดล็อก (ดูเหตุผล)'
}

export interface BuyLevelTier {
  price: number
  source: WatchLevelSource
  // สัดส่วนที่ต่ำกว่าราคาตอนวิเคราะห์ (0.06 = 6%)
  dropPct: number
}

export interface BuyLevels {
  // แนวรับที่อยู่ต่ำกว่าราคาไม่ถึง 1 ATR — บอกในบรรทัดระดับ 1 ไม่นับเป็นระดับ 2
  nearSupport: { price: number; dropPct: number } | null
  // ระดับ 2 และ 3 (เท่าที่มี) แต่ละระดับต่ำกว่าระดับก่อนหน้าอย่างน้อย 1 ATR และอยู่ในเพดาน 4 ATR / 15% จากราคา
  tiers: BuyLevelTier[]
  // ต่ำกว่าระดับล่างสุดที่แสดงอีก 1 ATR — ต่ำกว่านี้ถือว่าแผนใช้ไม่ได้ (null = ไม่มีระดับให้อ้างอิง)
  floor: { price: number; dropPct: number } | null
}

const MAX_BUY_TIERS = 2

export function pickBuyLevels(
  technical: Partial<Pick<TechnicalSnapshot, 'support' | 'ema50' | 'ema100' | 'atr14'>> | null | undefined,
  price: number | null,
): BuyLevels | null {
  const px = positive(price)
  const atr = positive(technical?.atr14)
  if (px === null || atr === null || !technical) return null
  const round2 = (value: number) => Math.round(value * 100) / 100
  const round4 = (value: number) => Math.round(value * 10000) / 10000
  const support = positive(technical.support)
  let nearSupport: BuyLevels['nearSupport'] = null
  if (support !== null && support < px && px - support < atr * WATCH_LEVEL_MIN_ATR - 1e-9) {
    nearSupport = { price: round2(support), dropPct: round4((px - support) / px) }
  }
  const maxDrop = Math.min(atr * WATCH_LEVEL_MAX_ATR, px * (WATCH_LEVEL_MAX_PCT / 100))
  const candidates = (['SUPPORT', 'EMA50', 'EMA100'] as const)
    .map(source => ({
      source,
      price: positive(source === 'SUPPORT' ? technical.support : source === 'EMA50' ? technical.ema50 : technical.ema100),
    }))
    .filter((c): c is { source: WatchLevelSource; price: number } => c.price !== null && c.price < px && px - c.price <= maxDrop + 1e-9)
    .sort((a, b) => b.price - a.price)
  const picked: Array<{ source: WatchLevelSource; price: number }> = []
  for (const candidate of candidates) {
    const previous = picked.length > 0 ? picked[picked.length - 1] : null
    const reference = previous ? previous.price : px
    if (reference - candidate.price >= atr * WATCH_LEVEL_MIN_ATR - 1e-9) {
      if (picked.length < MAX_BUY_TIERS) picked.push(candidate)
      continue
    }
    // อยู่ใกล้ระดับก่อนหน้าไม่ถึง 1 ATR: ถ้าเป็นแนวรับและอยู่ห่างไม่เกิน 0.5 ATR ให้ใช้แนวรับแทน EMA (เหมือนกติการะดับสังเกต)
    if (previous && previous.source !== 'SUPPORT' && candidate.source === 'SUPPORT' && previous.price - candidate.price <= atr * WATCH_LEVEL_EMA_NEAR_SUPPORT_ATR + 1e-9) {
      picked[picked.length - 1] = candidate
    }
  }
  const tiers: BuyLevelTier[] = picked.map(level => ({ price: round2(level.price), source: level.source, dropPct: round4((px - level.price) / px) }))
  const lowest = picked.length > 0 ? picked[picked.length - 1].price : nearSupport ? nearSupport.price : null
  const floorPrice = lowest !== null ? lowest - atr * WATCH_LEVEL_MIN_ATR : null
  const floor = floorPrice !== null && floorPrice > 0 ? { price: round2(floorPrice), dropPct: round4((px - floorPrice) / px) } : null
  return { nearSupport, tiers, floor }
}

export function pickRiskPct(
  technical: Partial<Pick<TechnicalSnapshot, 'atr14'>> | null | undefined,
  price: number | null,
): number | null {
  return pickTradeRisk(technical, price, 1)?.movePct ?? null
}

export interface ChaseLimit {
  // สัดส่วนที่ราคาสดขยับขึ้นจากราคาตอนวิเคราะห์ (0.024 = 2.4%)
  movePct: number
  // ราคาตอนวิเคราะห์ × (1 + movePct) ปัดเป็นเซนต์ — ตัวบอกว่าขยับเกินแล้ว ไม่ใช่ราคาที่ซื้อได้ถึง
  price: number
}

export function pickChaseLimit(
  technical: Partial<Pick<TechnicalSnapshot, 'atr14'>> | null | undefined,
  price: number | null,
): ChaseLimit | null {
  const px = positive(price)
  const atr = positive(technical?.atr14)
  if (px === null || atr === null) return null
  const movePct = Math.max(CHASE_MIN_MOVE_PCT, CHASE_ATR_MULTIPLIER * (atr / px))
  return { movePct: Math.round(movePct * 10000) / 10000, price: Math.round(px * (1 + movePct) * 100) / 100 }
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export function pickWatchLevel(
  technical: Partial<Pick<TechnicalSnapshot, 'support' | 'ema50' | 'ema100' | 'atr14'>> | null | undefined,
  price: number | null,
): WatchLevel | null {
  const px = positive(price)
  const atr = positive(technical?.atr14)
  if (px === null || atr === null || !technical) return null
  const minGap = atr * WATCH_LEVEL_MIN_ATR
  const eligible = (['SUPPORT', 'EMA50', 'EMA100'] as const)
    .map(source => ({
      source,
      price: positive(source === 'SUPPORT' ? technical.support : source === 'EMA50' ? technical.ema50 : technical.ema100),
    }))
    .filter((c): c is { source: WatchLevelSource; price: number } => c.price !== null && px - c.price >= minGap - 1e-9)
  if (!eligible.length) return null
  let chosen = eligible.reduce((best, c) => (c.price > best.price ? c : best))
  if (chosen.source !== 'SUPPORT') {
    const support = eligible.find(c => c.source === 'SUPPORT')
    if (support && Math.abs(chosen.price - support.price) <= atr * WATCH_LEVEL_EMA_NEAR_SUPPORT_ATR + 1e-9) chosen = support
  }
  const distance = px - chosen.price
  const distanceAtr = distance / atr
  const distancePct = (distance / px) * 100
  if (distanceAtr > WATCH_LEVEL_MAX_ATR + 1e-9 || distancePct > WATCH_LEVEL_MAX_PCT + 1e-9) return null
  return { price: Math.round(chosen.price * 100) / 100, source: chosen.source, distanceAtr: Math.round(distanceAtr * 100) / 100, distancePct: Math.round(distancePct * 100) / 100 }
}

export type WatchLevelFreshness = 'FRESH' | 'MAYBE_OLD' | 'EXPIRED'

// อายุผลวิเคราะห์ -> แสดงปกติ / ป้ายอาจเก่า / ซ่อน (เวลาอ่านไม่ได้หรือเป็นอนาคต = ซ่อน ไม่เดา)
export function watchLevelFreshness(analysedAt: string | null | undefined, nowMs: number): WatchLevelFreshness {
  const at = analysedAt ? Date.parse(analysedAt) : NaN
  if (!Number.isFinite(at) || !Number.isFinite(nowMs) || at > nowMs + 5 * 60 * 1000) return 'EXPIRED'
  const hours = (nowMs - at) / 3_600_000
  if (hours >= WATCH_LEVEL_EXPIRED_HOURS) return 'EXPIRED'
  return hours >= WATCH_LEVEL_MAYBE_OLD_HOURS ? 'MAYBE_OLD' : 'FRESH'
}

// v1.41.81: กติกาเดียวสำหรับทุกหน้า — ผลวิเคราะห์ที่คำสั่งสุทธิเป็น HOLD เพราะด่าน BUY_CASH ปรับจาก BUY (เงินไม่พอไม้ขั้นต่ำ)
function findBuyCashStep(steps: DecisionTraceStep[]): DecisionTraceStep | undefined {
  return steps.find(step => step?.guard === 'BUY_CASH')
}

export function isAwaitCashHold(result: DetailedAnalysisResult | null | undefined): boolean {
  if (!result || result.error || result.recommendation?.action !== 'HOLD') return false
  const steps = result.decisionTrace?.steps
  return Array.isArray(steps) && findBuyCashStep(steps) !== undefined
}

// เงินที่พร้อมใช้ ณ ด่าน BUY_CASH อยู่ในข้อความ note ("เงินสดใน Dime ที่พร้อมใช้ $14.21 ...") — ไม่มีให้ใช้งบจากเช็กลิสต์แทน
const NOTE_CASH_PATTERN = /\$(\d[\d,]*(?:\.\d+)?)/

function awaitCashInfo(
  result: DetailedAnalysisResult,
  steps: DecisionTraceStep[],
  price: number | null,
  heldShares: number | null,
): ActionPlanRow['awaitCash'] {
  const cashStep = findBuyCashStep(steps)
  if (!cashStep) return null
  const noteMatch = typeof cashStep.note === 'string' ? NOTE_CASH_PATTERN.exec(cashStep.note) : null
  const fromNote = noteMatch ? Number(noteMatch[1].replace(/,/g, '')) : NaN
  const fromCheck = result.buyRuleCheck?.buyingPower
  const availableUsd = Number.isFinite(fromNote)
    ? round2(fromNote)
    : typeof fromCheck === 'number' && Number.isFinite(fromCheck) ? round2(Math.max(0, fromCheck)) : null
  const minBuyUsd = price !== null && heldShares !== null && heldShares > 0
    ? round2(price * heldShares * MIN_BUY_STEP_PCT / 100)
    : null
  const shortfallUsd = minBuyUsd !== null && availableUsd !== null ? round2(Math.max(0, minBuyUsd - availableUsd)) : null
  return { minBuyUsd, availableUsd, shortfallUsd }
}

// ข้อความเงื่อนไข BUY ที่เข้า (เรียงตามลำดับใน prompt) — เกณฑ์อ่านจากเช็กลิสต์ที่บันทึกไว้ ไม่ฮาร์ดโค้ดซ้ำ
export function describeMetBuyConditions(check: BuyRuleCheck): string[] {
  const met: string[] = []
  const c = check.conditions ?? { uptrend: false, rsiBelowMax: false, nearSupport: false }
  if (c.uptrend === true) met.push('แนวโน้ม UPTREND')
  if (c.rsiBelowMax === true && typeof check.rsi === 'number') met.push(`RSI รายวัน ${check.rsi} < ${check.rsiMax}`)
  if (c.nearSupport === true && typeof check.support === 'number') met.push(`ราคาใกล้แนวรับ $${check.support} (ระบบตีความว่าไม่เกิน +${check.nearSupportPct}%)`)
  return met
}

function holdDespiteBuyRule(result: DetailedAnalysisResult): ActionPlanRow['holdDespiteBuyRule'] {
  const check = result.buyRuleCheck
  if (result.recommendation.action !== 'HOLD' || !check || check.eligible !== true) return null
  const met = describeMetBuyConditions(check)
  if (!met.length) return null
  return {
    met,
    buyingPower: typeof check.buyingPower === 'number' && Number.isFinite(check.buyingPower) ? check.buyingPower : 0,
    holdReason: typeof result.holdReason === 'string' ? result.holdReason.replace(/\s+/g, ' ').trim().slice(0, REASON_MAX_CHARS) : '',
  }
}

export function buildActionRow(
  symbol: string,
  result: DetailedAnalysisResult | undefined,
  analysisDate: string | null,
  stale: boolean,
  heldShares: number | null = null,
): ActionPlanRow {
  if (!result || result.error || !result.recommendation) return { ...emptyRow(symbol, stale), analysisDate }

  const action = result.recommendation.action
  const group = groupOf(action)
  const price = validPrice(result.usedPrice)
  const planText = (action === 'BUY' ? result.recommendation.buyConditions : action === 'HOLD' ? '' : result.recommendation.sellConditions) ?? ''
  const base: ActionPlanRow = {
    ...emptyRow(symbol, stale),
    group,
    action,
    label: action === 'HOLD' ? PLAN_GROUP_LABEL.HOLD : PLAN_GROUP_LABEL[group],
    price,
    analysedAt: result.analysedAt ?? null,
    analysisDate,
    mode: result.analysisMode ?? null,
    reason: compactReason(result.summary),
    planText: typeof planText === 'string' ? planText : '',
    aiProposedAction: result.decisionTrace?.aiProposedAction ?? null,
    guardSteps: Array.isArray(result.decisionTrace?.steps) ? result.decisionTrace.steps : [],
    earningsDate: typeof result.earnings?.date === 'string' ? result.earnings.date : null,
    earningsUnknown: result.earningsStatus === 'unknown',
    fundamentalFlags: Array.isArray(result.fundamentalFlags?.warnings) && Array.isArray(result.fundamentalFlags.missing) ? result.fundamentalFlags : null,
    holdDespiteBuyRule: holdDespiteBuyRule(result),
    // v1.43.8: เฉพาะการ์ดช้อนเพิ่ม (BUY) และรอเงิน (AWAIT_CASH ด้านล่าง) ส่วนถือต่อ/ขายไม่แสดง
    watchLevel: action === 'BUY' ? pickWatchLevel(result.technical, price) : null,
    // v1.43.9: เฉพาะการ์ดช้อนเพิ่ม (BUY) — รอเงิน/ถือต่อ/ขายไม่แสดง
    chaseLimit: action === 'BUY' ? pickChaseLimit(result.technical, price) : null,
    // v1.44.0: ระดับ 2/3 และความเสี่ยง % ของการ์ดช้อนเพิ่ม (รอเงินใส่ในสาขาด้านล่าง)
    buyLevels: action === 'BUY' ? pickBuyLevels(result.technical, price) : null,
    riskPct: action === 'BUY' ? pickRiskPct(result.technical, price) : null,
    trend: typeof result.technical?.trend === 'string' ? result.technical.trend : null,
  }
  if (action === 'HOLD') {
    const awaitCash = awaitCashInfo(result, base.guardSteps, price, heldShares)
    return awaitCash
      ? {
        ...base,
        group: 'AWAIT_CASH',
        label: PLAN_GROUP_LABEL.AWAIT_CASH,
        awaitCash,
        watchLevel: pickWatchLevel(result.technical, price),
        // v1.44.0: หน้าจอแสดงการ์ดนี้เป็น "ช้อนเพิ่ม" ไม่มีตัวเงิน จึงต้องมีระดับและเกณฑ์ไล่ราคาเหมือนการ์ดช้อนเพิ่ม
        chaseLimit: pickChaseLimit(result.technical, price),
        buyLevels: pickBuyLevels(result.technical, price),
        riskPct: pickRiskPct(result.technical, price),
      }
      : base
  }

  // ตัวเลขเชิงโครงสร้างใช้ได้เมื่อตรงกับ action สุดท้าย (guard ที่เปลี่ยน action จะล้างฟิลด์นี้ แต่ตรวจซ้ำอีกชั้น)
  const sizing = result.sizing
  if (sizing && sizing.action === action && Number.isFinite(sizing.shares) && sizing.shares >= MIN_PLAN_SHARES) {
    const sizingPrice = validPrice(sizing.price) ?? price
    return {
      ...base,
      label: sizing.label,
      pct: sizing.pct,
      shares: sizing.shares,
      price: sizingPrice,
      usd: typeof sizing.usd === 'number' && Number.isFinite(sizing.usd) ? sizing.usd : sizingPrice === null ? null : round2(sizing.shares * sizingPrice),
      numbersSource: 'structured',
      tradeRisk: action === 'BUY' ? pickTradeRisk(result.technical, sizingPrice, sizing.shares) : null,
      topUpUsd: action === 'BUY' && typeof sizing.topUpUsd === 'number' && Number.isFinite(sizing.topUpUsd) && sizing.topUpUsd > 0
        ? round2(sizing.topUpUsd)
        : null,
    }
  }

  // ผลเก่า (ก่อน v1.41.51): อ่านจำนวนหุ้นจากข้อความแผนเดิม และคำนวณ USD จากราคา ณ ตอนวิเคราะห์
  const parsedText = parsePlanText(planText)
  const parsed = parsedText && ALLOWED_PLAN_LABELS[action].includes(parsedText.label) ? parsedText : null
  if (parsed) {
    return {
      ...base,
      label: parsed.label,
      pct: parsed.pct,
      shares: parsed.shares,
      usd: price === null ? null : round2(parsed.shares * price),
      numbersSource: 'text',
      tradeRisk: action === 'BUY' ? pickTradeRisk(result.technical, price, parsed.shares) : null,
    }
  }
  return base
}

export function buildActionPlan(input: ActionPlanInput): { rows: ActionPlanRow[]; totals: ActionPlanTotals } {
  const analyses = input.analyses ?? {}
  const bySymbol = new Map<string, { result: DetailedAnalysisResult; date: string | null }>()
  for (const [symbol, result] of Object.entries(analyses)) {
    bySymbol.set(symbol.toUpperCase(), { result, date: input.analysisDates?.[symbol] ?? null })
  }
  const stale = new Set((input.staleSymbols ?? []).map(symbol => symbol.toUpperCase()))
  const symbols = (input.heldSymbols && input.heldSymbols.length > 0 ? input.heldSymbols : [...bySymbol.keys()])
    .map(symbol => symbol.toUpperCase())
  const unique = [...new Set(symbols)]

  const rows = unique.map(symbol => {
    const entry = bySymbol.get(symbol)
    const shares = input.heldShares?.[symbol]
    return buildActionRow(symbol, entry?.result, entry?.date ?? null, stale.has(symbol), typeof shares === 'number' && Number.isFinite(shares) ? shares : null)
  })

  rows.sort((a, b) => {
    const byGroup = PLAN_GROUP_ORDER.indexOf(a.group) - PLAN_GROUP_ORDER.indexOf(b.group)
    if (byGroup !== 0) return byGroup
    const byUsd = (b.usd ?? -1) - (a.usd ?? -1)
    return byUsd !== 0 ? byUsd : a.symbol.localeCompare(b.symbol)
  })

  const totals: ActionPlanTotals = {
    counts: { SELL_ALL: 0, SELL_PARTIAL: 0, BUY: 0, AWAIT_CASH: 0, HOLD: 0, NO_RESULT: 0 },
    buyUsd: 0,
    sellUsd: 0,
    missingNumbers: 0,
    latestAnalysedAt: null,
    topUpUsd: 0,
  }
  let latestMs = -Infinity
  for (const row of rows) {
    totals.counts[row.group]++
    if (row.group === 'BUY' || row.group === 'SELL_PARTIAL' || row.group === 'SELL_ALL') {
      if (row.usd === null) totals.missingNumbers++
      else if (row.group === 'BUY') totals.buyUsd = round2(totals.buyUsd + row.usd)
      else totals.sellUsd = round2(totals.sellUsd + row.usd)
      if (row.group === 'BUY' && row.topUpUsd !== null) totals.topUpUsd = round2(totals.topUpUsd + row.topUpUsd)
    }
    const ms = row.analysedAt ? Date.parse(row.analysedAt) : NaN
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms
      totals.latestAnalysedAt = row.analysedAt
    }
  }
  return { rows, totals }
}

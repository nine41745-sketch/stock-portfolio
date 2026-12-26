import type { PeKind } from '@/lib/pe-kind'

export interface Holding {
  id: string
  user_id: string
  symbol: string
  shares: number
  cost_basis: number | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface HoldingWithPrice extends Holding {
  current_price: number | null
  market_value: number | null
  total_cost: number | null
  pnl: number | null
  pnl_pct: number | null
  dayChange?: number | null
  pe?: number | null
  peKind?: PeKind | null
  week52High?: number | null
  week52Low?: number | null
  // v1.47.0: ใช้คำนวณป้ายเตือนเท่านั้น ห้ามใส่ใน prompt
  fundamentals?: FundamentalMetrics | null
}

// ค่า 12 เดือนล่าสุดจาก Finnhub (null = ไม่มีข้อมูล)
export interface FundamentalMetrics {
  grossMarginPct: number | null
  // กระแสเงินสดอิสระต่อหุ้น สกุลเดียวกับงบของบริษัท
  fcfPerShare: number | null
  revenueGrowthPct: number | null
}

export type FundamentalFlagId = 'GROSS_MARGIN' | 'FREE_CASH_FLOW' | 'DROP_20D'

export interface FundamentalFlags extends FundamentalMetrics {
  warnings: FundamentalFlagId[]
  // เกณฑ์ที่ตรวจไม่ได้เพราะไม่มีข้อมูล (ไม่ได้แปลว่าผ่าน)
  missing: FundamentalFlagId[]
  // ธุรกิจการเงิน: ไม่ใช้เกณฑ์มาร์จินขั้นต้นและกระแสเงินสดอิสระ
  financial: boolean
  return20dPct: number | null
}

export interface FinnhubQuote {
  c: number
  h: number
  l: number
  o: number
  pc: number
  dp: number
  t: number
}

export interface NewsItem {
  symbol: string
  headline: string
  headlineTh: string
  source: string
  datetime: number
  url: string
  impact: 'NEGATIVE' | 'POSITIVE' | 'NEUTRAL' | 'LOW'
}

export interface TechnicalSnapshot {
  ema50: number | null
  ema100: number | null
  ema200: number | null
  rsi14: number | null
  atr14?: number | null
  scannerSupport?: number | null
  scannerResistance?: number | null
  scannerVolumeRatio?: number | null
  // RSI(14) รายสัปดาห์ — เพิ่มเข้ามาคู่กับ rsi14 (รายวัน) ให้เห็นภาพ momentum ทั้งระยะสั้นและระยะยาว
  weeklyRsi14: number | null
  macd: { macd: number | null; signal: number | null; histogram: number | null }
  bollinger: { upper: number | null; middle: number | null; lower: number | null }
  trend: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS' | 'UNKNOWN'
  lastClose: number | null
  support: number | null
  resistance: number | null
  volumeRatio: number | null
  // Stored by the analysis routes together with the rest of the indicators (TechnicalIndicators); older rows may lack them.
  week52High?: number | null
  week52Low?: number | null
  // v1.41.56: newest daily bar time and how many US sessions it was behind when computed (measured only; older rows may lack them).
  lastBarAt?: string | null
  barLagSessions?: number | null
  dataSource?: string | null
  droppedLatestBarAt?: string | null
  return20dPct?: number | null
}

export interface EarningsInfo {
  date: string
  daysUntil: number
  hour: string | null
}

// ผลวิเคราะห์เชิงลึกแบบสถาบันการเงิน — เทคนิคัล + ข่าว + ความเสี่ยง/โอกาส + แผนเทรด
export interface DetailedAnalysisResult {
  symbol: string
  disclaimer: string
  technicalSummary: string
  newsImpact: string[]
  risksAndOpportunities: {
    caution: string
    opportunity: string
  }
  recommendation: {
    action: 'BUY' | 'HOLD' | 'SELL_PARTIAL' | 'SELL_ALL'
    buyConditions: string
    sellConditions: string
  }
  risks: string[]
  summary: string
  analysedAt: string
  // sector/business ใช้กับ Donut chart แยกตาม sector
  sector?: string
  business?: string
  // metadata แหล่งข้อมูลจริงที่ใช้วิเคราะห์ (โชว์ให้ user เห็นว่าไม่ใช่ AI เดาเอง)
  technical: TechnicalSnapshot
  usedPrice: number | null
  usedNews: Array<{ headline: string; headlineTh?: string; impact: string }>
  // ระบุเมื่อวิเคราะห์ไม่สำเร็จจริงๆ (เช่น Groq เกินโควต้ารายวัน) — UI ต้องแยกแสดงจากผลวิเคราะห์จริง
  error?: 'RATE_LIMIT' | 'FAILED'
  // วันประกาศงบที่ใกล้ที่สุด (ถ้ามีข้อมูล) — ใช้เตือนความเสี่ยงก่อนสัญญาณเทคนิคัลจะไม่มีความหมาย
  earnings?: EarningsInfo | null
  // v1.45.2: 'none' = ตรวจแล้วไม่พบใน 60 วัน, 'unknown' = โหลดไม่สำเร็จ (ห้ามอ่านเป็นไม่มีงบ) — optional เพราะผลเก่าไม่มี
  earningsStatus?: 'found' | 'none' | 'unknown'
  // โมเดล Groq ที่ตอบสำเร็จจริง — โชว์บน UI เพื่อความโปร่งใส (คุณภาพต่างกันระหว่างโมเดลหลัก/สำรอง)
  usedModel?: string
  // v1.12.0 (Deterministic SELL_ALL Safeguard, hardened): structured evidence ที่ AI ต้องส่งมาคู่กับ
  // action — ระบบฝั่ง server (lib/groq.ts) ตรวจสอบฟิลด์เหล่านี้ก่อนยอมให้ SELL_ALL แสดงผลจริง โดยยึด
  // sellAllEvidenceTypes (enum อยู่ใน allowlist เท่านั้น ไม่มีเทคนิคัล/P&L/macro) เป็นตัวตัดสินหลัก
  // sellAllEvidence (free-text) เป็นแค่คำอธิบายประกอบ ไม่ใช้ตัดสินอนุมัติ ถ้าไม่ผ่านจะ downgrade action
  // อัตโนมัติ (ดู lib/groq.ts) ฟิลด์เหล่านี้เป็น optional/diagnostic ไม่บังคับ UI ต้องแสดงผล
  thesisBroken?: boolean
  sellAllEvidenceTypes?: string[]
  sellAllEvidence?: string[]
  analysisMode?: 'DAILY_POST_CLOSE' | 'PREMARKET_TRIGGER' | 'MANUAL'
  priceSource?: 'Finnhub' | 'Yahoo Finance' | 'Yahoo Finance Pre-Market'
  triggerReasons?: string[]
  baselineAction?: 'BUY' | 'HOLD' | 'SELL_PARTIAL' | 'SELL_ALL'
  baselineAnalysedAt?: string
  // v1.41.48 (decision trace): action ที่ AI เสนอก่อนผ่าน guard และ guard แต่ละตัวที่เปลี่ยน action
  // เพื่อให้ผู้ใช้แยกได้ว่า "AI เสนออะไร" กับ "ระบบอนุญาตอะไร" — optional เพราะผลเก่าไม่มีฟิลด์นี้
  decisionTrace?: DecisionTrace
  // v1.41.51 (daily actions): ตัวเลขแผนซื้อ/ขายที่ position sizing คำนวณแบบ deterministic อยู่แล้ว เก็บเป็นฟิลด์
  // (เดิมมีแค่ข้อความใน buyConditions/sellConditions) — optional เพราะผลเก่าไม่มี และไม่มีเมื่อ action = HOLD
  sizing?: ActionSizing
  // v1.41.59: เช็กลิสต์เงื่อนไข BUY ตามกฎใน prompt ที่ระบบคำนวณเอง (ไม่ผ่าน AI และไม่เปลี่ยน action) — optional เพราะผลเก่าไม่มี
  buyRuleCheck?: BuyRuleCheck
  // v1.47.0: ป้ายเตือนจากงบและราคาที่ลงแรง (ไม่ผ่าน AI และไม่เปลี่ยน action) — optional เพราะผลเก่าไม่มี
  fundamentalFlags?: FundamentalFlags
  // v1.46.0: ไม่ใช่ผลวิเคราะห์ — รอบก่อนตลาดเปิดพบราคาเปลี่ยนแรงผิดปกติ (อาจแตกพาร์หรือข่าวใหญ่) หน้าจอต้องซ่อนผลและขึ้นป้ายแทน
  priceJump?: { before: number; after: number }
  // v1.41.59: เหตุผลที่ AI ไม่เลือก BUY เมื่อตอบ HOLD (ข้อความจาก AI ไม่ใช่ข้อเท็จจริงที่ระบบตรวจแล้ว)
  holdReason?: string
}

export interface BuyRuleCheck {
  // เงื่อนไขซื้อ (เข้าข้อใดข้อหนึ่ง)
  conditions: { uptrend: boolean; rsiBelowMax: boolean; nearSupport: boolean }
  // ตัวบล็อกที่ระบบตรวจได้เอง (ข่าวลบรุนแรงตรวจไม่ได้ เป็นส่วนที่ AI ตัดสิน)
  blockers: { earningsSoon: boolean; sellPartialRule: boolean }
  // เข้าเงื่อนไขอย่างน้อย 1 ข้อ และไม่มีตัวบล็อกที่ตรวจได้
  eligible: boolean
  rsi: number | null
  price: number | null
  support: number | null
  // เกณฑ์ที่ใช้ตอนคำนวณ (เก็บไว้กับผล เผื่อเกณฑ์เปลี่ยนภายหลัง)
  rsiMax: number
  nearSupportPct: number
  // งบซื้อ (เงินสด DIME + เงินในธนาคาร) ณ ตอนวิเคราะห์
  buyingPower: number
}

export type AnalysisAction = 'BUY' | 'HOLD' | 'SELL_PARTIAL' | 'SELL_ALL'

export interface ActionSizing {
  // ต้องตรงกับ recommendation.action ถึงจะใช้ (guard ที่เปลี่ยน action เป็น HOLD ล้างฟิลด์นี้)
  action: 'BUY' | 'SELL_PARTIAL' | 'SELL_ALL'
  label: 'ช้อนเพิ่ม' | 'ขายทำกำไร' | 'ลดพอร์ต' | 'ขายทั้งหมด'
  // % ของจำนวนหุ้นที่ถืออยู่ ณ ตอนวิเคราะห์
  pct: number
  shares: number
  // ราคา ณ ตอนวิเคราะห์ (null = ไม่มีราคา จึงไม่มี usd)
  price: number | null
  usd: number | null
  // v1.43.0: ส่วนของ usd ที่ต้องเติมเงินเข้า Dime ก่อนซื้อ (จากงบเติมเงินรายเดือน; ไม่มี = เงินใน Dime พอ)
  topUpUsd?: number
}

export type DecisionGuardId =
  | 'SELL_ALL_EVIDENCE'
  | 'BUY_CASH'
  | 'BUY_CAPACITY'
  | 'BUY_CAPACITY_UNKNOWN'
  | 'EXECUTION_GUARD'
  | 'SCALE_IN_GUARD'
  | 'EARNINGS_SOON'

export interface DecisionTraceStep {
  guard: DecisionGuardId
  from: AnalysisAction
  to: AnalysisAction
  note: string
}

export interface DecisionTrace {
  aiProposedAction: AnalysisAction
  steps: DecisionTraceStep[]
}

export interface HoldingFormData {
  symbol: string
  shares: string
  cost_basis: string
  notes: string
}

import { DetailedAnalysisResult, EarningsInfo, HoldingWithPrice, NewsItem, TechnicalSnapshot } from '@/types'
import { getStockMeta } from './stock-meta'
import { appendDecisionStep, withAiProposedAction } from './analysis-execution-guard'
import { sanitizeUntrustedText, UNTRUSTED_NEWS_RULE } from './untrusted-text'

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'
const GROQ_MODEL = 'openai/gpt-oss-120b'
const GROQ_FALLBACK_MODEL = 'openai/gpt-oss-20b'

const VALID_ACTIONS = ['BUY', 'HOLD', 'SELL_PARTIAL', 'SELL_ALL'] as const
const VALID_NEWS_IMPACTS = ['NEGATIVE', 'POSITIVE', 'NEUTRAL', 'LOW'] as const
const ALLOWED_SELL_ALL_EVIDENCE_TYPES = [
  'FUNDAMENTAL_DETERIORATION',
  'FRAUD_GOVERNANCE',
  'SOLVENCY_LIQUIDITY',
  'STRUCTURAL_COMPETITIVE_LOSS',
  'SEVERE_REGULATORY_LEGAL',
  'BUSINESS_MODEL_IMPAIRMENT',
  'OTHER_PERMANENT_IMPAIRMENT',
] as const

type AnalysisAction = DetailedAnalysisResult['recommendation']['action']
type AnalysisError = NonNullable<DetailedAnalysisResult['error']>
type NewsImpact = NewsItem['impact']

export interface PortfolioBatchHoldingInput {
  holding: HoldingWithPrice
  technical: TechnicalSnapshot
  earnings: EarningsInfo | null
  earningsStatus?: DetailedAnalysisResult['earningsStatus']
  news: NewsItem[]
  context?: {
    mode: 'DAILY_POST_CLOSE' | 'PREMARKET_TRIGGER'
    triggerReasons?: string[]
    baselineAction?: AnalysisAction
    baselineSummary?: string
    baselineAnalysedAt?: string
    priceSource?: 'Finnhub' | 'Yahoo Finance' | 'Yahoo Finance Pre-Market'
  }
}

export interface PortfolioBatchOutcome {
  results: Record<string, DetailedAnalysisResult>
  error: AnalysisError | null
  usedModel: string | null
  message?: string
}

interface GroqBatchCallResult {
  text: string
  rateLimited: boolean
  usedModel: string | null
}

interface BatchAIItem {
  symbol?: unknown
  action?: unknown
  thesisBroken?: unknown
  sellAllEvidenceTypes?: unknown
  sellAllEvidence?: unknown
  summary?: unknown
  buyConditions?: unknown
  sellConditions?: unknown
  holdReason?: unknown
  newsImpact?: unknown
  caution?: unknown
  opportunity?: unknown
  risks?: unknown
  news?: unknown
}

function safeNumber(value: number | null | undefined, digits = 2): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : null
}

function trimText(value: unknown, maxChars: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxChars) : ''
}

function stringArray(value: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, maxItems)
    .map(item => item.trim().slice(0, maxChars))
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

// v1.13.1: Groq อาจคืน JSON ก้อนใหญ่ที่มี comma/bracket ท้ายก้อนเสีย แต่ object ของหุ้นก่อนหน้า
// สมบูรณ์แล้ว เราจึงสแกน balanced {...} ทุกระดับและ parse เฉพาะ object ที่สมบูรณ์แทนการทิ้งทั้ง batch.
function extractBalancedObjects(text: string): string[] {
  const starts: number[] = []
  const candidates: string[] = []
  let inString = false
  let escaped = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }

    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      starts.push(i)
    } else if (ch === '}' && starts.length) {
      const start = starts.pop()!
      candidates.push(text.slice(start, i + 1))
    }
  }

  return candidates
}

function normalizeBatchItem(value: unknown): BatchAIItem | null {
  const obj = asRecord(value)
  if (!obj) return null

  // รองรับทั้ง compact schema v1.13.1 และ verbose schema v1.13.0 เพื่อให้ parser backward-tolerant.
  const symbol = obj.s ?? obj.symbol
  const action = obj.a ?? obj.action
  if (typeof symbol !== 'string' || typeof action !== 'string') return null

  return {
    symbol,
    action,
    thesisBroken: obj.tb ?? obj.thesisBroken,
    sellAllEvidenceTypes: obj.et ?? obj.sellAllEvidenceTypes,
    sellAllEvidence: obj.ev ?? obj.sellAllEvidence,
    summary: obj.sm ?? obj.summary,
    buyConditions: obj.bc ?? obj.buyConditions,
    sellConditions: obj.sc ?? obj.sellConditions,
    holdReason: obj.hr ?? obj.holdReason,
    newsImpact: obj.ni ?? obj.newsImpact,
    caution: obj.c ?? obj.caution,
    opportunity: obj.o ?? obj.opportunity,
    risks: obj.r ?? obj.risks,
    news: obj.n ?? obj.news,
  }
}

function parseBatchItems(text: string): BatchAIItem[] {
  const found: BatchAIItem[] = []

  // Fast path: เผื่อโมเดลยังตอบ wrapper แบบ v1.13.0 และ JSON สมบูรณ์.
  try {
    const parsed = JSON.parse(text.trim())
    const root = asRecord(parsed)
    if (root && Array.isArray(root.analyses)) {
      for (const item of root.analyses) {
        const normalized = normalizeBatchItem(item)
        if (normalized) found.push(normalized)
      }
    } else {
      const normalized = normalizeBatchItem(parsed)
      if (normalized) found.push(normalized)
    }
  } catch {
    // ใช้ recovery path ด้านล่าง
  }

  // Recovery path: รองรับ JSONL, code fence, pretty JSON และ outer array/object ที่ถูกตัด/เสียท้ายก้อน.
  for (const candidate of extractBalancedObjects(text)) {
    try {
      const parsed = JSON.parse(candidate)
      const root = asRecord(parsed)
      if (root && Array.isArray(root.analyses)) {
        for (const item of root.analyses) {
          const normalized = normalizeBatchItem(item)
          if (normalized) found.push(normalized)
        }
      } else {
        const normalized = normalizeBatchItem(parsed)
        if (normalized) found.push(normalized)
      }
    } catch {
      // candidate ไม่สมบูรณ์จริง ให้ข้ามเฉพาะ candidate นี้ ไม่ทิ้งผลหุ้นอื่น
    }
  }

  const deduped = new Map<string, BatchAIItem>()
  for (const item of found) {
    const symbol = typeof item.symbol === 'string' ? item.symbol.toUpperCase().trim() : ''
    if (symbol && !deduped.has(symbol)) deduped.set(symbol, item)
  }
  return Array.from(deduped.values())
}

function technicalSummary(holding: HoldingWithPrice, technical: TechnicalSnapshot): string {
  const parts = [
    `ราคา ${holding.current_price != null ? `$${holding.current_price.toFixed(2)}` : 'N/A'}`,
    `แนวโน้ม ${technical.trend}`,
    technical.ema50 != null ? `EMA50 $${technical.ema50}` : null,
    technical.ema100 != null ? `EMA100 $${technical.ema100}` : null,
    technical.ema200 != null ? `EMA200 $${technical.ema200}` : null,
    technical.rsi14 != null ? `RSI Day ${technical.rsi14}` : null,
    technical.weeklyRsi14 != null ? `RSI Week ${technical.weeklyRsi14}` : null,
    technical.macd.histogram != null ? `MACD Hist ${technical.macd.histogram}` : null,
    technical.support != null ? `แนวรับ $${technical.support}` : null,
    technical.resistance != null ? `แนวต้าน $${technical.resistance}` : null,
    technical.bollinger.lower != null && technical.bollinger.upper != null
      ? `BB $${technical.bollinger.lower}/$${technical.bollinger.upper}`
      : null,
    technical.volumeRatio != null ? `Volume ${technical.volumeRatio}x` : null,
  ].filter(Boolean)
  return parts.join(' | ')
}

function compactInput(
  input: PortfolioBatchHoldingInput,
  totalPortfolioValue: number | null,
): Record<string, unknown> {
  const { holding: h, technical: t, earnings, earningsStatus, news } = input
  const weight = totalPortfolioValue !== null && totalPortfolioValue > 0 && h.market_value != null
    ? (h.market_value / totalPortfolioValue) * 100
    : null

  return {
    s: h.symbol,
    px: safeNumber(h.current_price),
    cost: safeNumber(h.cost_basis),
    sh: safeNumber(h.shares, 4),
    pnl: safeNumber(h.pnl_pct, 1),
    w: safeNumber(weight, 1),
    pe: safeNumber(h.pe, 1),
    hi: safeNumber(h.week52High),
    lo: safeNumber(h.week52Low),
    t: {
      tr: t.trend,
      e50: safeNumber(t.ema50),
      e100: safeNumber(t.ema100),
      e200: safeNumber(t.ema200),
      rsi: safeNumber(t.rsi14, 1),
      wrsi: safeNumber(t.weeklyRsi14, 1),
      mh: safeNumber(t.macd.histogram, 2),
      bbu: safeNumber(t.bollinger.upper),
      bbl: safeNumber(t.bollinger.lower),
      sup: safeNumber(t.support),
      res: safeNumber(t.resistance),
      vol: safeNumber(t.volumeRatio, 2),
    },
    earn: earnings ? { d: earnings.daysUntil, date: earnings.date } : earningsStatus === 'unknown' ? 'UNKNOWN' : null,
    news: news.slice(0, 2).map(n => sanitizeUntrustedText(n.headline, 90)),
    ctx: input.context?.mode === 'PREMARKET_TRIGGER'
      ? {
          m: 'PREMARKET_TRIGGER',
          tr: input.context.triggerReasons?.slice(0, 4) ?? [],
          ba: input.context.baselineAction ?? null,
          bs: input.context.baselineSummary?.slice(0, 180) ?? '',
          bt: input.context.baselineAnalysedAt ?? null,
        }
      : undefined,
  }
}

async function callModel(prompt: string, maxTokens: number, model: string): Promise<GroqBatchCallResult> {
  try {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        max_completion_tokens: maxTokens,
        temperature: 0.3,
        reasoning_effort: 'low',
        reasoning_format: 'hidden',
      }),
    })

    if (res.status === 429) {
      const retryAfter = res.headers.get('retry-after') ?? 'unknown'
      const err = await res.text()
      console.warn(`[portfolio-batch] 429 ${model} retry-after=${retryAfter}s: ${err.slice(0, 160)}`)
      return { text: '', rateLimited: true, usedModel: null }
    }
    if (!res.ok) {
      const err = await res.text()
      console.error(`[portfolio-batch] HTTP ${res.status} ${model}: ${err.slice(0, 160)}`)
      return { text: '', rateLimited: false, usedModel: null }
    }

    const data = await res.json()
    const text = data.choices?.[0]?.message?.content ?? ''
    return { text, rateLimited: false, usedModel: text ? model : null }
  } catch (error) {
    console.error(`[portfolio-batch] network error ${model}:`, error)
    return { text: '', rateLimited: false, usedModel: null }
  }
}

async function callGroqBatch(prompt: string, maxTokens: number): Promise<GroqBatchCallResult> {
  const primary = await callModel(prompt, maxTokens, GROQ_MODEL)
  if (primary.text) return primary
  if (!primary.rateLimited) return primary

  const fallback = await callModel(prompt, maxTokens, GROQ_FALLBACK_MODEL)
  if (fallback.text) return fallback
  return {
    text: '',
    rateLimited: primary.rateLimited || fallback.rateLimited,
    usedModel: null,
  }
}

export async function analyzePortfolioBatch(
  inputs: PortfolioBatchHoldingInput[],
  cashBalance: number,
  totalPortfolioValue: number | null,
): Promise<PortfolioBatchOutcome> {
  if (!inputs.length) return { results: {}, error: null, usedModel: null }

  const cashRatio = totalPortfolioValue !== null && totalPortfolioValue > 0
    ? (cashBalance / (totalPortfolioValue + cashBalance)) * 100
    : null
  const portfolioWeights = inputs
    .map(({ holding }) => {
      const weight = totalPortfolioValue !== null && totalPortfolioValue > 0 && holding.market_value != null
        ? (holding.market_value / totalPortfolioValue) * 100
        : null
      return `${holding.symbol}:${weight == null ? 'N/A' : `${weight.toFixed(1)}%`}`
    })
    .join(',')

  const payload = inputs.map(input => compactInput(input, totalPortfolioValue))
  const isPremarketUpdate = inputs.some(input => input.context?.mode === 'PREMARKET_TRIGGER')
  const reviewMode = isPremarketUpdate
    ? 'Pre-Market Risk Update: เทียบข้อมูลใหม่กับแผน post-close เดิม คง action เดิมถ้ายังไม่มีหลักฐานใหม่มากพอ และเปลี่ยน action เฉพาะเมื่อ trigger/news/price ทำให้ risk-reward เปลี่ยนอย่างมีนัยสำคัญ'
    : 'Daily Portfolio Review หลังตลาดปิด: สร้าง baseline ของวันจากข้อมูลปิดล่าสุด'
  const prompt = `คุณเป็น Institutional Portfolio Manager ทำ ${reviewMode} ของหุ้นในพอร์ตพร้อมกัน

กติกา action:
1) SELL_ALL เฉพาะ thesis-breaking เฉพาะบริษัทจริง และต้อง tb=true + et อย่างน้อย 1 ค่าใน allowlist: FUNDAMENTAL_DETERIORATION,FRAUD_GOVERNANCE,SOLVENCY_LIQUIDITY,STRUCTURAL_COMPETITIVE_LOSS,SEVERE_REGULATORY_LEGAL,BUSINESS_MODEL_IMPAIRMENT,OTHER_PERMANENT_IMPAIRMENT ห้ามใช้ EMA/MACD/RSI/downtrend/P&L/macro/sector เป็นเหตุ SELL_ALL เพียงลำพัง
2) SELL_PARTIAL เมื่อ P&L>20%, RSI Day>70, หรือราคาทะลุ Resistance/52W High/BB Upper พร้อม P&L>15%, หรือพื้นฐานเริ่มเสื่อมแต่ยังไม่ thesis-breaking
3) BUY เมื่อไม่เข้า 1-2, earnings ไม่อยู่ใน 7 วัน, ไม่มีข่าวบริษัทลบรุนแรง และมี UPTREND หรือ RSI Day<45 หรือราคาใกล้/ต่ำ Support โดยต้องคำนึง concentration ~25-30%+ และเงินสด
4) HOLD เมื่อไม่เข้าเงื่อนไขข้างต้นหรือ technical อ่อนแต่ thesis ยังไม่เสีย

แยกข่าว company-specific กับ macro/sector; P/E เป็น trailing/normalized และไม่มี freshness timestamp; ห้ามเดาราคา/forward P/E
กติกาการอ้างข้อมูล (v1.41.41): อ้างเฉพาะข้อมูลใน INPUT เท่านั้น ห้ามใช้ความจำของโมเดลเติมข่าว ผลประกอบการ หรือตัวเลขการเงินของบริษัท; INPUT ไม่มีงบการเงิน รายได้ กำไรสุทธิ หนี้สิน กระแสเงินสด จึงห้ามอ้างถึง และพูดถึงพื้นฐานได้เฉพาะจาก pe/hi/lo ที่ให้มา; ถ้า news ว่างให้ถือว่า "ไม่ได้รับข่าวในรอบนี้" (ไม่ได้แปลว่าบริษัทไม่มีข่าว) ห้ามเขียนว่า "ไม่มีข่าวสำคัญ" หรือ "ไม่มีข่าวร้าย"
earn=null คือตรวจแล้วไม่พบวันประกาศงบใน 60 วัน; earn="UNKNOWN" คือโหลดวันประกาศงบไม่สำเร็จ ห้ามเขียนว่าไม่มีงบหรืองบยังไม่ใกล้
${UNTRUSTED_NEWS_RULE}
พอร์ต: stockValue=${totalPortfolioValue == null ? 'N/A' : totalPortfolioValue.toFixed(2)},cash=${cashBalance.toFixed(2)},cashPct=${cashRatio == null ? 'N/A' : cashRatio.toFixed(1)},weights=${portfolioWeights}

สำคัญมาก: ตอบเป็น JSONL เท่านั้น = 1 JSON object ต่อ 1 บรรทัด, ไม่มี markdown, ไม่มี code fence, ไม่มี outer array/object, ต้องตอบหุ้นทุกตัว exactly once และแต่ละบรรทัดต้อง parse ได้เอง
ใช้ key แบบย่อเท่านั้น:
{"s":"META","a":"BUY|HOLD|SELL_PARTIAL|SELL_ALL","tb":false,"et":[],"ev":[],"sm":"สรุปไทย <=140 ตัวอักษร","bc":"เงื่อนไขซื้อ <=90 ตัวอักษร","sc":"เงื่อนไขขาย <=90 ตัวอักษร","hr":"ถ้า a=HOLD: เหตุผลหลักที่ไม่เลือก BUY อ้างจาก INPUT <=60 ตัวอักษร (action อื่นใส่สตริงว่าง)","ni":["ผลข่าว <=80 ตัวอักษร"],"c":"ข้อควรระวัง <=90 ตัวอักษร","o":"โอกาส <=90 ตัวอักษร","r":["ความเสี่ยง <=80 ตัวอักษร"],"n":[{"headlineTh":"แปลข่าว <=80 ตัวอักษร","impact":"NEGATIVE|POSITIVE|NEUTRAL|LOW"}]}
จำกัด ni/r อย่างละไม่เกิน 1 รายการ และ n ไม่เกินจำนวนข่าว input (สูงสุด 2) ถ้า a ไม่ใช่ SELL_ALL ต้อง tb=false,et=[],ev=[]

INPUT=${JSON.stringify(payload)}`

  // v1.13.1: compact JSONL ลด output size; budget พอสำหรับ 8 หุ้นแต่ยังรักษา TPM headroom.
  // v1.41.59: +60 ต่อหุ้นสำหรับ key "hr" (ข้อความไทย <=60 ตัวอักษร); เพดาน 2200 เดิมเพื่อ TPM headroom (ตั้งแต่ 8 หุ้นขึ้นไปชนเพดาน)
  const completionBudget = Math.min(2200, 600 + inputs.length * 220)
  const { text, rateLimited, usedModel } = await callGroqBatch(prompt, completionBudget)

  if (!text) {
    return {
      results: {},
      error: rateLimited ? 'RATE_LIMIT' : 'FAILED',
      usedModel: null,
      message: rateLimited ? 'Groq rate limit ระหว่าง Daily Portfolio Review' : 'Groq ไม่ตอบกลับ Daily Portfolio Review',
    }
  }

  const parsedItems = parseBatchItems(text)
  if (!parsedItems.length) {
    console.error(`[portfolio-batch] no recoverable JSON items; responseChars=${text.length}`)
    return { results: {}, error: 'FAILED', usedModel, message: 'AI batch response ไม่มี JSON item ที่สมบูรณ์' }
  }

  const inputBySymbol = new Map(inputs.map(input => [input.holding.symbol, input]))
  const aiBySymbol = new Map<string, BatchAIItem>()
  for (const item of parsedItems) {
    const symbol = typeof item.symbol === 'string' ? item.symbol.toUpperCase().trim() : ''
    if (inputBySymbol.has(symbol) && !aiBySymbol.has(symbol)) aiBySymbol.set(symbol, item)
  }

  const metas = await Promise.all(inputs.map(input => getStockMeta(input.holding.symbol)))
  const results: Record<string, DetailedAnalysisResult> = {}

  inputs.forEach((input, index) => {
    const { holding, technical, earnings, news } = input
    const symbol = holding.symbol
    const item = aiBySymbol.get(symbol)
    if (!item) return

    const rawAction = typeof item.action === 'string' && (VALID_ACTIONS as readonly string[]).includes(item.action)
      ? item.action as AnalysisAction
      : null
    if (!rawAction) return

    const thesisBroken = item.thesisBroken === true
    const evidenceTypes = Array.isArray(item.sellAllEvidenceTypes)
      ? item.sellAllEvidenceTypes
          .filter((value): value is string => typeof value === 'string' && (ALLOWED_SELL_ALL_EVIDENCE_TYPES as readonly string[]).includes(value))
          .slice(0, 3)
      : []
    const evidenceText = stringArray(item.sellAllEvidence, 3, 140)

    let finalAction = rawAction
    let downgradeNote = ''
    if (rawAction === 'SELL_ALL' && !(thesisBroken && evidenceTypes.length > 0)) {
      finalAction = holding.pnl_pct != null && holding.pnl_pct > 20 ? 'SELL_PARTIAL' : 'HOLD'
      downgradeNote = `ระบบปรับ SELL_ALL เป็น ${finalAction}: ไม่มีหลักฐาน thesis-breaking เฉพาะบริษัทที่ผ่าน safeguard `
      console.warn(`[portfolio-batch] SELL_ALL downgraded ${symbol}: thesisBroken=${thesisBroken}, validEvidence=${evidenceTypes.length}`)
    }

    const aiNews = Array.isArray(item.news) ? item.news : []
    const usedNews = news.slice(0, 2).map((raw, newsIndex) => {
      const translated = aiNews[newsIndex] && typeof aiNews[newsIndex] === 'object' ? aiNews[newsIndex] as Record<string, unknown> : {}
      const impactValue = typeof translated.impact === 'string' && (VALID_NEWS_IMPACTS as readonly string[]).includes(translated.impact)
        ? translated.impact as NewsImpact
        : 'LOW'
      return {
        headline: raw.headline,
        headlineTh: trimText(translated.headlineTh, 160) || raw.headline,
        impact: impactValue,
      }
    })

    const caution = [downgradeNote.trim(), trimText(item.caution, 240)].filter(Boolean).join(' | ')
    const summary = trimText(item.summary, 420) || `Daily Portfolio Review: ${finalAction} โดยอิงข้อมูลพอร์ตและตัวชี้วัดล่าสุด`
    const meta = metas[index]

    const built: DetailedAnalysisResult = {
      symbol,
      disclaimer: 'บทวิเคราะห์นี้สร้างโดย AI เพื่อประกอบการตัดสินใจเท่านั้น ไม่ใช่คำแนะนำการลงทุน',
      technicalSummary: technicalSummary(holding, technical),
      newsImpact: stringArray(item.newsImpact, 1, 180),
      risksAndOpportunities: {
        caution,
        opportunity: trimText(item.opportunity, 240),
      },
      recommendation: {
        action: finalAction,
        buyConditions: trimText(item.buyConditions, 240),
        sellConditions: trimText(item.sellConditions, 240),
      },
      holdReason: finalAction === 'HOLD' ? trimText(item.holdReason, 200) || undefined : undefined,
      risks: stringArray(item.risks, 1, 180),
      summary,
      analysedAt: new Date().toISOString(),
      sector: meta.sector ?? '',
      business: meta.business ?? '',
      technical,
      usedPrice: holding.current_price ?? null,
      usedNews,
      earnings,
      earningsStatus: input.earningsStatus,
      usedModel: usedModel ?? undefined,
      thesisBroken,
      sellAllEvidenceTypes: evidenceTypes,
      sellAllEvidence: evidenceText,
      analysisMode: input.context?.mode ?? 'DAILY_POST_CLOSE',
      priceSource: input.context?.priceSource ?? (input.context?.mode === 'PREMARKET_TRIGGER' ? 'Yahoo Finance Pre-Market' : 'Finnhub'),
      triggerReasons: input.context?.triggerReasons,
      baselineAction: input.context?.baselineAction,
      baselineAnalysedAt: input.context?.baselineAnalysedAt,
    }
    // v1.41.48 (decision trace): เก็บ action ดิบของ AI และบันทึกถ้า SELL_ALL ถูกลดระดับ
    results[symbol] = appendDecisionStep(withAiProposedAction(built, rawAction), {
      guard: 'SELL_ALL_EVIDENCE',
      from: rawAction,
      to: finalAction,
      note: downgradeNote.trim(),
    })
  })

  if (Object.keys(results).length < inputs.length) {
    console.warn(`[portfolio-batch] partial recovery: ${Object.keys(results).length}/${inputs.length} valid items`)
  }

  return {
    results,
    error: null,
    usedModel,
    message: Object.keys(results).length < inputs.length
      ? `Recovered ${Object.keys(results).length}/${inputs.length} valid batch items`
      : undefined,
  }
}

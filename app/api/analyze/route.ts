import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'crypto'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { noPortfolioResponse, resolveActivePortfolio } from '@/lib/portfolio-context'
import { analyzeHoldingDetailedWithTopup, translateAndClassifyNews, summarizeOtherHoldings } from '@/lib/groq'
import { getTechnicalIndicators, TechnicalIndicators } from '@/lib/indicators'
import { getMultipleQuotesWithMetrics, getMultipleQuotes, finnhubSignal } from '@/lib/finnhub'
import { getHoldingEarnings } from '@/lib/holding-earnings'
import type { EarningsStatus } from '@/lib/earnings-status'
import { cacheGet, cacheSet } from '@/lib/cache'
import { ANALYZE_CACHE_TTL_SEC } from '@/lib/constants'
import { isNewsRelevantToTarget } from '@/lib/news-relevance'
import { InputValidationError, parseSymbol } from '@/lib/portfolio-validation'
import { HoldingWithPrice, DetailedAnalysisResult, NewsItem } from '@/types'
import { applyRecentTradeExecutionGuard, recentTradeFingerprint, type RecentSyncedTrade } from '@/lib/analysis-execution-guard'
import { applyPortfolioAiClaimGuard } from '@/lib/portfolio-ai-claim-guard'
import { loadLatestSyncedTrades } from '@/lib/synced-trade-context'
import { resolveBuyingPower } from '@/lib/buying-power'
import { isPriceFromBeforeJump, unknownShareSymbols, withPendingSplits } from '@/lib/stock-splits'
import { loadLatestStoredAnalyses, loadPriceJumps, loadSplitState } from '@/lib/stock-splits-server'
import { loadTopupBudget } from '@/lib/topup-budget'

interface RawNewsItem {
  symbol: string
  headline: string
  source: string
  datetime: number
  url: string
}

async function fetchRawNewsForSymbol(symbol: string): Promise<RawNewsItem[]> {
  const today = new Date()
  const from = new Date(today)
  from.setDate(from.getDate() - 3)
  const fromStr = from.toISOString().split('T')[0]
  const toStr = today.toISOString().split('T')[0]

  try {
    const res = await fetch(
      `https://finnhub.io/api/v1/company-news?symbol=${symbol}&from=${fromStr}&to=${toStr}&token=${process.env.FINNHUB_API_KEY}`,
      { cache: 'no-store', signal: finnhubSignal() }
    )
    const news = await res.json()
    if (!Array.isArray(news)) return []

    const items: RawNewsItem[] = []
    for (const item of news.slice(0, 8)) {
      if (items.length >= 2) break
      if (!item.headline || !isNewsRelevantToTarget(item.headline, symbol)) continue
      items.push({
        symbol,
        headline: item.headline,
        source: item.source ?? '',
        datetime: item.datetime ?? 0,
        url: item.url ?? '',
      })
    }
    return items
  } catch {
    return []
  }
}

const OTHER_SYMBOLS_CHUNK_SIZE = 6
const OTHER_SYMBOLS_CHUNK_DELAY_MS = 250
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function getOtherSymbolPricesChunked(symbols: string[]): Promise<Record<string, number>> {
  const result: Record<string, number> = {}
  for (let i = 0; i < symbols.length; i += OTHER_SYMBOLS_CHUNK_SIZE) {
    const chunk = symbols.slice(i, i + OTHER_SYMBOLS_CHUNK_SIZE)
    Object.assign(result, await getMultipleQuotes(chunk))
    if (i + OTHER_SYMBOLS_CHUNK_SIZE < symbols.length) await delay(OTHER_SYMBOLS_CHUNK_DELAY_MS)
  }
  return result
}

function buildAnalysisFingerprint(input: {
  symbol: string
  shares: number
  cost_basis: number | null
  buyingPower: number
  topupRemaining: number
  totalPortfolioValue: number | null
  knownPortfolioValue: number
  current_price: number | null
  pe: number | null
  week52High: number | null
  week52Low: number | null
  rawNews: RawNewsItem[]
  technical: TechnicalIndicators
  earnings: EarningsStatus
  otherHoldings: Array<{ symbol: string; weightPct: number }>
  recentTrade: RecentSyncedTrade | null
}): string {
  const newsFp = input.rawNews.map(n => `${n.headline}|${n.datetime}|${n.source}`).join(';')
  const t = input.technical
  const technicalFp = [
    t.ema50, t.ema100, t.ema200, t.rsi14, t.weeklyRsi14,
    t.macd.macd, t.macd.signal, t.macd.histogram,
    t.bollinger.upper, t.bollinger.middle, t.bollinger.lower,
    t.trend, t.lastClose, t.support, t.resistance, t.volumeRatio,
    t.atr14, t.scannerSupport, t.scannerResistance, t.scannerVolumeRatio,
  ].join(',')
  const earningsFp = input.earnings.earnings
    ? `${input.earnings.earnings.date}|${input.earnings.earnings.daysUntil}|${input.earnings.earnings.hour}`
    : input.earnings.status
  const otherHoldingsFp = input.otherHoldings.map(h => `${h.symbol}:${h.weightPct.toFixed(2)}`).join(',')

  const raw = [
    input.symbol,
    input.shares,
    input.cost_basis,
    input.buyingPower.toFixed(2),
    input.topupRemaining.toFixed(2),
    input.totalPortfolioValue === null ? `null:${input.knownPortfolioValue.toFixed(2)}` : input.totalPortfolioValue.toFixed(2),
    input.current_price,
    input.pe,
    input.week52High,
    input.week52Low,
    newsFp,
    technicalFp,
    earningsFp,
    otherHoldingsFp,
    recentTradeFingerprint(input.recentTrade),
  ].join('::')

  return createHash('sha256').update(raw).digest('hex').slice(0, 32)
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const portfolio = await resolveActivePortfolio(user.id, supabase)
  if (portfolio.mode === 'empty') return noPortfolioResponse()

  let body: Record<string, unknown>
  try {
    const parsed = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid')
    body = parsed as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  let symbol: string
  try {
    symbol = parseSymbol(body.symbol)
  } catch (error) {
    if (error instanceof InputValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    throw error
  }

  try {
    const serviceClient = await createServiceClient()

    const saveManualLatest = async (analysis: DetailedAnalysisResult) => {
      if (analysis.error || !analysis.technicalSummary || !analysis.summary) return
      const parsed = Date.parse(analysis.analysedAt)
      if (!Number.isFinite(parsed)) {
        console.warn(`[analyze] skip latest persistence: invalid analysedAt for ${symbol}`)
        return
      }
      const { error: saveErr } = await serviceClient.rpc('save_latest_manual_analysis', {
        p_user_id: user.id,
        ...(portfolio.mode === 'portfolio' ? { p_portfolio_id: portfolio.portfolioId } : {}),
        p_symbol: symbol,
        p_result: analysis,
        p_analysed_at: new Date(parsed).toISOString(),
      })
      if (saveErr) console.error('[analyze] latest manual persistence failed:', saveErr)
    }

    const holdingArgs = portfolio.mode === 'portfolio'
      ? { p_user_id: user.id, p_portfolio_id: portfolio.portfolioId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
      : { p_user_id: user.id, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }

    const recentTradesPromise = loadLatestSyncedTrades(serviceClient, {
      userId: user.id,
      portfolioId: portfolio.mode === 'portfolio' ? portfolio.portfolioId : null,
      symbols: [symbol],
      encryptionKey: process.env.SUPABASE_ENCRYPTION_KEY!,
    })

    const [
      { data: rawHoldings, error: holdErr },
      { data: settings, error: settingsErr },
      recentTradeBySymbol,
      topup,
    ] = await Promise.all([
      serviceClient.rpc('get_decrypted_holdings', holdingArgs),
      supabase
        .from('user_settings')
        .select('dime_balance')
        .match(portfolio.mode === 'portfolio'
          ? { user_id: user.id, portfolio_id: portfolio.portfolioId }
          : { user_id: user.id })
        .maybeSingle(),
      recentTradesPromise,
      loadTopupBudget(supabase, {
        userId: user.id,
        portfolioId: portfolio.mode === 'portfolio' ? portfolio.portfolioId : null,
      }),
    ])

    if (holdErr) {
      console.error('[analyze] holdings lookup failed:', holdErr)
      return NextResponse.json({ error: 'โหลดข้อมูลพอร์ตไม่สำเร็จ' }, { status: 500 })
    }
    if (settingsErr) {
      console.error('[analyze] user_settings lookup failed:', settingsErr)
      return NextResponse.json({ error: 'โหลดข้อมูลเงินใน Dime ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' }, { status: 503 })
    }

    const recentTrade: RecentSyncedTrade | null = recentTradeBySymbol.get(symbol) ?? null

    // v1.46.0: หุ้นที่แตกพาร์แล้วแต่ยังไม่ยืนยัน กำไร/ขาดทุนจะเพี้ยน จึงไม่วิเคราะห์; หุ้นตัวอื่นที่รอยืนยันยังนับน้ำหนักให้ถูก
    const splitScope = { userId: user.id, portfolioId: portfolio.mode === 'portfolio' ? portfolio.portfolioId : null }
    const splitState = await loadSplitState(serviceClient, splitScope, (rawHoldings ?? []) as Array<{ symbol: string; shares: number; created_at: string }>)
    if (splitState.pending.some(split => split.blocking && split.symbol === symbol)) {
      return NextResponse.json({ error: `${symbol} แตกพาร์แล้วแต่ยังไม่ได้ยืนยัน กำไร/ขาดทุนในพอร์ตจึงยังไม่ถูกต้อง กรุณายืนยันที่หน้าธุรกรรมก่อนวิเคราะห์` }, { status: 409 })
    }
    const allHoldings = withPendingSplits((rawHoldings ?? []) as Array<{ symbol: string; shares: number; cost_basis: number | null }>, splitState.pending)

    const own = allHoldings.find(h => h.symbol === symbol) as
      { id: string; symbol: string; shares: number; cost_basis: number | null; notes: string | null; created_at: string; updated_at: string } | undefined
    if (!own) return NextResponse.json({ error: 'ไม่พบหุ้นนี้ในพอร์ตของคุณ' }, { status: 404 })

    const allSymbols = (allHoldings ?? []).map((h: { symbol: string }) => h.symbol)
    const otherSymbols = allSymbols.filter((s: string) => s !== symbol)
    const buyingPower = resolveBuyingPower(settings?.dime_balance)

    const quoteData = await getMultipleQuotesWithMetrics([symbol])
    const q = quoteData[symbol]
    const cp = q?.price ?? null
    const marker = (await loadLatestStoredAnalyses(serviceClient, splitScope, [symbol])).get(symbol)
    if (marker?.result.priceJump && isPriceFromBeforeJump(marker.result.priceJump, marker.analysedAtMs, cp, Date.now())) {
      return NextResponse.json({ error: `ราคาของ ${symbol} ที่ได้ตอนนี้ยังเป็นราคาก่อนเปลี่ยนแรง ผลวิเคราะห์จะผิด กรุณาวิเคราะห์ใหม่หลังตลาดเปิด` }, { status: 409 })
    }
    const [technical, earningsBySymbol, rawNews, otherPrices] = await Promise.all([
      getTechnicalIndicators(symbol),
      getHoldingEarnings(supabase, { userId: user.id, portfolioId: portfolio.mode === 'portfolio' ? portfolio.portfolioId : null, symbols: [symbol] }),
      fetchRawNewsForSymbol(symbol),
      otherSymbols.length > 0
        ? getOtherSymbolPricesChunked(otherSymbols)
        : Promise.resolve({} as Record<string, number>),
    ])

    const earnings: EarningsStatus = earningsBySymbol[symbol] ?? { status: 'unknown', earnings: null }
    // v1.46.0: หุ้นที่จำนวนหรือราคาอาจคนละหน่วย = ไม่รู้มูลค่า ทั้งตัวที่กดและตัวอื่น (รวมถึงราคาเปลี่ยนแรงที่ Yahoo ยังไม่แจ้ง)
    const paused = new Set(splitState.pending.filter(split => split.blocking).map(split => split.symbol))
    const { jumps } = await loadPriceJumps(serviceClient, splitScope, splitState.recorded, allSymbols.filter(s => !paused.has(s)), s => s === symbol ? cp : otherPrices[s])
    const unknownValue = new Set([...unknownShareSymbols(splitState.pending), ...jumps.keys()])
    for (const other of unknownValue) delete otherPrices[other]

    const marketValue = cp !== null && !unknownValue.has(symbol) ? cp * own.shares : null
    const totalCost = own.cost_basis !== null ? own.cost_basis * own.shares : null
    const pnl = marketValue !== null && totalCost !== null ? marketValue - totalCost : null
    const pnlPct = pnl !== null && totalCost !== null && totalCost > 0 ? (pnl / totalCost) * 100 : null

    const holding: HoldingWithPrice = {
      id: own.id,
      user_id: user.id,
      symbol: own.symbol,
      shares: own.shares,
      cost_basis: own.cost_basis,
      notes: own.notes,
      created_at: own.created_at,
      updated_at: own.updated_at,
      current_price: cp,
      market_value: marketValue,
      total_cost: totalCost,
      pnl,
      pnl_pct: pnlPct,
      dayChange: q?.dayChange ?? null,
      pe: q?.pe ?? null,
      week52High: q?.week52High ?? null,
      week52Low: q?.week52Low ?? null,
    }

    const missingOtherPrices = otherSymbols.filter((s: string) => otherPrices[s] === undefined)
    const portfolioValueComplete = marketValue !== null && missingOtherPrices.length === 0
    // v1.45.3: เฉพาะหุ้นที่รู้ราคา — ใช้ตรวจเพดานสัดส่วนเมื่อราคาบางตัวหาย
    let knownPortfolioValue = marketValue ?? 0
    for (const h of (allHoldings ?? []) as Array<{ symbol: string; shares: number }>) {
      if (h.symbol === symbol) continue
      knownPortfolioValue += (otherPrices[h.symbol] ?? 0) * h.shares
    }
    const totalPortfolioValue: number | null = portfolioValueComplete ? knownPortfolioValue : null

    const investablePortfolioValue = totalPortfolioValue === null
      ? null
      : totalPortfolioValue + Math.max(0, buyingPower)

    const executionGuardContext = {
      currentPrice: cp,
      currentMarketValue: marketValue,
      investablePortfolioValue,
      atr14: technical.atr14,
      completedSupport: technical.scannerSupport,
      completedResistance: technical.scannerResistance,
      completedVolumeRatio: technical.scannerVolumeRatio,
      trend: technical.trend,
      macdHistogram: technical.macd.histogram,
    }

    const otherHoldingsForPrompt = summarizeOtherHoldings(
      symbol,
      ((allHoldings ?? []) as Array<{ symbol: string; shares: number }>)
        .filter(h => h.symbol !== symbol)
        .map(h => ({
          symbol: h.symbol,
          marketValue: otherPrices[h.symbol] != null ? otherPrices[h.symbol] * h.shares : null,
        })),
      totalPortfolioValue
    )

    const fingerprint = buildAnalysisFingerprint({
      symbol,
      shares: own.shares,
      cost_basis: own.cost_basis,
      buyingPower,
      topupRemaining: topup.remaining,
      totalPortfolioValue,
      knownPortfolioValue,
      current_price: cp,
      pe: holding.pe ?? null,
      week52High: holding.week52High ?? null,
      week52Low: holding.week52Low ?? null,
      rawNews,
      technical,
      earnings,
      otherHoldings: otherHoldingsForPrompt,
      recentTrade,
    })

    const portfolioCacheScope = portfolio.mode === 'portfolio' ? portfolio.portfolioId : 'legacy'
    const cacheKey = `analyze:${user.id}:${portfolioCacheScope}:${symbol}:${fingerprint}`
    const cached = cacheGet<DetailedAnalysisResult>(cacheKey)
    if (cached) {
      // The cache holds the AI result after the SELL_ALL evidence check and position sizing (`@/lib/groq` resolves to
      // groq-v114), not raw model output. The execution and claim guards are deterministic and re-run on every request, before persistence.
      const guardedCached = applyPortfolioAiClaimGuard(applyRecentTradeExecutionGuard(cached, recentTrade, executionGuardContext))
      await saveManualLatest(guardedCached)
      return NextResponse.json(guardedCached)
    }

    const translations = rawNews.length ? await translateAndClassifyNews(rawNews) : []
    const news: NewsItem[] = rawNews.map((item, i) => ({
      ...item,
      headlineTh: translations[i]?.headlineTh ?? item.headline,
      impact: (translations[i]?.impact ?? 'LOW') as NewsItem['impact'],
    }))

    const rawResult = await analyzeHoldingDetailedWithTopup(
      topup.remaining,
      knownPortfolioValue,
      holding,
      technical,
      buyingPower,
      totalPortfolioValue,
      news,
      earnings.earnings,
      otherHoldingsForPrompt,
      true,
      earnings.status,
    )
    if (!rawResult.error && rawResult.technicalSummary && rawResult.summary) {
      // Cache the evidence-checked, sized result (not raw model output); the position/time-aware guard must be re-evaluated on every request.
      cacheSet(cacheKey, rawResult, ANALYZE_CACHE_TTL_SEC)
    }

    const result = applyPortfolioAiClaimGuard(applyRecentTradeExecutionGuard(rawResult, recentTrade, executionGuardContext))

    if (!result.error && result.technicalSummary && result.summary) {
      await saveManualLatest(result)
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error('[analyze] Error:', error)
    return NextResponse.json({ error: 'วิเคราะห์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' }, { status: 500 })
  }
}

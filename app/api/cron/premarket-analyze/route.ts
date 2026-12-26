import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { isProductionCronRequestAllowed } from '@/lib/supabase/runtime-safety.mjs'
import { isPortfolioFoundationMissing } from '@/lib/portfolio-context'
import { analyzePortfolioBatch, PortfolioBatchHoldingInput } from '@/lib/portfolio-batch'
import { loadTopupBudget } from '@/lib/topup-budget'
import { getMultipleQuotesWithMetrics, finnhubSignal, FINNHUB_RUN_BUDGET_MS } from '@/lib/finnhub'
import { getHoldingEarnings } from '@/lib/holding-earnings'
import { getPreMarketSnapshots } from '@/lib/premarket'
import { evaluatePremarketTriggers } from '@/lib/premarket-trigger'
import { barFreshnessItem, getUsMarketClock, isPremarketCronWindow, PREMARKET_CRON_WINDOW, summarizeStaleBars } from '@/lib/market-status'
import { isNewsRelevantToTarget } from '@/lib/news-relevance'
import { getResultTimestamp } from '@/lib/latest-analysis'
import { applyRecentTradeExecutionGuard } from '@/lib/analysis-execution-guard'
import { applyPortfolioAiClaimGuard } from '@/lib/portfolio-ai-claim-guard'
import { loadLatestSyncedTrades } from '@/lib/synced-trade-context'
import { resolveBuyingPower } from '@/lib/buying-power'
import { PRICE_BASELINE_MAX_MS, isSplitSizedJump, keepsNewerResult, splitPause, unknownShareSymbols, withPendingSplits } from '@/lib/stock-splits'
import { loadLatestStoredAnalyses, loadSplitState, savePriceJump } from '@/lib/stock-splits-server'
import { buildCronRunRow, recordCronRuns, thaiDateString } from '@/lib/cron-run-status'
import { DetailedAnalysisResult, HoldingWithPrice, NewsItem } from '@/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
type AnalysisScope = { userId: string; portfolioId: string | null }

function uniqueScopes(rows: Array<{ user_id: unknown; portfolio_id?: unknown }>, portfolioMode: boolean): AnalysisScope[] {
  const map = new Map<string, AnalysisScope>()
  for (const row of rows) {
    const userId = String(row.user_id ?? '')
    if (!userId) continue
    const portfolioId = portfolioMode ? String(row.portfolio_id ?? '') : null
    if (portfolioMode && !portfolioId) continue
    const key = `${userId}:${portfolioId ?? 'legacy'}`
    if (!map.has(key)) map.set(key, { userId, portfolioId })
  }
  return [...map.values()]
}

async function fetchNewRelevantNews(symbol: string, sinceMs: number): Promise<NewsItem[]> {
  const now = new Date()
  const from = new Date(Math.max(sinceMs - 86400000, now.getTime() - 4 * 86400000)).toISOString().split('T')[0]
  const to = now.toISOString().split('T')[0]
  const key = process.env.FINNHUB_API_KEY
  try {
    const res = await fetch(`https://finnhub.io/api/v1/company-news?symbol=${symbol}&from=${from}&to=${to}&token=${key}`, { cache: 'no-store', signal: finnhubSignal() })
    const raw = await res.json()
    if (!Array.isArray(raw)) return []
    return raw
      .filter((item: any) => typeof item.headline === 'string' && Number(item.datetime) * 1000 > sinceMs && isNewsRelevantToTarget(item.headline, symbol))
      .sort((a: any, b: any) => Number(b.datetime) - Number(a.datetime))
      .slice(0, 2)
      .map((item: any) => ({
        symbol,
        headline: item.headline,
        headlineTh: item.headline,
        source: typeof item.source === 'string' ? item.source : '',
        datetime: Number(item.datetime) || 0,
        url: typeof item.url === 'string' ? item.url : '',
        impact: 'LOW' as const,
      }))
  } catch { return [] }
}

export async function GET(request: NextRequest) {
  if (!await isProductionCronRequestAllowed({
    deploymentEnv: process.env.VERCEL_ENV,
    requestHost: request.nextUrl.host,
    deploymentUrl: process.env.VERCEL_URL,
    projectProductionUrl: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    deploymentId: process.env.VERCEL_DEPLOYMENT_ID,
  })) {
    return NextResponse.json({ error: 'Cron is unavailable outside Production' }, { status: 404 })
  }

  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return NextResponse.json({ error: 'Cron is not configured' }, { status: 503 })
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const marketClock = getUsMarketClock()
  const etTime = `${String(marketClock.hour).padStart(2, '0')}:${String(marketClock.minute).padStart(2, '0')} ET`
  if (!isPremarketCronWindow(marketClock)) {
    const reason = marketClock.isTradingDay
      ? 'Outside active pre-market cron tolerance window'
      : 'US market is not a trading day'
    console.info('[premarket-cron] skipped', { marketDate: marketClock.date, etTime, reason, activeWindow: PREMARKET_CRON_WINDOW })
    return NextResponse.json({
      skipped: true,
      reason,
      marketDate: marketClock.date,
      etTime,
      activeWindow: PREMARKET_CRON_WINDOW,
    })
  }
  console.info('[premarket-cron] active', { marketDate: marketClock.date, etTime, activeWindow: PREMARKET_CRON_WINDOW })

  const supabase = await createServiceClient()
  const runStartedAtMs = Date.now()
  const finnhubDeadline = runStartedAtMs + FINNHUB_RUN_BUDGET_MS
  let portfolioMode = true
  let holdingRows: Array<{ user_id: unknown; portfolio_id?: unknown }> = []
  const scopedRows = await supabase.from('holdings').select('user_id, portfolio_id').gt('shares', 0)
  if (scopedRows.error) {
    if (!isPortfolioFoundationMissing(scopedRows.error)) {
      console.error('[premarket-cron] failed to list portfolio scopes:', scopedRows.error)
      return NextResponse.json({ error: 'ไม่สามารถโหลดรายชื่อพอร์ตได้' }, { status: 500 })
    }
    portfolioMode = false
    const legacyRows = await supabase.from('holdings').select('user_id').gt('shares', 0)
    if (legacyRows.error) {
      console.error('[premarket-cron] failed to list users:', legacyRows.error)
      return NextResponse.json({ error: 'ไม่สามารถโหลดรายชื่อพอร์ตได้' }, { status: 500 })
    }
    holdingRows = legacyRows.data ?? []
  } else holdingRows = scopedRows.data ?? []

  const users: any[] = []
  for (const { userId, portfolioId } of uniqueScopes(holdingRows, portfolioMode)) {
    const errors: string[] = []
    const triggerReasons: Record<string, string[]> = {}
    let processed = 0, failed = 0, rateLimited = 0
    try {
      const holdingArgs = portfolioId
        ? { p_user_id: userId, p_portfolio_id: portfolioId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
        : { p_user_id: userId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
      let settingsQuery = supabase.from('user_settings').select('dime_balance').eq('user_id', userId)
      let baselineQuery = supabase.from('daily_analyses').select('symbol, result, analysis_date').eq('user_id', userId).is('error', null).order('analysis_date', { ascending: false }).limit(500)
      if (portfolioId) {
        settingsQuery = settingsQuery.eq('portfolio_id', portfolioId)
        baselineQuery = baselineQuery.eq('portfolio_id', portfolioId)
      }
      const [holdingsResponse, settingsResponse, baselineResponse, topup] = await Promise.all([
        supabase.rpc('get_decrypted_holdings', holdingArgs),
        settingsQuery.maybeSingle(),
        baselineQuery,
        loadTopupBudget(supabase, { userId, portfolioId }),
      ])
      if (holdingsResponse.error) throw new Error(holdingsResponse.error.message)
      if (settingsResponse.error) throw new Error(settingsResponse.error.message)
      if (baselineResponse.error) throw new Error(baselineResponse.error.message)

      const heldRows = (holdingsResponse.data ?? []).filter((h: any) => Number(h.shares) > 0)
      // v1.46.0: หุ้นที่รอยืนยันการแตกพาร์ยังนับน้ำหนักในพอร์ตให้ถูก แต่ไม่วิเคราะห์ (ดู splitPause ด้านล่าง)
      const splitState = await loadSplitState(supabase, { userId, portfolioId }, heldRows)
      const rawHoldings = withPendingSplits<any>(heldRows, splitState.pending)
      const symbols: string[] = rawHoldings.map((h: any) => String(h.symbol).toUpperCase())
      const baselineBySymbol = new Map<string, DetailedAnalysisResult>()
      const baselineTime = new Map<string, number>()
      for (const row of baselineResponse.data ?? []) {
        const symbol = String(row.symbol ?? '').toUpperCase()
        const result = row.result as DetailedAnalysisResult
        const ts = getResultTimestamp(result, `${String(row.analysis_date)}T00:00:00+07:00`)
        if (!symbol || !result?.technical || (baselineTime.get(symbol) ?? -1) >= ts) continue
        baselineBySymbol.set(symbol, result)
        baselineTime.set(symbol, ts)
      }

      const [quotes, premarket] = await Promise.all([
        getMultipleQuotesWithMetrics(symbols, { deadline: finnhubDeadline }),
        getPreMarketSnapshots(symbols),
      ])
      // v1.44.11: after the prices, not together with them, so both do not count against the same second of the Finnhub limit
      const earnings = await getHoldingEarnings(supabase, { userId, portfolioId, symbols, deadline: finnhubDeadline })
      const news: Record<string, NewsItem[]> = {}
      const newsChunkSize = 6
      for (let i = 0; i < symbols.length && Date.now() < finnhubDeadline; i += newsChunkSize) {
        const chunk = symbols.slice(i, i + newsChunkSize)
        const settled = await Promise.allSettled(
          chunk.map(async symbol => [symbol, await fetchNewRelevantNews(symbol, baselineTime.get(symbol) ?? 0)] as const)
        )
        settled.forEach((item, index) => {
          news[chunk[index]] = item.status === 'fulfilled' ? item.value[1] : []
        })
        if (i + newsChunkSize < symbols.length) {
          await new Promise(resolve => setTimeout(resolve, 250))
        }
      }
      const buyingPower = resolveBuyingPower(settingsResponse.data?.dime_balance)

      const priceMap = new Map<string, number | null>()
      const sourceMap = new Map<string, 'Finnhub' | 'Yahoo Finance' | 'Yahoo Finance Pre-Market'>()
      for (const symbol of symbols) {
        if (premarket[symbol]?.preMarketPrice != null) {
          priceMap.set(symbol, premarket[symbol].preMarketPrice); sourceMap.set(symbol, 'Yahoo Finance Pre-Market')
        } else if (quotes[symbol]?.price != null) {
          priceMap.set(symbol, quotes[symbol].price); sourceMap.set(symbol, 'Finnhub')
        } else {
          priceMap.set(symbol, premarket[symbol]?.regularMarketPrice ?? null); sourceMap.set(symbol, 'Yahoo Finance')
        }
      }
      // v1.45.3: เฉพาะหุ้นที่รู้ราคา — ใช้ตรวจเพดานสัดส่วนเมื่อราคาบางตัวหาย
      // v1.46.0: ราคาที่เปลี่ยนแรงจนอาจเป็นการแตกพาร์/รวมพาร์ที่ Yahoo ยังไม่รายงาน = ไม่รู้มูลค่า ไม่อย่างนั้นน้ำหนักของหุ้นตัวอื่นเพี้ยน
      // หุ้นที่รู้อยู่แล้วว่าแตกพาร์ (splitPause) จำนวนหุ้นถูกแปลงแล้ว จึงยังนับมูลค่าได้
      const priceJumps = new Map<string, { before: number; after: number }>()
      for (const symbol of symbols) {
        const recent = (baselineTime.get(symbol) ?? 0) >= Date.now() - PRICE_BASELINE_MAX_MS
        const before = (recent ? baselineBySymbol.get(symbol)?.technical.lastClose : null) ?? premarket[symbol]?.regularMarketPrice
        const after = priceMap.get(symbol)
        if (before == null || after == null || !isSplitSizedJump(after, before)) continue
        if (splitPause(symbol, baselineTime.get(symbol) ?? 0, splitState.recorded, splitState.pending)) continue
        priceJumps.set(symbol, { before, after })
        priceMap.set(symbol, null)
      }
      // ยังเก็บราคาไว้วิเคราะห์ตัวมันเอง (อัตราไม่ปกติไม่พักคำแนะนำ) แต่ไม่นับมูลค่า
      const unvalued = new Set(unknownShareSymbols(splitState.pending))
      const valueOf = (symbol: string) => unvalued.has(symbol) ? null : priceMap.get(symbol) ?? null
      const latestStored = await loadLatestStoredAnalyses(supabase, { userId, portfolioId }, [...priceJumps.keys()])
      const knownPortfolioValue: number = rawHoldings.reduce((sum: number, h: any) => sum + (valueOf(String(h.symbol).toUpperCase()) ?? 0) * Number(h.shares), 0)
      const totalPortfolioValue = symbols.every(s => valueOf(s) != null) ? knownPortfolioValue : null
      const investablePortfolioValue = totalPortfolioValue === null ? null : totalPortfolioValue + Math.max(0, buyingPower)

      const inputs: PortfolioBatchHoldingInput[] = []
      for (const raw of rawHoldings as any[]) {
        const symbol = String(raw.symbol).toUpperCase()
        const baseline = baselineBySymbol.get(symbol)
        if (!baseline) continue
        const pm = premarket[symbol]
        // v1.46.0: ผลรอบก่อนกับราคาตอนนี้ต้องเป็นหุ้นหน่วยเดียวกัน ไม่อย่างนั้นคงผลเดิมไว้
        if (splitPause(symbol, baselineTime.get(symbol) ?? 0, splitState.recorded, splitState.pending)) {
          errors.push(`${symbol}: stock split waiting for confirmation or a new post-close result`)
          continue
        }
        const jump = priceJumps.get(symbol)
        if (jump) {
          // เจ้าของวิเคราะห์เองหลังรอบล่าสุดด้วยราคาที่ใกล้ราคานี้แล้ว = ผลนั้นยังใช้ได้ ไม่ทับด้วยป้าย
          if (keepsNewerResult(latestStored.get(symbol), baselineTime.get(symbol) ?? 0, jump.after)) {
            errors.push(`${symbol}: price moved like a stock split; kept the newer result`)
            continue
          }
          errors.push(`${symbol}: price moved like a stock split; previous result hidden`)
          const { error } = await savePriceJump(supabase, { userId, portfolioId }, symbol, baseline, jump)
          if (error) { failed++; errors.push(`${symbol}: ${error.message}`) }
          continue
        }
        const reasons = evaluatePremarketTriggers({
          price: pm?.preMarketPrice ?? null,
          changePct: pm?.changePct ?? null,
          support: baseline.technical.support ?? null,
          resistance: baseline.technical.resistance ?? null,
          earningsDaysUntil: earnings[symbol]?.earnings?.daysUntil ?? null,
          newRelevantNewsCount: news[symbol]?.length ?? 0,
        })
        if (!reasons.length) continue
        triggerReasons[symbol] = reasons
        const price = priceMap.get(symbol) ?? null
        // v1.45.2: ถามราคาไม่ทันเวลาของรอบและ Yahoo ก็ไม่มีราคา = คงผลเดิมไว้ ไม่บันทึกคำแนะนำที่ไม่มีราคา
        if (price === null && !quotes[symbol]) {
          failed++
          errors.push(`${symbol}: time limit reached before its price`)
          continue
        }
        const shares = Number(raw.shares)
        const cost = raw.cost_basis != null ? Number(raw.cost_basis) : null
        const mv = price != null && !unvalued.has(symbol) ? price * shares : null
        const tc = cost != null ? cost * shares : null
        const pnl = mv != null && tc != null ? mv - tc : null
        const holding: HoldingWithPrice = {
          id: raw.id, user_id: userId, symbol, shares, cost_basis: cost, notes: raw.notes ?? null,
          created_at: raw.created_at ?? '', updated_at: raw.updated_at ?? '', current_price: price,
          market_value: mv, total_cost: tc, pnl, pnl_pct: pnl != null && tc && tc > 0 ? (pnl / tc) * 100 : null,
          dayChange: pm?.changePct ?? quotes[symbol]?.dayChange ?? null, pe: quotes[symbol]?.pe ?? null,
          week52High: quotes[symbol]?.week52High ?? null, week52Low: quotes[symbol]?.week52Low ?? null,
          fundamentals: quotes[symbol]?.fundamentals ?? null,
        }
        inputs.push({
          holding, technical: baseline.technical, earnings: earnings[symbol]?.earnings ?? null, earningsStatus: earnings[symbol]?.status ?? 'unknown', news: news[symbol] ?? [],
          context: {
            mode: 'PREMARKET_TRIGGER', triggerReasons: reasons, baselineAction: baseline.recommendation.action,
            baselineSummary: baseline.summary, baselineAnalysedAt: baseline.analysedAt, priceSource: sourceMap.get(symbol) ?? 'Finnhub',
          },
        })
      }

      // v1.41.56: รอบนี้ใช้ technical ของรอบ post-close ซ้ำ — วัดอย่างเดียวว่า bar ของมันช้ากว่า session ที่ควรจบแล้ว ณ ตอนนี้กี่วัน
      // ตรวจทุกหุ้นที่มี baseline (ไม่ใช่เฉพาะตัวที่มีตัวกระตุ้น) เพื่อให้วันสงบก็เห็นความล่าช้า
      const baselineFreshness = summarizeStaleBars((rawHoldings as any[]).flatMap(raw => {
        const symbol = String(raw.symbol).toUpperCase()
        const baseline = baselineBySymbol.get(symbol)
        return baseline ? [barFreshnessItem(symbol, baseline.technical)] : []
      }))
      if (baselineFreshness.stale.length > 0 || baselineFreshness.unknown.length > 0 || !baselineFreshness.calendarCovered) {
        console.warn('[premarket-cron] baseline daily bars behind (sessions)', baselineFreshness)
      }

      if (!inputs.length) {
        users.push({ userId, portfolioId, holdings: rawHoldings.length, triggered: Object.keys(triggerReasons).length, processed, failed, rateLimited, triggerReasons, errors })
        continue
      }
      const tradeMap = await loadLatestSyncedTrades(supabase, { userId, portfolioId, symbols: inputs.map(i => i.holding.symbol), encryptionKey: process.env.SUPABASE_ENCRYPTION_KEY! })
      const batch = await analyzePortfolioBatch(inputs, buyingPower, totalPortfolioValue, topup.remaining, knownPortfolioValue)
      if (batch.error) {
        if (batch.error === 'RATE_LIMIT') rateLimited += inputs.length; else failed += inputs.length
        errors.push(batch.message ?? String(batch.error))
      } else {
        for (const input of inputs) {
          const symbol = input.holding.symbol
          const rawResult = batch.results[symbol]
          if (!rawResult) {
            failed++
            errors.push(`${symbol}: missing/invalid item in portfolio batch response`)
            continue
          }
          const executionGuarded = applyRecentTradeExecutionGuard({
            ...rawResult,
            analysisMode: 'PREMARKET_TRIGGER',
            priceSource: input.context?.priceSource ?? 'Finnhub',
            triggerReasons: input.context?.triggerReasons,
            baselineAction: input.context?.baselineAction,
            baselineAnalysedAt: input.context?.baselineAnalysedAt,
          }, tradeMap.get(symbol) ?? null, {
            currentPrice: input.holding.current_price,
            currentMarketValue: input.holding.market_value,
            investablePortfolioValue,
            atr14: input.technical.atr14 ?? null,
            completedSupport: input.technical.scannerSupport ?? input.technical.support ?? null,
            completedResistance: input.technical.scannerResistance ?? input.technical.resistance ?? null,
            completedVolumeRatio: input.technical.scannerVolumeRatio ?? null,
            trend: input.technical.trend,
            macdHistogram: input.technical.macd.histogram,
          })
          const result = applyPortfolioAiClaimGuard(executionGuarded)
          const save = await supabase.rpc('save_latest_manual_analysis', {
            p_user_id: userId,
            ...(portfolioId ? { p_portfolio_id: portfolioId } : {}),
            p_symbol: symbol,
            p_result: result,
            p_analysed_at: result.analysedAt,
          })
          if (save.error) { failed++; errors.push(`${symbol}: ${save.error.message}`) } else processed++
        }
      }
      users.push({ userId, portfolioId, holdings: rawHoldings.length, triggered: inputs.length, processed, failed, rateLimited, triggerReasons, errors })
    } catch (error) {
      console.error(`[premarket-cron] scope ${userId}/${portfolioId ?? 'legacy'} failed:`, error)
      failed++
      errors.push(error instanceof Error ? error.message : String(error))
      users.push({ userId, portfolioId, holdings: 0, triggered: Object.keys(triggerReasons).length, processed, failed, rateLimited, triggerReasons, errors })
    }
  }
  // v1.41.50: บันทึกสถานะรอบนี้ต่อผู้ใช้/พอร์ตแบบ best-effort (ตารางยังไม่มีก็แค่ log ไม่ทำให้ cron ล้ม)
  const runFinishedAt = new Date().toISOString()
  await recordCronRuns(supabase, users.map(scope => buildCronRunRow({
    userId: scope.userId,
    portfolioId: scope.portfolioId,
    mode: 'PREMARKET_TRIGGER',
    runDate: thaiDateString(runStartedAtMs),
    startedAt: new Date(runStartedAtMs).toISOString(),
    finishedAt: runFinishedAt,
    holdings: scope.holdings,
    processed: scope.processed,
    failed: scope.failed,
    rateLimited: scope.rateLimited,
    errors: scope.errors,
  })))

  return NextResponse.json({
    marketDate: marketClock.date,
    slot: 'PREMARKET_TRIGGER',
    executedAtEt: etTime,
    activeWindow: PREMARKET_CRON_WINDOW,
    portfolioMode,
    users,
  })
}

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { isProductionCronRequestAllowed } from '@/lib/supabase/runtime-safety.mjs'
import { isPortfolioFoundationMissing } from '@/lib/portfolio-context'
import { analyzePortfolioBatch, PortfolioBatchHoldingInput } from '@/lib/portfolio-batch'
import { loadTopupBudget } from '@/lib/topup-budget'
import { getTechnicalIndicators } from '@/lib/indicators'
import { getMultipleQuotesWithMetrics, finnhubSignal, FINNHUB_RUN_BUDGET_MS } from '@/lib/finnhub'
import { getHoldingEarnings } from '@/lib/holding-earnings'
import { isNewsRelevantToTarget } from '@/lib/news-relevance'
import { HoldingWithPrice, NewsItem } from '@/types'
import { applyRecentTradeExecutionGuard } from '@/lib/analysis-execution-guard'
import { applyPortfolioAiClaimGuard } from '@/lib/portfolio-ai-claim-guard'
import { loadLatestSyncedTrades } from '@/lib/synced-trade-context'
import { barFreshnessItem, hoursSinceLastSessionClose, isPostCloseRunWindow, lastCompletedSessionDate, summarizeStaleBars } from '@/lib/market-status'
import { resolveBuyingPower } from '@/lib/buying-power'
import { keepsNewerResult, unknownShareSymbols, withPendingSplits } from '@/lib/stock-splits'
import { loadLatestStoredAnalyses, loadPriceJumps, loadSplitState, savePriceJump } from '@/lib/stock-splits-server'
import { buildCronRunRow, recordCronRuns } from '@/lib/cron-run-status'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

function getThaiDateString(): string {
  const now = new Date()
  const thai = new Date(now.getTime() + 7 * 60 * 60 * 1000)
  return thai.toISOString().split('T')[0]
}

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
  if (!cronSecret) {
    console.error('[cron] CRON_SECRET is not configured')
    return NextResponse.json({ error: 'Cron is not configured' }, { status: 503 })
  }

  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // v1.41.57: รอบนี้รันหลังเที่ยงคืน ET (ให้ข้อมูลรายวันของวันนั้นมาทัน) จึงตัดสินจาก session ล่าสุดที่เพิ่งปิด ไม่ใช่วันที่ ET ปัจจุบัน
  const runNow = new Date()
  if (!isPostCloseRunWindow(runNow)) {
    return NextResponse.json({
      skipped: true,
      reason: 'No US session closed recently (market holiday or weekend)',
      lastSession: lastCompletedSessionDate(runNow),
      hoursSinceClose: hoursSinceLastSessionClose(runNow),
    })
  }

  const supabase = await createServiceClient()
  const analysisDate = getThaiDateString()
  const runStartedAt = new Date().toISOString()
  const finnhubDeadline = Date.now() + FINNHUB_RUN_BUDGET_MS

  // Code-first rollout compatibility: before v1.27.0 migration, portfolio_id does not exist.
  let portfolioMode = true
  let holdingRows: Array<{ user_id: unknown; portfolio_id?: unknown }> = []
  const scopedRows = await supabase
    .from('holdings')
    .select('user_id, portfolio_id')
    .gt('shares', 0)

  if (scopedRows.error) {
    if (!isPortfolioFoundationMissing(scopedRows.error)) {
      console.error('[cron] failed to list portfolio scopes:', scopedRows.error)
      return NextResponse.json({ error: 'ไม่สามารถโหลดรายชื่อพอร์ตได้' }, { status: 500 })
    }
    portfolioMode = false
    const legacyRows = await supabase.from('holdings').select('user_id').gt('shares', 0)
    if (legacyRows.error) {
      console.error('[cron] failed to list users:', legacyRows.error)
      return NextResponse.json({ error: 'ไม่สามารถโหลดรายชื่อพอร์ตได้' }, { status: 500 })
    }
    holdingRows = legacyRows.data ?? []
  } else {
    holdingRows = scopedRows.data ?? []
  }

  const scopes = uniqueScopes(holdingRows, portfolioMode)
  const summary: {
    userId: string
    portfolioId: string | null
    processed: number
    skipped: number
    failed: number
    rateLimited: number
    errors: string[]
  }[] = []

  for (const scope of scopes) {
    const { userId, portfolioId } = scope
    const errors: string[] = []
    let processed = 0
    let skipped = 0
    let failed = 0
    let rateLimited = 0

    try {
      const holdingArgs = portfolioId
        ? { p_user_id: userId, p_portfolio_id: portfolioId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
        : { p_user_id: userId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
      const { data: decrypted, error: decErr } = await supabase.rpc('get_decrypted_holdings', holdingArgs)
      if (decErr) throw new Error(`decrypt holdings: ${decErr.message}`)

      const heldRows = (decrypted ?? []).filter((h: any) => Number(h.shares) > 0)
      if (!heldRows.length) {
        summary.push({ userId, portfolioId, processed: 0, skipped: 0, failed: 0, rateLimited: 0, errors: [] })
        continue
      }

      // v1.46.0: หุ้นที่แตกพาร์แต่ยังไม่ยืนยัน = ไม่วิเคราะห์ (ต้นทุนคนละหน่วยกับราคา) แต่ยังนับน้ำหนักในพอร์ตให้ถูก
      const splitState = await loadSplitState(supabase, scope, heldRows)
      const splitPaused = new Set(splitState.pending.filter(split => split.blocking).map(split => split.symbol))
      if (splitPaused.size) errors.push(`stock split waiting for confirmation: ${[...splitPaused].sort().join(', ')}`)
      if (splitState.unchecked.length) console.warn(`[cron] stock split check unavailable for: ${splitState.unchecked.join(', ')}`)
      const rawHoldings = withPendingSplits<any>(heldRows, splitState.pending)

      const symbols: string[] = rawHoldings.map((h: any) => h.symbol)

      let existingQuery = supabase
        .from('daily_analyses')
        .select('symbol')
        .eq('user_id', userId)
        .eq('analysis_date', analysisDate)
        .is('error', null)
      if (portfolioId) existingQuery = existingQuery.eq('portfolio_id', portfolioId)
      const { data: existingToday, error: existingTodayError } = await existingQuery
      if (existingTodayError) throw new Error(`load existing analyses: ${existingTodayError.message}`)

      const alreadyAnalyzedSymbols = new Set((existingToday ?? []).map((r: any) => r.symbol as string))

      let settingsQuery = supabase.from('user_settings').select('dime_balance').eq('user_id', userId)
      if (portfolioId) settingsQuery = settingsQuery.eq('portfolio_id', portfolioId)
      const [settingsResponse, quotes, topup] = await Promise.all([
        settingsQuery.maybeSingle(),
        getMultipleQuotesWithMetrics(symbols, { deadline: finnhubDeadline, askMissingAgain: true }),
        loadTopupBudget(supabase, { userId, portfolioId }),
      ])
      if (settingsResponse.error) throw new Error(`load user settings: ${settingsResponse.error.message}`)
      const buyingPower = resolveBuyingPower(settingsResponse.data?.dime_balance)
      // v1.46.0: จำนวนหุ้นไม่แน่ชัด หรือราคาเปลี่ยนขนาดการแตกพาร์ = ไม่รู้มูลค่า ไม่อย่างนั้นน้ำหนักของหุ้นตัวอื่นเพี้ยน
      const { jumps, withoutBase } = await loadPriceJumps(supabase, scope, splitState.recorded, symbols.filter(symbol => !splitPaused.has(symbol.toUpperCase())), symbol => quotes[symbol]?.price)
      // Yahoo ตรวจไม่ได้ด้วย: ไม่วิเคราะห์และซ่อนผลเดิม (ถ้า Yahoo ตอบได้ ยังวิเคราะห์ตามปกติ ราคาตกจริงก็ยังได้คำแนะนำ)
      const uncheckedJumps = new Map([...jumps].filter(([symbol]) => splitState.unchecked.includes(symbol)))
      const unknownValue = new Set([...unknownShareSymbols(splitState.pending), ...jumps.keys()])
      const noBase = withoutBase.filter(symbol => splitState.unchecked.includes(symbol))
      if (noBase.length) errors.push(`stock split check unavailable and no earlier price to compare: ${noBase.join(', ')}`)
      // Yahoo ตอบได้แต่ราคาเปลี่ยนแรง: บันทึกชื่อไว้ให้รู้ว่าทำไมหุ้นอื่นอาจไม่ได้คำแนะนำซื้อ
      const notWeighed = [...jumps.keys()].filter(symbol => !uncheckedJumps.has(symbol))
      if (notWeighed.length) errors.push(`price moved like a split; value not counted for weights: ${notWeighed.join(', ')}`)

      const holdings: HoldingWithPrice[] = rawHoldings.map((h: any) => {
        const q = quotes[h.symbol]
        const price = q?.price ?? null
        const shares = Number(h.shares)
        const costBasis = h.cost_basis != null ? Number(h.cost_basis) : null
        const marketValue = price != null && !unknownValue.has(String(h.symbol).toUpperCase()) ? price * shares : null
        const totalCost = costBasis != null ? costBasis * shares : null
        const pnl = marketValue != null && totalCost != null ? marketValue - totalCost : null
        const pnlPct = pnl != null && totalCost ? (pnl / totalCost) * 100 : null
        return {
          id: h.id,
          user_id: userId,
          symbol: h.symbol,
          shares,
          cost_basis: costBasis,
          notes: h.notes ?? null,
          created_at: h.created_at ?? '',
          updated_at: h.updated_at ?? '',
          current_price: price,
          market_value: marketValue,
          total_cost: totalCost,
          pnl,
          pnl_pct: pnlPct,
          dayChange: q?.dayChange ?? null,
          pe: q?.pe ?? null,
          week52High: q?.week52High ?? null,
          week52Low: q?.week52Low ?? null,
        }
      })

      // v1.45.3: เฉพาะหุ้นที่รู้ราคา — ใช้ตรวจเพดานสัดส่วนเมื่อราคาบางตัวหาย
      const knownPortfolioValue = holdings.reduce((sum, h) => sum + (h.market_value ?? 0), 0)
      const totalPortfolioValue: number | null = holdings.some(h => h.market_value == null)
        ? null
        : knownPortfolioValue

      const investablePortfolioValue = totalPortfolioValue === null
        ? null
        : totalPortfolioValue + Math.max(0, buyingPower)

      const pendingHoldings = holdings.filter(h => !alreadyAnalyzedSymbols.has(h.symbol) && !splitPaused.has(h.symbol.toUpperCase()) && !uncheckedJumps.has(h.symbol.toUpperCase()))
      skipped = holdings.length - pendingHoldings.length
      const latestStored = await loadLatestStoredAnalyses(supabase, scope, [...uncheckedJumps.keys()])
      for (const [symbol, { jump, baseline, baselineAtMs }] of uncheckedJumps) {
        if (keepsNewerResult(latestStored.get(symbol), baselineAtMs, jump.after)) {
          errors.push(`${symbol}: stock split check unavailable and price moved like a split; kept the newer result`)
          continue
        }
        errors.push(`${symbol}: stock split check unavailable and price moved like a split; previous result hidden`)
        const { error } = await savePriceJump(supabase, scope, symbol, baseline, jump)
        if (error) { failed++; errors.push(`${symbol}: ${error.message}`) }
      }
      // v1.45.2: ถามราคาไม่ทันเวลาของรอบ = ไม่วิเคราะห์และไม่บันทึกผล (คำแนะนำที่ไม่มีราคาไม่ผ่านการตรวจเงินสด/เพดาน) นับเป็นไม่สำเร็จ
      const notReached = pendingHoldings.filter(h => !quotes[h.symbol.trim().toUpperCase()])
      if (notReached.length) {
        failed += notReached.length
        errors.push(`time limit: no price requested for ${notReached.map(h => h.symbol).join(', ')}`)
        console.error(`[cron] time limit reached before prices for: ${notReached.map(h => h.symbol).join(', ')}`)
      }
      const holdingsToAnalyze = pendingHoldings.filter(h => !notReached.includes(h))
      if (!holdingsToAnalyze.length) {
        summary.push({ userId, portfolioId, processed, skipped, failed, rateLimited, errors })
        continue
      }

      const analyzedSymbols = holdingsToAnalyze.map(h => h.symbol)
      const recentTradeBySymbol = await loadLatestSyncedTrades(supabase, {
        userId,
        portfolioId,
        symbols: analyzedSymbols,
        encryptionKey: process.env.SUPABASE_ENCRYPTION_KEY!,
      })

      const newsBySymbol = Date.now() < finnhubDeadline ? await fetchNewsForSymbols(analyzedSymbols) : {}
      // v1.45.2: ถามเป็นกลุ่มและลองซ้ำ 1 ครั้ง (เดิมถามทุกตัวพร้อมกันครั้งเดียว โหลดไม่ได้ถูกอ่านเป็นไม่มีงบ)
      const earningsPromise = getHoldingEarnings(supabase, { userId, portfolioId, symbols: analyzedSymbols, deadline: finnhubDeadline })
      const batchInputs: PortfolioBatchHoldingInput[] = await Promise.all(
        holdingsToAnalyze.map(async holding => {
          const [technical, earningsBySymbol] = await Promise.all([
            getTechnicalIndicators(holding.symbol),
            earningsPromise,
          ])
          const earnings = earningsBySymbol[holding.symbol.trim().toUpperCase()]
          return {
            holding,
            technical,
            earnings: earnings?.earnings ?? null,
            earningsStatus: earnings?.status ?? 'unknown',
            news: newsBySymbol[holding.symbol] ?? [],
          }
        })
      )

      // v1.41.56: วัดอย่างเดียว — บันทึกเมื่อ bar รายวันล่าสุดของตัวชี้วัดช้ากว่า session ที่ควรจบแล้ว หรือไม่มีข้อมูลเลย
      const barFreshness = summarizeStaleBars(batchInputs.map(input => barFreshnessItem(input.holding.symbol, input.technical)))
      if (barFreshness.stale.length > 0 || barFreshness.unknown.length > 0 || !barFreshness.calendarCovered) {
        console.warn('[daily-cron] stale daily bars (sessions behind)', barFreshness)
      }

      const technicalBySymbol = new Map(batchInputs.map(input => [input.holding.symbol, input.technical]))
      const batch = await analyzePortfolioBatch(batchInputs, buyingPower, totalPortfolioValue, topup.remaining, knownPortfolioValue)
      if (batch.error) {
        if (batch.error === 'RATE_LIMIT') rateLimited += holdingsToAnalyze.length
        else failed += holdingsToAnalyze.length
        errors.push(batch.message ?? `portfolio batch failed: ${batch.error}`)
        console.error(`[cron] portfolio batch ${userId}/${portfolioId ?? 'legacy'} failed: ${batch.error}`)
      } else {
        for (const holding of holdingsToAnalyze) {
          const rawResult = batch.results[holding.symbol]
          if (!rawResult) {
            failed++
            errors.push(`${holding.symbol}: missing/invalid item in portfolio batch response`)
            continue
          }

          const technical = technicalBySymbol.get(holding.symbol)
          const executionGuarded = applyRecentTradeExecutionGuard(
            rawResult,
            recentTradeBySymbol.get(holding.symbol) ?? null,
            technical
              ? {
                  currentPrice: holding.current_price,
                  currentMarketValue: holding.market_value,
                  investablePortfolioValue,
                  atr14: technical.atr14 ?? null,
                  completedSupport: technical.scannerSupport ?? null,
                  completedResistance: technical.scannerResistance ?? null,
                  completedVolumeRatio: technical.scannerVolumeRatio ?? null,
                  trend: technical.trend,
                  macdHistogram: technical.macd.histogram,
                }
              : null
          )
          const result = applyPortfolioAiClaimGuard(executionGuarded)

          const row = {
            user_id: userId,
            ...(portfolioId ? { portfolio_id: portfolioId } : {}),
            symbol: holding.symbol,
            analysis_date: analysisDate,
            price_at_analysis: holding.current_price,
            action: result.recommendation.action,
            result,
            used_model: result.usedModel ?? null,
            error: null,
          }
          const onConflict = portfolioId
            ? 'user_id,portfolio_id,symbol,analysis_date'
            : 'user_id,symbol,analysis_date'
          const { error: upsertErr } = await supabase
            .from('daily_analyses')
            .upsert(row, { onConflict })

          if (upsertErr) {
            failed++
            errors.push(`upsert ${holding.symbol}: ${upsertErr.message}`)
          } else {
            processed++
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[cron] scope ${userId}/${portfolioId ?? 'legacy'} failed:`, error)
      errors.push(message)
      failed++
    }

    summary.push({ userId, portfolioId, processed, skipped, failed, rateLimited, errors })
  }

  // v1.41.50: บันทึกสถานะรอบนี้ต่อผู้ใช้/พอร์ตแบบ best-effort (ตารางยังไม่มีก็แค่ log ไม่ทำให้ cron ล้ม)
  const runFinishedAt = new Date().toISOString()
  await recordCronRuns(supabase, summary.map(scope => buildCronRunRow({
    userId: scope.userId,
    portfolioId: scope.portfolioId,
    mode: 'DAILY_POST_CLOSE',
    runDate: analysisDate,
    startedAt: runStartedAt,
    finishedAt: runFinishedAt,
    holdings: null,
    processed: scope.processed,
    failed: scope.failed,
    rateLimited: scope.rateLimited,
    errors: scope.errors,
  })))

  return NextResponse.json({ analysisDate, portfolioMode, users: summary })
}

async function fetchNewsForSymbols(symbols: string[]): Promise<Record<string, NewsItem[]>> {
  const today = new Date()
  const from = new Date(today)
  from.setDate(from.getDate() - 3)
  const fromStr = from.toISOString().split('T')[0]
  const toStr = today.toISOString().split('T')[0]
  const bySymbol: Record<string, NewsItem[]> = {}

  await Promise.allSettled(symbols.map(async sym => {
    try {
      const res = await fetch(
        `https://finnhub.io/api/v1/company-news?symbol=${sym}&from=${fromStr}&to=${toStr}&token=${process.env.FINNHUB_API_KEY}`,
        { cache: 'no-store', signal: finnhubSignal() }
      )
      const news = await res.json()
      if (!Array.isArray(news)) {
        bySymbol[sym] = []
        return
      }

      const items: NewsItem[] = []
      for (const item of news.slice(0, 8)) {
        if (items.length >= 2) break
        if (!item.headline || !isNewsRelevantToTarget(item.headline, sym)) continue
        items.push({
          symbol: sym,
          headline: item.headline,
          headlineTh: item.headline,
          source: item.source ?? '',
          datetime: item.datetime ?? 0,
          url: item.url ?? '',
          impact: 'LOW',
        })
      }
      bySymbol[sym] = items
    } catch {
      bySymbol[sym] = []
    }
  }))

  return bySymbol
}

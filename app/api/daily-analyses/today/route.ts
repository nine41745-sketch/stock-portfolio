import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { noPortfolioResponse, resolveActivePortfolio } from '@/lib/portfolio-context'
import { isAnalysisStale, latestPortfolioChangeTimestamp, parseOptionalTimestamp } from '@/lib/analysis-freshness'
import { getResultTimestamp, shouldReplaceAnalysis } from '@/lib/latest-analysis'
import { DetailedAnalysisResult } from '@/types'

function getThaiDateString(): string {
  const now = new Date()
  const thai = new Date(now.getTime() + 7 * 60 * 60 * 1000)
  return thai.toISOString().split('T')[0]
}

function getThaiDateForTimestamp(timestampMs: number): string {
  const thai = new Date(timestampMs + 7 * 60 * 60 * 1000)
  return thai.toISOString().split('T')[0]
}

// GET /api/daily-analyses/today — latest analysis for holdings in the selected portfolio.
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const portfolio = await resolveActivePortfolio(user.id, supabase)
  if (portfolio.mode === 'empty') return noPortfolioResponse()

  let holdingsQuery = supabase
    .from('holdings')
    .select('symbol, shares, updated_at')
    .eq('user_id', user.id)
    .gt('shares', 0)
  if (portfolio.mode === 'portfolio') holdingsQuery = holdingsQuery.eq('portfolio_id', portfolio.portfolioId)
  const { data: holdingRows, error: holdingsError } = await holdingsQuery

  if (holdingsError) {
    console.error('[daily-analyses] holdings query failed:', holdingsError)
    return NextResponse.json({ error: 'โหลดรายการหุ้นปัจจุบันไม่สำเร็จ' }, { status: 500 })
  }

  const activeSymbols = [...new Set((holdingRows ?? []).map(row => row.symbol as string).filter(Boolean))]
  const holdingUpdatedAtBySymbol = new Map<string, number>()
  // v1.41.77: จำนวนหุ้นที่ถือ (รวมทุกพอร์ตเมื่อดูรวม) ใช้คำนวณไม้ขั้นต่ำของกลุ่ม "รอเงินเพื่อช้อน"
  const heldShares: Record<string, number> = {}
  for (const row of holdingRows ?? []) {
    const symbol = String(row.symbol ?? '').toUpperCase()
    if (!symbol) continue
    holdingUpdatedAtBySymbol.set(symbol, parseOptionalTimestamp(row.updated_at as string | null))
    const shares = Number(row.shares)
    if (Number.isFinite(shares) && shares > 0) heldShares[symbol] = (heldShares[symbol] ?? 0) + shares
  }

  if (activeSymbols.length === 0) {
    return NextResponse.json({
      analyses: {},
      analysisDates: {},
      heldSymbols: [],
      heldShares: {},
      latestDailyAnalysisDate: null,
      analysisDate: getThaiDateString(),
      staleSymbols: [],
      latestPortfolioChangeAt: null,
    })
  }

  let dailyQuery = supabase
    .from('daily_analyses')
    .select('symbol, result, analysis_date')
    .eq('user_id', user.id)
    .in('symbol', activeSymbols)
    .is('error', null)
    .order('analysis_date', { ascending: false })
    .limit(500)
  let manualQuery = supabase
    .from('manual_latest_analyses')
    .select('symbol, result, analysed_at')
    .eq('user_id', user.id)
    .in('symbol', activeSymbols)
  let settingsQuery = supabase
    .from('user_settings')
    .select('portfolio_updated_at, cash_updated_at')
    .eq('user_id', user.id)

  if (portfolio.mode === 'portfolio') {
    dailyQuery = dailyQuery.eq('portfolio_id', portfolio.portfolioId)
    manualQuery = manualQuery.eq('portfolio_id', portfolio.portfolioId)
    settingsQuery = settingsQuery.eq('portfolio_id', portfolio.portfolioId)
  }

  const [dailyResponse, manualResponse, settingsResponse] = await Promise.all([
    dailyQuery,
    manualQuery,
    settingsQuery.maybeSingle(),
  ])

  if (dailyResponse.error) {
    console.error('[daily-analyses] daily query failed:', dailyResponse.error)
    return NextResponse.json({ error: 'โหลดผลวิเคราะห์ไม่สำเร็จ' }, { status: 500 })
  }
  if (manualResponse.error) {
    console.warn('[daily-analyses] manual_latest_analyses unavailable:', manualResponse.error.message)
  }
  if (settingsResponse.error) {
    console.warn('[daily-analyses] freshness clock unavailable:', settingsResponse.error.message)
  }

  const activeSet = new Set(activeSymbols)
  const analyses: Record<string, DetailedAnalysisResult> = {}
  const analysisDates: Record<string, string> = {}
  const latestTimes: Record<string, number> = {}
  // v1.41.48: วันที่ล่าสุดของรอบ cron รายวันเท่านั้น (ไม่รวม premarket/วิเคราะห์เอง) ใช้เป็นเกณฑ์แบนเนอร์ "ผลยังเป็นของรอบก่อน"
  let latestDailyAnalysisDate: string | null = null

  for (const row of dailyResponse.data ?? []) {
    const symbol = row.symbol as string
    if (!activeSet.has(symbol)) continue
    const result = row.result as DetailedAnalysisResult
    const analysisDate = row.analysis_date as string
    if (analysisDate && (!latestDailyAnalysisDate || analysisDate > latestDailyAnalysisDate)) latestDailyAnalysisDate = analysisDate
    const timestamp = getResultTimestamp(result, `${analysisDate}T00:00:00+07:00`)
    if (!shouldReplaceAnalysis(latestTimes[symbol], timestamp)) continue
    // v1.41.49: แถว daily เก่าก่อนมี analysisMode ให้แสดงเป็นรอบหลังตลาดปิด (ออบเจกต์ใหม่ ไม่แก้ข้อมูลใน DB)
    analyses[symbol] = result && !result.analysisMode ? { ...result, analysisMode: 'DAILY_POST_CLOSE' } : result
    analysisDates[symbol] = analysisDate
    latestTimes[symbol] = timestamp
  }

  if (!manualResponse.error) {
    for (const row of manualResponse.data ?? []) {
      const symbol = row.symbol as string
      if (!activeSet.has(symbol)) continue
      const result = row.result as DetailedAnalysisResult
      const analysedAt = row.analysed_at as string
      const timestamp = getResultTimestamp(result, analysedAt)
      if (!shouldReplaceAnalysis(latestTimes[symbol], timestamp)) continue
      analyses[symbol] = result
      analysisDates[symbol] = getThaiDateForTimestamp(timestamp)
      latestTimes[symbol] = timestamp
    }
  }

  // Hard-stale only the holding that actually changed. Portfolio/cash clocks remain available as
  // context metadata, but a SOFI trade must not invalidate every unrelated symbol in the portfolio.
  const staleSymbols = Object.keys(analyses)
    .filter(symbol => {
      if (!activeSet.has(symbol)) return false
      const holdingChangedAt = holdingUpdatedAtBySymbol.get(symbol) ?? 0
      return isAnalysisStale(latestTimes[symbol] ?? 0, holdingChangedAt)
    })
    .sort()

  const freshnessData = settingsResponse.error ? null : settingsResponse.data
  const latestContextChangeMs = latestPortfolioChangeTimestamp(
    freshnessData?.portfolio_updated_at ?? null,
    freshnessData?.cash_updated_at ?? null
  )
  const latestHoldingChangeMs = Math.max(0, ...holdingUpdatedAtBySymbol.values())
  const latestChangeMs = Math.max(latestContextChangeMs, latestHoldingChangeMs)

  // v1.41.50: สถานะรอบ cron รายวันล่าสุดของพอร์ตนี้ (ตาราง analysis_cron_runs; อ่านด้วย client ของผู้ใช้ตาม RLS)
  // ยังไม่ได้รัน migration หรืออ่านไม่ได้ = null ไม่ทำให้ผลวิเคราะห์โหลดไม่ขึ้น
  let cronRunQuery = supabase
    .from('analysis_cron_runs')
    .select('run_date, finished_at, status, processed, failed, rate_limited')
    .eq('user_id', user.id)
    .eq('mode', 'DAILY_POST_CLOSE')
    .order('finished_at', { ascending: false })
    .limit(1)
  if (portfolio.mode === 'portfolio') cronRunQuery = cronRunQuery.eq('portfolio_id', portfolio.portfolioId)
  const cronRunResponse = await cronRunQuery.maybeSingle()
  if (cronRunResponse.error) {
    console.warn('[daily-analyses] cron run status unavailable:', cronRunResponse.error.message)
  }
  const latestDailyCronRun = cronRunResponse.error ? null : cronRunResponse.data ?? null

  return NextResponse.json({
    analyses,
    analysisDates,
    // v1.41.51: หุ้นที่ถืออยู่ (shares > 0) ให้หน้าคำแนะนำวันนี้แสดงตัวที่ยังไม่มีผลวิเคราะห์ด้วย
    heldSymbols: [...activeSymbols].sort(),
    heldShares,
    latestDailyAnalysisDate,
    latestDailyCronRun,
    analysisDate: getThaiDateString(),
    staleSymbols,
    latestPortfolioChangeAt: latestChangeMs > 0 ? new Date(latestChangeMs).toISOString() : null,
  }, { headers: { 'Cache-Control': 'no-store' } })
}

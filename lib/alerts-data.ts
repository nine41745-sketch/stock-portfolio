import { createServiceClient } from '@/lib/supabase/server'
import { getMultipleQuotes, getUpcomingEarningsStatusForSymbols, type UpcomingEarnings } from '@/lib/finnhub'
import type { EarningsStatus } from '@/lib/earnings-status'
import { getTechnicalIndicators } from '@/lib/indicators'
import { buildAlerts, summarizeAlerts, type AlertInput, type AlertItem } from '@/lib/alerts'
import { getMultipleAllTimeHigh, type AllTimeHighSnapshot } from '@/lib/all-time-high'
import {
  getMacroEvents,
  makeEarningsEvent,
  sortCalendarEvents,
  MARKET_CALENDAR_METADATA,
  type MarketCalendarEvent,
} from '@/lib/market-calendar'

interface HoldingRow {
  symbol?: unknown
}

interface TradePlanRow {
  symbol?: unknown
  status?: unknown
  stop_loss?: unknown
  target1?: unknown
  target2?: unknown
}

interface ActivePlanLevels {
  stopLoss: number | null
  target1: number | null
  target2: number | null
}

export interface AlertsCalendarPayload {
  generatedAt: string
  trackedSymbols: string[]
  alerts: AlertItem[]
  summary: ReturnType<typeof summarizeAlerts>
  events: MarketCalendarEvent[]
  /** Tracked symbols whose next earnings date is not published yet (a failed lookup is a warning instead). */
  earningsWithoutDate: string[]
  warnings: string[]
  methodology: {
    scope: string
    stopTarget: string
    supportResistance: string
    importantSupport: string
    breakout: string
    ath: string
    earnings: string
    persistence: string
    macroCalendar: string
    sideEffects: string
  }
  calendarMetadata: typeof MARKET_CALENDAR_METADATA
}

const MAX_SYMBOLS = 25

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function activeStatus(value: unknown): boolean {
  const status = String(value ?? '').toUpperCase()
  return status === 'WAITING' || status === 'ENTERED'
}

function emptyLevels(): ActivePlanLevels {
  return { stopLoss: null, target1: null, target2: null }
}

export async function loadAlertsCalendarData(
  userId: string,
  portfolioId: string | null = null,
): Promise<AlertsCalendarPayload> {
  const serviceClient = await createServiceClient()
  const holdingArgs = portfolioId
    ? { p_user_id: userId, p_portfolio_id: portfolioId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
    : { p_user_id: userId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
  const planArgs = portfolioId
    ? { p_user_id: userId, p_portfolio_id: portfolioId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
    : { p_user_id: userId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
  const [holdingsResult, plansResult] = await Promise.all([
    serviceClient.rpc('get_decrypted_holdings', holdingArgs),
    serviceClient.rpc('get_decrypted_trade_plans', planArgs),
  ])

  if (holdingsResult.error) {
    throw new Error(`holdings:${holdingsResult.error.code ?? holdingsResult.error.message}`)
  }

  const warnings: string[] = []
  const holdingSymbols = ((holdingsResult.data ?? []) as HoldingRow[])
    .map(row => String(row.symbol ?? '').trim().toUpperCase())
    .filter(Boolean)

  const planLevels = new Map<string, ActivePlanLevels>()
  if (plansResult.error) {
    warnings.push('อ่าน Trade Plan ไม่ได้ — Stop/Target alerts อาจไม่ครบ แต่ Holdings alerts ยังทำงาน')
  } else {
    for (const row of (plansResult.data ?? []) as TradePlanRow[]) {
      if (!activeStatus(row.status)) continue
      const symbol = String(row.symbol ?? '').trim().toUpperCase()
      if (!symbol) continue
      const levels = planLevels.get(symbol) ?? emptyLevels()
      const status = String(row.status ?? '').toUpperCase()
      const stop = asNumber(row.stop_loss)
      const target1 = asNumber(row.target1)
      const target2 = asNumber(row.target2)

      planLevels.set(symbol, {
        stopLoss: status === 'ENTERED' && stop !== null && stop > 0 ? stop : levels.stopLoss,
        target1: target1 !== null && target1 > 0 ? target1 : levels.target1,
        target2: target2 !== null && target2 > 0 ? target2 : levels.target2,
      })
    }
  }

  const allSymbols = Array.from(new Set([...holdingSymbols, ...planLevels.keys()])).sort()
  const trackedSymbols = allSymbols.slice(0, MAX_SYMBOLS)
  if (allSymbols.length > MAX_SYMBOLS) {
    warnings.push(`จำกัดการประมวลผล ${MAX_SYMBOLS} Ticker แรกเพื่อคุม external API load`)
  }

  const quotesPromise = trackedSymbols.length
    ? getMultipleQuotes(trackedSymbols)
    : Promise.resolve({} as Record<string, number>)
  const technicalsPromise = Promise.all(trackedSymbols.map(async symbol => ({
    symbol,
    technical: await getTechnicalIndicators(symbol),
  })))
  // v1.45.1: after the prices, like the pre-market run, so both do not count against the same second of the Finnhub limit
  const earningsPromise = trackedSymbols.length
    ? quotesPromise.then(() => getUpcomingEarningsStatusForSymbols(trackedSymbols))
    : Promise.resolve({} as Record<string, EarningsStatus>)
  const athPromise = trackedSymbols.length
    ? getMultipleAllTimeHigh(trackedSymbols)
    : Promise.resolve({} as Record<string, AllTimeHighSnapshot>)

  const [quotes, marketData, earningsBySymbol, athBySymbol] = await Promise.all([
    quotesPromise,
    technicalsPromise,
    earningsPromise,
    athPromise,
  ])

  const alertInputs: AlertInput[] = []
  const earningsEvents: MarketCalendarEvent[] = []

  for (const entry of marketData) {
    const levels = planLevels.get(entry.symbol) ?? emptyLevels()
    const price = quotes[entry.symbol] ?? entry.technical.lastClose ?? null
    const earnings: UpcomingEarnings | null = earningsBySymbol[entry.symbol]?.earnings ?? null

    alertInputs.push({
      symbol: entry.symbol,
      price,
      support: entry.technical.scannerSupport,
      importantSupport: entry.technical.importantSupport,
      resistance: entry.technical.scannerResistance,
      volumeRatio: entry.technical.scannerVolumeRatio,
      stopLoss: levels.stopLoss,
      target1: levels.target1,
      target2: levels.target2,
      allTimeHigh: athBySymbol[entry.symbol]?.allTimeHigh ?? null,
      earnings,
    })

    if (earnings && earnings.daysUntil >= 0 && earnings.daysUntil <= 60) {
      earningsEvents.push(makeEarningsEvent(entry.symbol, earnings))
    }
    if (price === null) warnings.push(`${entry.symbol}: ไม่มีราคาปัจจุบัน จึงข้าม Price-level alerts`)
  }

  const earningsUnknown = trackedSymbols.filter(symbol => earningsBySymbol[symbol]?.status === 'unknown')
  if (earningsUnknown.length) {
    warnings.push(`โหลดวันประกาศงบไม่สำเร็จ: ${earningsUnknown.join(', ')} — คำเตือนงบของหุ้นเหล่านี้อาจไม่ขึ้น`)
  }

  const alerts = buildAlerts(alertInputs)
  const today = new Date().toISOString().slice(0, 10)
  const events = sortCalendarEvents([
    ...getMacroEvents(today, 120),
    ...earningsEvents,
  ])

  return {
    generatedAt: new Date().toISOString(),
    trackedSymbols,
    alerts,
    summary: summarizeAlerts(alerts),
    events,
    earningsWithoutDate: trackedSymbols.filter(symbol => earningsBySymbol[symbol]?.status === 'none'),
    warnings,
    methodology: {
      scope: portfolioId
        ? 'Tracks Holdings plus active WAITING/ENTERED Trade Plans in the selected portfolio, capped at 25 symbols per request.'
        : 'Tracks current Holdings plus active WAITING/ENTERED Trade Plans, capped at 25 symbols per request.',
      stopTarget: 'Stop alert uses ENTERED Trade Plan stop only; Target uses active WAITING/ENTERED Trade Plan targets.',
      supportResistance: 'Near Support and Breakout use scanner support/resistance derived from completed historical bars.',
      importantSupport: 'Important Support is a repeated swing-low zone: at least 2 touches clustered within 1.5% over up to 120 completed sessions. Near = within 3%; below the level = broken.',
      breakout: 'Breakout means current price is above scanner resistance; Volume Ratio >= 1.20x is highlighted but not required.',
      ath: 'ATH uses Yahoo Finance maximum available monthly High history; the live alert fires only when current price is at/within 0.10% of that level.',
      earnings: 'Upcoming earnings are looked up per symbol from the Finnhub calendar (cached for 6 hours) and alerts fire inside 7 days; calendar includes up to 60 days.',
      persistence: 'Live derived Notification Center only; v1.25.0 does not persist read/unread or custom alert thresholds.',
      macroCalendar: 'CPI/FOMC dates use a static snapshot of official published BLS/Federal Reserve schedules.',
      sideEffects: 'Read-only; does not mutate Holdings, Transactions, Trade Plans, Cash, AI, Scanner, Cron, or Track Record.',
    },
    calendarMetadata: MARKET_CALENDAR_METADATA,
  }
}

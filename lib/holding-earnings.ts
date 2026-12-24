import type { SupabaseClient } from '@supabase/supabase-js'
import { storedUpcomingEarnings, type EarningsStatus } from '@/lib/earnings-status'
import { getUpcomingEarningsStatusForSymbols } from '@/lib/finnhub'

const STORED_LOOKBACK_DAYS = 30

/**
 * v1.45.2: earnings dates for an analysis of held stocks (both automatic runs and the manual one).
 * When the lookup fails after its retry, the date kept in this portfolio's latest analysis is used while it is still ahead.
 * Only the latest one counts: an older row may hold a date the company has since moved.
 * Without one the status stays 'unknown', which is never the same as "no earnings".
 */
export async function getHoldingEarnings(
  supabase: SupabaseClient,
  scope: { userId: string; portfolioId: string | null; symbols: string[]; deadline?: number },
  now: Date = new Date(),
): Promise<Record<string, EarningsStatus>> {
  const statuses = await getUpcomingEarningsStatusForSymbols(scope.symbols, { deadline: scope.deadline })
  const missing = scope.symbols.filter(symbol => statuses[symbol.trim().toUpperCase()]?.status === 'unknown')
  if (!missing.length) return statuses

  try {
    let query = supabase
      .from('daily_analyses')
      .select('symbol, analysis_date, earnings:result->earnings')
      .eq('user_id', scope.userId)
      .in('symbol', missing)
      .is('error', null)
      .gte('analysis_date', new Date(now.getTime() - STORED_LOOKBACK_DAYS * 86400000).toISOString().slice(0, 10))
      .order('analysis_date', { ascending: false })
      .limit(500)
    if (scope.portfolioId) query = query.eq('portfolio_id', scope.portfolioId)
    const { data, error } = await query
    if (error) throw new Error(error.message)

    const restored: string[] = []
    const latestSeen = new Set<string>()
    for (const row of (data ?? []) as Array<{ symbol: unknown; earnings: unknown }>) {
      const symbol = String(row.symbol ?? '').trim().toUpperCase()
      if (statuses[symbol]?.status !== 'unknown' || latestSeen.has(symbol)) continue
      latestSeen.add(symbol)
      const earnings = storedUpcomingEarnings(row.earnings, now)
      if (!earnings) continue
      statuses[symbol] = { status: 'found', earnings }
      restored.push(symbol)
    }
    if (restored.length) console.warn(`[earnings] used the date from an earlier analysis for: ${restored.join(', ')}`)
  } catch (error) {
    // Best effort: without the stored date the analysis goes on with 'unknown'.
    console.error('[earnings] stored date lookup failed:', error instanceof Error ? error.message : error)
  }
  return statuses
}

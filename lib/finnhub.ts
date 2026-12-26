import { discoveryFetch, type DiscoveryProviderContext } from '@/lib/discovery-deadline'
import { resolveUpcomingEarningsStatus, type EarningsStatus } from '@/lib/earnings-status'
import type { FinnhubQuote, FundamentalMetrics } from '@/types'
import { selectPe, type PeKind } from '@/lib/pe-kind'
import { sanitizeWeek52 } from '@/lib/week52'

const BASE = 'https://finnhub.io/api/v1'
const KEY  = process.env.FINNHUB_API_KEY!

// Keep bursts bounded: every multi-symbol helper here works in small groups.
const CHUNK_SIZE = 6
const CHUNK_DELAY_MS = 250
// Finnhub refuses requests above its per-second limit; one second later there is room again.
const RETRY_DELAY_MS = 1100
// v1.45.1: a request that never answers must not hold a page or an automatic run until the function limit (60 s).
const REQUEST_TIMEOUT_MS = 5000
// No new group of earnings lookups starts after this, so slow answers plus the retry cannot use up the run either.
const EARNINGS_BUDGET_MS = 15_000
// v1.45.2: one automatic run stops starting new Finnhub requests this long after it began (all portfolios together),
// which leaves the rest of its 60 seconds for the AI and for saving the results.
export const FINNHUB_RUN_BUDGET_MS = 30_000
const delay = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Time limit for one Finnhub request, combined with the caller's own signal when there is one. */
export function finnhubSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function normalizeSymbols(symbols: string[]): string[] {
  return Array.from(new Set(symbols.map(symbol => symbol.trim().toUpperCase()).filter(Boolean)))
}

export interface StockMetrics {
  pe: number | null
  peKind?: PeKind | null
  week52High: number | null
  week52Low: number | null
  // v1.47.0: null = the request failed
  fundamentals: FundamentalMetrics | null
}

// v1.47.0: `cashFlowPerShareQuarterly` is the free cash flow of the last 12 months per share; its sign matched SEC filings for
// EOSE, NOW, ORCL, RKLB, VRT and WDC (2026-12-27). Do not use `cashFlowPerShareTTM` (wrong sign for WDC and ORCL) or
// `pfcfShareTTM` (positive for ORCL while its free cash flow was negative).
function selectFundamentals(m: Record<string, unknown>): FundamentalMetrics {
  const value = (field: string) => typeof m[field] === 'number' && Number.isFinite(m[field]) ? m[field] : null
  return {
    grossMarginPct: value('grossMarginTTM'),
    fcfPerShare: value('cashFlowPerShareQuarterly'),
    revenueGrowthPct: value('revenueGrowthTTMYoy'),
  }
}

// `fresh` skips the Next data cache. The default 60s revalidate is stale-while-revalidate, so the first
// request after a long idle period (e.g. a weekend) can still be served the previous session's price.
// Buy-decision paths (Stock Check / Today Opportunities) must pass fresh: true.
export async function getQuote(symbol: string, signal?: AbortSignal, options?: { fresh?: boolean }): Promise<FinnhubQuote | null> {
  if (!KEY) return null
  try {
    const res = await fetch(`${BASE}/quote?symbol=${encodeURIComponent(symbol)}&token=${KEY}`, {
      ...(options?.fresh ? { cache: 'no-store' as const } : { next: { revalidate: 60 } }),
      signal: finnhubSignal(signal),
    })
    if (!res.ok) return null
    const d = await res.json()
    if (!d.c) return null
    return d as FinnhubQuote
  } catch { return null }
}

export interface QuoteObservation {
  price: number | null
  source: 'Finnhub'
  fetchedAt: string
  providerTimestamp: string | null
  freshness: 'fresh' | 'stale' | 'unknown' | 'unavailable'
}

// Explicitly requested, bounded quote snapshot for Watchlist alerts. Do not poll or
// fetch automatically on page load; getQuote's Next cache is limited to 60 seconds.
export async function getQuoteObservations(symbols: string[], options?: { signal?: AbortSignal }): Promise<Record<string, QuoteObservation>> {
  const fetchedAt = new Date().toISOString()
  const uniqueSymbols = normalizeSymbols(symbols)
  const result: Record<string, QuoteObservation> = {}

  for (let i = 0; i < uniqueSymbols.length; i += CHUNK_SIZE) {
    if (options?.signal?.aborted) {
      for (const symbol of uniqueSymbols.slice(i)) {
        result[symbol] = { price: null, source: 'Finnhub', fetchedAt, providerTimestamp: null, freshness: 'unavailable' }
      }
      break
    }
    const chunk = uniqueSymbols.slice(i, i + CHUNK_SIZE)
    const settled = await Promise.allSettled(chunk.map(async symbol => ({ symbol, quote: await getQuote(symbol, options?.signal) })))
    for (let index = 0; index < settled.length; index += 1) {
      const symbol = chunk[index]
      const entry = settled[index]
      const quote = entry.status === 'fulfilled' ? entry.value.quote : null
      const price = quote && Number.isFinite(Number(quote.c)) && Number(quote.c) > 0 ? Number(quote.c) : null
      const providerTime = quote && Number.isFinite(Number(quote.t)) && Number(quote.t) > 0
        ? new Date(Number(quote.t) * 1000)
        : null
      const providerTimestamp = providerTime && Number.isFinite(providerTime.getTime()) ? providerTime.toISOString() : null
      const ageMs = providerTime ? Date.now() - providerTime.getTime() : null
      result[symbol] = {
        price,
        source: 'Finnhub',
        fetchedAt,
        providerTimestamp,
        freshness: price === null ? 'unavailable' : ageMs === null ? 'unknown' : ageMs > 24 * 60 * 60 * 1000 ? 'stale' : 'fresh',
      }
    }
    if (i + CHUNK_SIZE < uniqueSymbols.length) await delay(CHUNK_DELAY_MS)
  }

  return result
}

async function getBasicMetrics(symbol: string): Promise<StockMetrics> {
  try {
    const res = await fetch(`${BASE}/stock/metric?symbol=${symbol}&metric=all&token=${KEY}`, { next: { revalidate: 1800 }, signal: finnhubSignal() })
    if (!res.ok) return { pe: null, peKind: null, week52High: null, week52Low: null, fundamentals: null }
    const d = await res.json()
    const m = d?.metric ?? {}
    return {
      ...selectPe(m),
      week52High: m['52WeekHigh'] ?? null,
      week52Low:  m['52WeekLow']  ?? null,
      fundamentals: selectFundamentals(m),
    }
  } catch { return { pe: null, peKind: null, week52High: null, week52Low: null, fundamentals: null } }
}

export async function getStockMetrics(symbol: string): Promise<StockMetrics> {
  const basic = await getBasicMetrics(symbol)
  return basic
}

export async function getMultipleQuotes(symbols: string[]): Promise<Record<string, number>> {
  const result: Record<string, number> = {}
  const uniqueSymbols = normalizeSymbols(symbols)

  for (let i = 0; i < uniqueSymbols.length; i += CHUNK_SIZE) {
    const chunk = uniqueSymbols.slice(i, i + CHUNK_SIZE)
    const settled = await Promise.allSettled(
      chunk.map(async sym => {
        const q = await getQuote(sym)
        return { sym, price: q?.c ?? null }
      })
    )

    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value.price !== null) {
        result[item.value.sym] = item.value.price
      }
    }

    if (i + CHUNK_SIZE < uniqueSymbols.length) await delay(CHUNK_DELAY_MS)
  }

  return result
}

type QuoteWithMetrics = { price: number | null; dayChange: number | null } & StockMetrics
const EMPTY_QUOTE: QuoteWithMetrics = { price: null, dayChange: null, pe: null, peKind: null, week52High: null, week52Low: null, fundamentals: null }

async function fetchOneWithMetrics(sym: string): Promise<QuoteWithMetrics> {
  try {
    const [q, m] = await Promise.all([getQuote(sym), getStockMetrics(sym)])
    const currentPrice = q?.c ?? null

    // validate 52W: ค่าที่ห่างจากราคาปัจจุบันมากเกินไปถือว่าผิด currency (ดู lib/week52.ts)
    const { week52High, week52Low } = sanitizeWeek52(currentPrice, m.week52High, m.week52Low)

    return {
      price: currentPrice,
      dayChange: q?.dp ?? null,
      pe: m.pe,
      peKind: m.peKind ?? null,
      week52High,
      week52Low,
      fundamentals: m.fundamentals,
    }
  } catch {
    return { ...EMPTY_QUOTE }
  }
}

// ดึงราคา + metrics แบบ parallel เป็น chunk ๆ ละ CHUNK_SIZE ตัว
// เร็วกว่า sequential loop เดิมมาก และช่วยลด request burst ไปยัง Finnhub
// v1.45.2: options เฉพาะรอบอัตโนมัติ — deadline (epoch ms) หลังเวลานี้ไม่เริ่มกลุ่มใหม่ (ตัวที่ถามไม่ทันจะไม่มีในผลลัพธ์ ต่างจากถามแล้วไม่ได้ราคาซึ่งเป็น price: null), askMissingAgain ลองตัวที่ไม่ได้ราคาอีก 1 ครั้ง
export async function getMultipleQuotesWithMetrics(
  symbols: string[],
  { deadline = Infinity, askMissingAgain = false }: { deadline?: number; askMissingAgain?: boolean } = {},
): Promise<Record<string, QuoteWithMetrics>> {
  const uniqueSymbols = normalizeSymbols(symbols)
  const result: Record<string, QuoteWithMetrics> = {}

  const ask = async (list: string[]) => {
    for (let i = 0; i < list.length && Date.now() < deadline; i += CHUNK_SIZE) {
      const chunk = list.slice(i, i + CHUNK_SIZE)
      const chunkResults = await Promise.all(chunk.map(sym => fetchOneWithMetrics(sym)))
      chunk.forEach((sym, idx) => { result[sym] = chunkResults[idx] })

      if (i + CHUNK_SIZE < list.length) await delay(CHUNK_DELAY_MS)
    }
  }

  await ask(uniqueSymbols)
  const missing = askMissingAgain ? uniqueSymbols.filter(sym => result[sym]?.price === null) : []
  if (missing.length && Date.now() < deadline) {
    await delay(RETRY_DELAY_MS)
    await ask(missing)
  }

  return result
}

export interface UpcomingEarnings {
  date: string          // YYYY-MM-DD
  daysUntil: number
  hour: string | null    // 'bmo' (before market open) | 'amc' (after close) | 'dmh' (during hours) | null
}

function fmtDate(d: Date): string {
  return d.toISOString().split('T')[0]
}

// เช็ควันประกาศผลประกอบการที่ใกล้ที่สุด — ใช้เตือนความเสี่ยงก่อน AI วิเคราะห์
// (technical indicators ไม่มีความหมายถ้าราคาจะเหวี่ยงแรงจากงบที่กำลังจะออก)
export async function getUpcomingEarnings(symbol: string, context?: DiscoveryProviderContext): Promise<UpcomingEarnings | null> {
  const result = await getUpcomingEarningsStatus(symbol, context)
  return result.status === 'found' ? result.earnings : null
}

export async function getUpcomingEarningsStatus(symbol: string, context?: DiscoveryProviderContext): Promise<EarningsStatus> {
  try {
    const today = new Date()
    const to = new Date(today)
    to.setDate(to.getDate() + 60)

    const url = `${BASE}/calendar/earnings?from=${fmtDate(today)}&to=${fmtDate(to)}&symbol=${symbol}&token=${KEY}`
    const res = context ? null : await fetch(url, { next: { revalidate: 21600 }, signal: finnhubSignal() })
    if (res && !res.ok) return { status: 'unknown', earnings: null }

    const data = context
      ? await discoveryFetch(context, url, async response => ({ ok: response.ok, earningsCalendar: await response.json().then(body => body?.earningsCalendar) }))
      : { ok: res!.ok, ...(await res!.json()) }
    return resolveUpcomingEarningsStatus(data, today)
  } catch (e) {
    if (!context) console.error(`[finnhub] getUpcomingEarnings error for ${symbol}:`, e)
    if (context) throw e
    return { status: 'unknown', earnings: null }
  }
}

// v1.44.11: many symbols are asked one by one, in small groups. The former single request for the whole market
// came back incomplete: symbols that report earlier in the 60-day window were missing without any error.
// Each answer is cached for 6 hours. A failed lookup is tried once more, then stays 'unknown' instead of reading as
// "no earnings", and the log names it. Symbols not reached within EARNINGS_BUDGET_MS are 'unknown' as well.
export async function getUpcomingEarningsStatusForSymbols(symbols: string[], options?: { deadline?: number }): Promise<Record<string, EarningsStatus>> {
  const uniqueSymbols = normalizeSymbols(symbols)
  const result: Record<string, EarningsStatus> = Object.fromEntries(
    uniqueSymbols.map(symbol => [symbol, { status: 'unknown', earnings: null } as EarningsStatus]),
  )
  const deadline = Math.min(Date.now() + EARNINGS_BUDGET_MS, options?.deadline ?? Infinity)

  const failedSymbols = () => uniqueSymbols.filter(symbol => result[symbol].status === 'unknown')
  const ask = async (list: string[]) => {
    for (let i = 0; i < list.length && Date.now() < deadline; i += CHUNK_SIZE) {
      const chunk = list.slice(i, i + CHUNK_SIZE)
      const statuses = await Promise.all(chunk.map(symbol => getUpcomingEarningsStatus(symbol)))
      chunk.forEach((symbol, index) => { result[symbol] = statuses[index] })
      if (i + CHUNK_SIZE < list.length) await delay(CHUNK_DELAY_MS)
    }
  }

  await ask(uniqueSymbols)
  const retry = failedSymbols()
  if (retry.length && Date.now() < deadline) {
    await delay(RETRY_DELAY_MS)
    await ask(retry)
  }

  const failed = failedSymbols()
  if (failed.length) console.warn(`[finnhub] earnings date unavailable for ${failed.length}/${uniqueSymbols.length} symbols: ${failed.join(', ')}`)
  return result
}

export async function getUpcomingEarningsForSymbols(
  symbols: string[]
): Promise<Record<string, UpcomingEarnings | null>> {
  const statuses = await getUpcomingEarningsStatusForSymbols(symbols)
  return Object.fromEntries(Object.entries(statuses).map(([symbol, status]) => [symbol, status.earnings]))
}

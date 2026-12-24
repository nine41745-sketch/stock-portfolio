// v1.44.11: the earnings lookup for many symbols must not lose a symbol when the provider cuts a whole-market answer short,
// and the calendar must say which symbols have no date and which could not be loaded. No network: fetch is replaced here.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
function load(file, overrides = {}, cache = new Map()) {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full).exports
  const loaded = { exports: {} }
  cache.set(full, loaded)
  const source = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const localRequire = name => {
    if (name in overrides) return overrides[name]
    if (name.startsWith('@/')) return load(`${name.slice(2)}.ts`, overrides, cache)
    return require(name)
  }
  new Function('require', 'module', 'exports', source)(localRequire, loaded, loaded.exports)
  return loaded.exports
}

process.env.FINNHUB_API_KEY = 'fake' // prices are only asked with a key; fetch is replaced below
const inDays = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
const originalFetch = globalThis.fetch
const originalError = console.error
const originalWarn = console.warn

try {
  const finnhub = load('lib/finnhub.ts')

  // --- 1. the lookup ---
  const schedule = { AAA: inDays(5), BBB: inDays(34), LATE: inDays(48) }
  let active = 0
  let peak = 0
  const asked = []
  const askedAt = {}
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    assert.equal(url.pathname, '/api/v1/calendar/earnings', 'only the earnings calendar is asked')
    active++
    peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 2))
    active--
    const symbol = url.searchParams.get('symbol')
    asked.push(symbol)
    ;(askedAt[symbol] ??= []).push(performance.now())
    assert.equal(init.next?.revalidate, 21600, 'earnings answers stay cached for 6 hours')
    // a whole-market answer is cut short by the provider: only the latest dates come back
    if (!symbol) return Response.json({ earningsCalendar: [{ symbol: 'LATE', date: schedule.LATE, hour: 'amc' }] })
    if (symbol === 'LIMIT') return new Response('{}', { status: 429 })
    if (symbol === 'DOWN') throw new Error('network down')
    return Response.json({ earningsCalendar: schedule[symbol] ? [{ symbol, date: schedule[symbol], hour: 'amc' }] : [] })
  }
  const logged = []
  console.error = () => {}
  console.warn = (...args) => { logged.push(args.join(' ')) }

  const symbols = ['aaa', 'BBB', 'LATE', 'NONE', 'LIMIT', 'DOWN', 'AAA', ' ', 'X1', 'X2', 'X3']
  const statuses = await finnhub.getUpcomingEarningsStatusForSymbols(symbols)
  assert.equal(statuses.AAA.earnings?.date, schedule.AAA, 'a symbol that reports first must not be lost')
  assert.equal(statuses.BBB.earnings?.date, schedule.BBB)
  assert.equal(statuses.LATE.earnings?.date, schedule.LATE)
  assert.equal(statuses.NONE.status, 'none', 'no date yet is not an error')
  assert.equal(statuses.LIMIT.status, 'unknown', 'a rate limit must not read as "no earnings"')
  assert.equal(statuses.DOWN.status, 'unknown', 'one failed symbol must not fail the others')
  assert.deepEqual([...asked].sort(), ['AAA', 'BBB', 'DOWN', 'DOWN', 'LATE', 'LIMIT', 'LIMIT', 'NONE', 'X1', 'X2', 'X3'], 'each symbol is asked once, only a failed one a second time, never the whole market')
  for (const symbol of ['LIMIT', 'DOWN']) assert.ok(askedAt[symbol][1] - askedAt[symbol][0] >= 1000, `${symbol}: the second try waits until the provider's one-second window has passed`)
  assert.ok(logged.some(line => line.includes('LIMIT') && line.includes('DOWN') && !line.includes('NONE')), 'the log names the symbols that still failed')
  assert.ok(peak <= 6, `requests stay in small groups (peak ${peak})`)

  const dates = await finnhub.getUpcomingEarningsForSymbols(['AAA', 'NONE', 'LIMIT'])
  assert.deepEqual([dates.AAA?.daysUntil, dates.NONE, dates.LIMIT], [5, null, null], 'the pre-market trigger gets the date, or null')
  asked.length = 0
  assert.deepEqual(await finnhub.getUpcomingEarningsForSymbols([]), {})
  assert.equal(asked.length, 0, 'nothing is asked without symbols')

  // a provider that answers at most 30 requests in any second: prices first, then the earnings dates (the pre-market order)
  const scheduleFetch = globalThis.fetch
  const many = Array.from({ length: 25 }, (_, index) => `S${index}`)
  const starts = []
  const earningsStarts = []
  let refused = 0
  globalThis.fetch = async input => {
    const url = new URL(String(input))
    const now = Date.now()
    const isEarnings = url.pathname.endsWith('/calendar/earnings')
    if (isEarnings) earningsStarts.push(now)
    if (starts.filter(at => now - at < 1000).length >= 30) { refused++; return new Response('{}', { status: 429 }) }
    starts.push(now)
    if (!isEarnings) return Response.json(url.pathname.endsWith('/quote') ? { c: 100, dp: 1 } : { metric: {} })
    return Response.json({ earningsCalendar: [{ symbol: url.searchParams.get('symbol'), date: inDays(1), hour: 'bmo' }] })
  }
  await finnhub.getMultipleQuotesWithMetrics(many)
  assert.ok(refused > 0, 'the simulated limit is really reached')
  const limited = await finnhub.getUpcomingEarningsForSymbols(many)
  assert.deepEqual(many.filter(symbol => limited[symbol]?.daysUntil !== 1), [], 'a short rate limit must not lose an earnings date')
  const groups = earningsStarts.slice(0, many.length).filter((at, index, list) => index > 0 && at - list[index - 1] >= 200).length
  assert.ok(groups >= Math.ceil(many.length / 6) - 1, 'groups are spaced out')
  globalThis.fetch = scheduleFetch

  // --- 2. what alerts and the calendar receive ---
  const held = ['AAA', 'BBB', 'NONE', 'LIMIT']
  let pricesDone = false
  const { loadAlertsCalendarData } = load('lib/alerts-data.ts', {
    '@/lib/supabase/server': {
      createServiceClient: async () => ({
        rpc: async name => ({ data: name === 'get_decrypted_holdings' ? held.map(symbol => ({ symbol })) : [], error: null }),
      }),
    },
    '@/lib/finnhub': {
      ...finnhub,
      getMultipleQuotes: async list => {
        await new Promise(resolve => setTimeout(resolve, 30))
        pricesDone = true
        return Object.fromEntries(list.map(symbol => [symbol, 100]))
      },
      getUpcomingEarningsStatusForSymbols: async list => {
        assert.ok(pricesDone, 'alerts ask for earnings only after the prices, like the pre-market run')
        return finnhub.getUpcomingEarningsStatusForSymbols(list)
      },
    },
    '@/lib/indicators': {
      getTechnicalIndicators: async () => ({ lastClose: 100, scannerSupport: null, importantSupport: null, scannerResistance: null, scannerVolumeRatio: null }),
    },
    '@/lib/all-time-high': { getMultipleAllTimeHigh: async () => ({}) },
  })
  const payload = await loadAlertsCalendarData('user', 'portfolio')
  assert.deepEqual(payload.events.filter(event => event.type === 'EARNINGS').map(event => event.symbol), ['AAA', 'BBB'], 'the calendar lists every held symbol with a date')
  assert.ok(payload.alerts.some(alert => alert.symbol === 'AAA' && alert.kind === 'EARNINGS'), 'earnings within 7 days raise an alert')
  assert.ok(!payload.alerts.some(alert => alert.symbol === 'BBB' && alert.kind === 'EARNINGS'), 'later earnings do not')
  assert.deepEqual(payload.earningsWithoutDate, ['NONE'], 'symbols without a date are named')
  const earningsWarnings = payload.warnings.filter(warning => warning.includes('วันประกาศงบ'))
  assert.equal(earningsWarnings.length, 1)
  assert.ok(earningsWarnings[0].includes('LIMIT') && !earningsWarnings[0].includes('NONE'), 'only a failed lookup is a warning')
} finally {
  globalThis.fetch = originalFetch
  console.error = originalError
  console.warn = originalWarn
}

// --- 3. official 2027 dates (BLS CPI schedule and the Fed's revised calendar, both read on 2026-12-24) ---
const calendar = load('lib/market-calendar.ts')
const year2027 = calendar.getMacroEvents('2027-01-01', 364)
assert.deepEqual(year2027.filter(event => event.type === 'CPI').map(event => event.date), [
  '2027-01-13', '2027-02-11', '2027-03-10', '2027-04-13', '2027-05-12', '2027-06-10',
  '2027-07-14', '2027-08-11', '2027-09-14', '2027-10-14', '2027-11-10', '2027-12-10',
])
assert.equal(year2027.find(event => event.date === '2027-01-13')?.title, 'US CPI — December 2026', 'a January release reports December')
assert.equal(year2027.find(event => event.date === '2027-12-10')?.title, 'US CPI — November 2027')
assert.deepEqual(year2027.filter(event => event.type === 'FOMC').map(event => [event.date, event.endDate]), [
  ['2027-01-26', '2027-01-27'], ['2027-03-16', '2027-03-17'], ['2027-04-27', '2027-04-28'], ['2027-06-08', '2027-06-09'],
  ['2027-07-27', '2027-07-28'], ['2027-09-14', '2027-09-15'], ['2027-10-26', '2027-10-27'], ['2027-11-16', '2027-11-17'],
])
const strategy = year2027.find(event => event.id === 'fomc-2027-10-26')
assert.equal(strategy?.timing, null, 'the October strategy meeting announces no decision time')
assert.equal(new Set(year2027.map(event => event.id)).size, year2027.length, 'event ids are unique')
for (const event of year2027.filter(item => item.type === 'FOMC' && item.timing)) {
  const day = Number(event.endDate.slice(8))
  assert.ok(event.timing.includes(` ${day} · `), `${event.id}: the decision is on the last meeting day`)
}

// the calendar speaks up before a saved schedule runs out
const { cpiCoverageThrough, fomcCoverageThrough } = calendar.MARKET_CALENDAR_METADATA
assert.equal(cpiCoverageThrough, year2027.filter(event => event.type === 'CPI').at(-1).date)
assert.equal(fomcCoverageThrough, '2028-01-26')
const warned = (today, windowDays) => calendar.getMacroCoverageWarnings(today, windowDays).map(text => /CPI|FOMC/.exec(text)[0])
assert.deepEqual(warned('2026-12-24', 120), [], 'no warning while the schedule covers the whole view')
assert.deepEqual(warned('2027-08-12', 120), [], 'the last covered day is still inside the schedule')
assert.deepEqual(warned('2027-08-13', 120), ['CPI'], 'a view that goes past the schedule says so')
assert.deepEqual(warned('2027-08-13', 60), [], 'a shorter view that is fully covered stays quiet')
assert.deepEqual(warned('2028-01-27', 30), ['CPI', 'FOMC'])

// a two-day meeting stays listed until its last day, when the decision is announced
const fomcOn = day => calendar.getMacroEvents(day, 30).some(event => event.id === 'fomc-2027-01-26')
assert.deepEqual(['2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28'].map(fomcOn), [true, true, true, false])
assert.ok(calendar.getMacroEvents('2027-12-01', 120).some(event => event.id === 'fomc-2028-01-25' && event.date === '2028-01-25' && event.endDate === '2028-01-26'))
assert.deepEqual(calendar.getMacroEvents('2028-01-20', 5).filter(event => event.type === 'FOMC').map(event => event.date), ['2028-01-25'], 'the 2028 meeting is listed from its first day')

// --- 4. the screen ---
const ui = fs.readFileSync('components/portfolio/MarketCalendar.tsx', 'utf8')
assert.ok(ui.includes('data.earningsWithoutDate.join') && ui.includes('ไม่พบวันประกาศงบ'), 'the calendar names symbols without a date')
assert.ok(ui.includes("event.title === 'FOMC Strategy Meeting'"), 'the strategy meeting is not shown as a rate decision')

assert.ok(ui.includes('getMacroCoverageWarnings(today, windowDays)'), 'the schedule warning follows the selected view')
assert.ok(ui.includes('daysBetween(today, event.endDate ?? event.date) >= 0'), 'the screen keeps a meeting until its last day')
const cron = fs.readFileSync('app/api/cron/premarket-analyze/route.ts', 'utf8')
const quotesAt = cron.indexOf('getMultipleQuotesWithMetrics(symbols')
assert.ok(quotesAt > 0 && quotesAt < cron.indexOf('await getHoldingEarnings(supabase'), 'the pre-market run asks for earnings only after the prices')

console.log('✓ Earnings calendar tests passed')

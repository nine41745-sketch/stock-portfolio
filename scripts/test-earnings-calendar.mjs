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

const inDays = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
const originalFetch = globalThis.fetch
const originalError = console.error

try {
  const finnhub = load('lib/finnhub.ts')

  // --- 1. the lookup ---
  const schedule = { AAA: inDays(5), BBB: inDays(34), LATE: inDays(48) }
  let active = 0
  let peak = 0
  const asked = []
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    assert.equal(url.pathname, '/api/v1/calendar/earnings', 'only the earnings calendar is asked')
    active++
    peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 2))
    active--
    const symbol = url.searchParams.get('symbol')
    asked.push(symbol)
    assert.equal(init.next?.revalidate, 21600, 'earnings answers stay cached for 6 hours')
    // a whole-market answer is cut short by the provider: only the latest dates come back
    if (!symbol) return Response.json({ earningsCalendar: [{ symbol: 'LATE', date: schedule.LATE, hour: 'amc' }] })
    if (symbol === 'LIMIT') return new Response('{}', { status: 429 })
    if (symbol === 'DOWN') throw new Error('network down')
    return Response.json({ earningsCalendar: schedule[symbol] ? [{ symbol, date: schedule[symbol], hour: 'amc' }] : [] })
  }
  console.error = () => {}

  const symbols = ['aaa', 'BBB', 'LATE', 'NONE', 'LIMIT', 'DOWN', 'AAA', ' ', 'X1', 'X2', 'X3']
  const statuses = await finnhub.getUpcomingEarningsStatusForSymbols(symbols)
  assert.equal(statuses.AAA.earnings?.date, schedule.AAA, 'a symbol that reports first must not be lost')
  assert.equal(statuses.BBB.earnings?.date, schedule.BBB)
  assert.equal(statuses.LATE.earnings?.date, schedule.LATE)
  assert.equal(statuses.NONE.status, 'none', 'no date yet is not an error')
  assert.equal(statuses.LIMIT.status, 'unknown', 'a rate limit must not read as "no earnings"')
  assert.equal(statuses.DOWN.status, 'unknown', 'one failed symbol must not fail the others')
  assert.deepEqual([...asked].sort(), ['AAA', 'BBB', 'DOWN', 'LATE', 'LIMIT', 'NONE', 'X1', 'X2', 'X3'], 'each symbol is asked once, never the whole market')
  assert.ok(peak <= 6, `requests stay in small groups (peak ${peak})`)

  const dates = await finnhub.getUpcomingEarningsForSymbols(['AAA', 'NONE', 'LIMIT'])
  assert.deepEqual([dates.AAA?.daysUntil, dates.NONE, dates.LIMIT], [5, null, null], 'the pre-market trigger gets the date, or null')
  asked.length = 0
  assert.deepEqual(await finnhub.getUpcomingEarningsForSymbols([]), {})
  assert.equal(asked.length, 0, 'nothing is asked without symbols')

  // --- 2. what alerts and the calendar receive ---
  const held = ['AAA', 'BBB', 'NONE', 'LIMIT']
  const { loadAlertsCalendarData } = load('lib/alerts-data.ts', {
    '@/lib/supabase/server': {
      createServiceClient: async () => ({
        rpc: async name => ({ data: name === 'get_decrypted_holdings' ? held.map(symbol => ({ symbol })) : [], error: null }),
      }),
    },
    '@/lib/finnhub': { ...finnhub, getMultipleQuotes: async list => Object.fromEntries(list.map(symbol => [symbol, 100])) },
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
assert.equal(fomcCoverageThrough, year2027.filter(event => event.type === 'FOMC').at(-1).endDate)
assert.deepEqual(calendar.getMacroCoverageWarnings('2026-12-24'), [], 'no warning while the schedule is long enough')
assert.deepEqual(calendar.getMacroCoverageWarnings('2027-10-10').map(text => /CPI|FOMC/.exec(text)[0]), ['FOMC'])
assert.deepEqual(calendar.getMacroCoverageWarnings('2027-12-11').map(text => /CPI|FOMC/.exec(text)[0]), ['CPI', 'FOMC'])

// --- 4. the screen ---
const ui = fs.readFileSync('components/portfolio/MarketCalendar.tsx', 'utf8')
assert.ok(ui.includes('data.earningsWithoutDate.join') && ui.includes('ยังไม่มีวันประกาศงบ'), 'the calendar names symbols without a date')
assert.ok(ui.includes("event.title === 'FOMC Strategy Meeting'"), 'the strategy meeting is not shown as a rate decision')

console.log('✓ Earnings calendar tests passed')

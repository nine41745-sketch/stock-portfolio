// v1.45.1: a Finnhub request that never answers ends after 5 seconds, and many of them cannot use up a 60-second run.
// No network: fetch is replaced, and the 5-second limit is shortened so that the test does not wait for it.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const cache = new Map()
function load(file) {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full).exports
  const loaded = { exports: {} }
  cache.set(full, loaded)
  const source = ts.transpileModule(fs.readFileSync(full, 'utf8'), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', source)(name => name.startsWith('@/') ? load(`${name.slice(2)}.ts`) : require(name), loaded, loaded.exports)
  return loaded.exports
}

process.env.FINNHUB_API_KEY = 'fake'
const real = { fetch: globalThis.fetch, timeout: AbortSignal.timeout, now: Date.now, error: console.error, warn: console.warn }
const limits = []
let clock = 0 // seconds that the shortened limits stand for
let asked = 0
const keepAlive = setInterval(() => {}, 1000) // AbortSignal.timeout alone does not keep Node running
try {
  console.error = () => {}
  console.warn = () => {}
  AbortSignal.timeout = ms => { limits.push(ms); return real.timeout.call(AbortSignal, 20) }
  Date.now = () => real.now() + clock
  // a provider that accepts the request and never answers
  globalThis.fetch = (input, init = {}) => new Promise((_, reject) => {
    asked++
    const startedAt = clock
    assert.ok(init.signal, 'every request carries a time limit')
    init.signal.addEventListener('abort', () => { clock = Math.max(clock, startedAt + 5000); reject(init.signal.reason) }, { once: true })
  })
  const finnhub = load('lib/finnhub.ts')

  assert.equal(await finnhub.getQuote('AAA'), null, 'no answer reads as no price')
  assert.equal(await finnhub.getQuote('AAA', undefined, { fresh: true }), null)
  assert.deepEqual(await finnhub.getStockMetrics('AAA'), { pe: null, peKind: null, week52High: null, week52Low: null, fundamentals: null })
  assert.deepEqual(await finnhub.getUpcomingEarningsStatus('AAA'), { status: 'unknown', earnings: null }, 'no answer is not "no earnings"')
  assert.deepEqual(await finnhub.getMultipleQuotes(['AAA', 'BBB']), {})
  assert.equal((await finnhub.getMultipleQuotesWithMetrics(['AAA'])).AAA.price, null)
  assert.ok(limits.length >= 8 && limits.every(ms => ms === 5000), 'the limit is 5 seconds for each request')

  // the caller's own signal still stops the request
  AbortSignal.timeout = () => new AbortController().signal
  const caller = new AbortController()
  const stopped = finnhub.getQuote('AAA', caller.signal)
  caller.abort()
  assert.equal(await stopped, null, 'the caller can still cancel')
  AbortSignal.timeout = () => real.timeout.call(AbortSignal, 20)
  assert.equal(await finnhub.getQuote('AAA', new AbortController().signal), null, 'v1.45.2: a request with a caller signal still has its own limit')

  // many symbols while nothing answers: bounded in total, and nothing is reported as "no earnings"
  AbortSignal.timeout = () => real.timeout.call(AbortSignal, 20)
  const many = Array.from({ length: 25 }, (_, index) => `S${index}`)
  const startedAt = Date.now()
  asked = 0
  const statuses = await finnhub.getUpcomingEarningsStatusForSymbols(many)
  const spent = Date.now() - startedAt
  assert.ok(spent <= 21_000, `the whole lookup stays far below the 60-second limit (${Math.round(spent / 1000)} s)`)
  assert.ok(asked < many.length, 'no new group starts after the budget')
  assert.deepEqual(Object.keys(statuses), many, 'every symbol has a status')
  assert.ok(many.every(symbol => statuses[symbol].status === 'unknown'), 'symbols that were not reached are unknown')

  // v1.45.2: one automatic run has one limit for prices, earnings dates and news together
  const runStart = Date.now()
  const deadline = runStart + finnhub.FINNHUB_RUN_BUDGET_MS
  const prices = await finnhub.getMultipleQuotesWithMetrics([...many, ...many.map(symbol => `X${symbol}`)], { deadline, askMissingAgain: true })
  await finnhub.getUpcomingEarningsStatusForSymbols(many, { deadline })
  const run = Date.now() - runStart
  assert.ok(run <= 36_000, `prices and earnings of a run stay within its limit (${Math.round(run / 1000)} s)`)
  const reached = Object.keys(prices).length
  assert.ok(reached > 0 && reached < 50 && Object.values(prices).every(row => row.price === null), 'a symbol that was not asked in time has no row; one that was asked and failed has price null')
  asked = 0
  assert.equal((await finnhub.getUpcomingEarningsStatusForSymbols(['AAA'], { deadline: Date.now() - 1 })).AAA.status, 'unknown')
  assert.equal(asked, 0, 'nothing is asked after the limit')

  // a few symbols still get their second try
  asked = 0
  await finnhub.getUpcomingEarningsStatusForSymbols(['AAA', 'BBB'])
  assert.equal(asked, 4, 'a small portfolio is asked twice')

  // v1.45.2: the after-close run asks once more for a missing price; pages do not
  const quoteAsks = {}
  globalThis.fetch = async input => {
    const url = new URL(String(input))
    if (!url.pathname.endsWith('/quote')) return { ok: true, status: 200, json: async () => ({ metric: {} }) }
    const symbol = url.searchParams.get('symbol')
    quoteAsks[symbol] = (quoteAsks[symbol] ?? 0) + 1
    const fails = symbol === 'LATE' && quoteAsks[symbol] === 1 || symbol === 'GONE'
    return fails ? { ok: false, status: 429, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ c: 10, d: 0, dp: 0, h: 10, l: 10, o: 10, pc: 10, t: 1 }) }
  }
  const retried = await finnhub.getMultipleQuotesWithMetrics(['FINE', 'LATE', 'GONE'], { askMissingAgain: true })
  assert.deepEqual([retried.FINE.price, retried.LATE.price, retried.GONE.price], [10, 10, null], 'the second try fills the missing price')
  assert.deepEqual(quoteAsks, { FINE: 1, LATE: 2, GONE: 2 }, 'only missing prices are asked again, once')
  await finnhub.getMultipleQuotesWithMetrics(['GONE'])
  assert.equal(quoteAsks.GONE, 3, 'without the option nothing is asked twice')
} finally {
  clearInterval(keepAlive)
  globalThis.fetch = real.fetch
  AbortSignal.timeout = real.timeout
  Date.now = real.now
  console.error = real.error
  console.warn = real.warn
}

// every place that calls Finnhub directly has a limit
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : [])
const callers = [...walk('app'), ...walk('lib')].map(file => [file.replaceAll('\\', '/'), fs.readFileSync(file, 'utf8')]).filter(([, source]) => source.includes('https://finnhub.io'))
assert.ok(callers.length >= 8, 'the scan finds the callers')
for (const [file, source] of callers) {
  const direct = source.split('https://finnhub.io/api/v1/').slice(1)
  for (const call of direct) assert.ok(call.slice(0, 260).includes('signal: finnhubSignal()'), `${file}: a Finnhub request without a time limit`)
  if (!direct.length) assert.ok(/AbortSignal\.timeout\(/.test(source), `${file}: requests need a time limit`)
}

console.log('✓ Finnhub time limit tests passed')

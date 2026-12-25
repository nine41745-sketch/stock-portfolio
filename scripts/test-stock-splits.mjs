// v1.46.0: stock splits. Pure rules, the profit calculation and chart across a split, and the real routes with a
// made-up database, Yahoo and AI. No server, no endpoint and no real account data is used.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const aliases = JSON.parse(fs.readFileSync('tsconfig.json', 'utf8')).compilerOptions.paths
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
function load(file, overrides = {}, cache = new Map()) {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full).exports
  const loaded = { exports: {} }
  cache.set(full, loaded)
  const source = ts.transpileModule(fs.readFileSync(full, 'utf8'), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', source)(name => {
    if (name in overrides) return overrides[name]
    if (name.startsWith('@/')) return load(`${aliases[name]?.[0] ?? name.slice(2)}.ts`, overrides, cache)
    if (name.startsWith('.')) return load(`${path.join(path.dirname(full), name).replace(/\.ts$/, '')}.ts`, overrides, cache)
    return require(name)
  }, loaded, loaded.exports)
  return loaded.exports
}
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} is not ${expected}`)

const perf = load('lib/performance.ts')
const splits = load('lib/stock-splits.ts')
const split = (symbol, effective_date, numerator, denominator, more = {}) => ({ id: `${symbol}-${effective_date}`, symbol, effective_date, numerator, denominator, mode: 'ADJUSTED', shares_before: null, shares_after: null, created_at: `${effective_date}T15:00:00Z`, ...more })
const trade = (transaction_type, symbol, shares, price, trade_date) => ({ id: `${symbol}${trade_date}${transaction_type}`, transaction_type, symbol, shares, price, fee: 0, amount: null, trade_date })

// --- 1. rounding: the same cases are checked in supabase/test_stock_splits_v1.46.0.sql ---
for (const [value, n, d, expected] of [[0.00000001, 1, 2, 0.00000001], [0.00000003, 1, 2, 0.00000002], [1.5, 3, 2, 2.25], [-1, 1, 3, -0.33333333], [2.00000001, 1, 3, 0.66666667], [999999, 10000, 1, 9999990000]]) {
  assert.equal(perf.scaleShares(value, n, d), expected, `${value} x ${n}/${d}`)
}

// --- 2. profit: a split changes neither cost nor profit ---
{
  const rows = [trade('BUY', 'TEN', 6, 1000, '2026-01-05'), trade('BUY', 'TEN', 4, 1200, '2026-02-05'), trade('SELL', 'TEN', 50, 130, '2026-07-01')]
  const ten = [split('TEN', '2026-06-10', 10, 1)]
  const holding = [{ symbol: 'TEN', shares: 50, cost_basis: 108, current_price: 130 }]
  const result = perf.calculatePerformance(rows, holding, ten)
  const same = perf.calculatePerformance([trade('BUY', 'TEN', 60, 100, '2026-01-05'), trade('BUY', 'TEN', 40, 120, '2026-02-05'), rows[2]], holding)
  assert.deepEqual(result, same, 'old rows behave exactly like the same trades written in new shares')
  assert.notDeepEqual(perf.calculatePerformance(rows, holding), same, 'without the split record the result is wrong')
  // a trade on the split day is already in new shares
  assert.equal(perf.replayLedgerShares([trade('BUY', 'D', 10, 10, '2026-06-09'), trade('BUY', 'D', 5, 1, '2026-06-10')], [split('D', '2026-06-10', 10, 1)]).get('D'), 105)
  // reverse split with a remainder: selling everything that is left closes the position
  const reverse = [trade('BUY', 'REV', 1, 9, '2026-01-05'), trade('BUY', 'REV', 1, 9, '2026-01-06'), trade('BUY', 'REV', 0.00000001, 9, '2026-01-07'), trade('SELL', 'REV', 0.66666667, 27, '2026-03-01')]
  const closed = perf.calculatePerformance(reverse, [], [split('REV', '2026-02-01', 1, 3)])
  assert.ok(!JSON.stringify(closed).includes('NaN') && perf.replayLedgerShares(reverse, [split('REV', '2026-02-01', 1, 3)]).get('REV') === 0, 'nothing is left over')
  assert.deepEqual(perf.calculatePerformance(rows, holding, []), perf.calculatePerformance(rows, holding), 'no splits, no change')
}

// --- 3. chart: provider prices are already divided by every later split ---
{
  const prices = { TEN: [{ date: '2026-06-08', close: 100 }, { date: '2026-06-09', close: 101 }, { date: '2026-06-10', close: 102 }] }
  const dates = ['2026-06-08', '2026-06-09', '2026-06-10']
  const rows = [trade('BUY', 'TEN', 10, 1000, '2026-06-08')]
  const event = split('TEN', '2026-06-10', 10, 1)
  assert.deepEqual(perf.buildPerformanceCurve(rows, prices, dates, [event], { TEN: [event] }).map(point => point.market_value), [10000, 10100, 10200], 'recorded split: no jump')
  assert.deepEqual(perf.buildPerformanceCurve(rows, prices, dates, [], { TEN: [event] }).slice(0, 2).map(point => point.market_value), [10000, 10100], 'the days before the split are right even when it is not recorded yet')
  // a spin-off changes the provider price but not the shares
  const spin = { symbol: 'TEN', effective_date: '2026-06-10', numerator: 1323, denominator: 1000 }
  near(perf.buildPerformanceCurve(rows, prices, dates, [], { TEN: [spin] })[0].market_value, 1323, 'spin-off days use the price of that day')
}

// --- 4. detection ---
const YEAR = Date.parse('2026-08-01T00:00:00Z')
const pendingOf = (over = {}) => splits.findPendingSplits({
  holding: { symbol: 'TEN', shares: 10, created_at: '2026-01-05T00:00:00Z' }, providerSplits: [{ symbol: 'TEN', effective_date: '2026-06-10', numerator: 10, denominator: 1 }],
  recorded: [], ledger: [trade('BUY', 'TEN', 10, 1000, '2026-01-05')], nowMs: YEAR, ...over,
}).map(item => [item.effective_date, item.blocking])
assert.deepEqual(pendingOf(), [['2026-06-10', true]])
assert.deepEqual(pendingOf({ holding: { symbol: 'TEN', shares: 100, created_at: '2026-01-05T00:00:00Z' } }), [['2026-06-10', false]], 'the owner already changed the shares')
assert.deepEqual(pendingOf({ holding: { symbol: 'TEN', shares: 37, created_at: '2026-01-05T00:00:00Z' } }), [['2026-06-10', true]], 'unknown state pauses')
assert.deepEqual(pendingOf({ recorded: [split('TEN', '2026-06-12', 10, 1, { mode: 'DISMISSED' })] }), [], 'answered, even with a date a few days off')
assert.deepEqual(pendingOf({ recorded: [split('TEN', '2025-06-12', 10, 1)] }).length, 1, 'an older split of the same stock does not hide a new one')
assert.deepEqual(pendingOf({ ledger: [trade('BUY', 'TEN', 10, 100, '2026-06-10')] }), [], 'bought on the split day: nothing to do')
assert.deepEqual(pendingOf({ ledger: [trade('BUY', 'TEN', 5, 1000, '2026-01-05'), trade('SELL', 'TEN', 5, 1000, '2026-02-05'), trade('BUY', 'TEN', 10, 100, '2026-07-05')] }), [], 'sold out before the split')
assert.deepEqual(pendingOf({ ledger: [] }), [['2026-06-10', true]], 'no ledger rows: the holding is older than the split')
assert.deepEqual(pendingOf({ ledger: [], holding: { symbol: 'TEN', shares: 10, created_at: '2026-07-05T00:00:00Z' } }), [])
assert.deepEqual(pendingOf({ nowMs: Date.parse('2026-06-10T07:59:00Z') }), [], 'the evening before, prices are still old')
assert.deepEqual(pendingOf({ nowMs: Date.parse('2026-06-10T08:00:00Z') }).length, 1, 'from the first pre-market trade')
assert.deepEqual([[10, 1], [1, 10], [3, 2], [21, 20], [1323, 1000], [1.5, 1], [2, 2], [0, 1], [20000, 1]].map(([numerator, denominator]) => splits.isShareSplit({ numerator, denominator })), [true, true, true, true, false, false, false, false, false], 'spin-offs are not splits')

// --- 5. pause: unconfirmed, or a result made with the old price ---
{
  const pending = [{ symbol: 'TEN', effective_date: '2026-06-10', numerator: 10, denominator: 1, blocking: true }]
  const at = time => Date.parse(`2026-06-${time}Z`)
  const recorded = [split('TEN', '2026-06-10', 10, 1, { created_at: '2026-06-11T10:00:00Z' })]
  assert.equal(splits.splitPause('ten', at('12T00:00:00'), [], pending), 'UNCONFIRMED')
  assert.equal(splits.splitPause('TEN', at('12T00:00:00'), [], [{ ...pending[0], blocking: false }]), null)
  assert.equal(splits.splitPause('TEN', at('11T09:00:00'), recorded, []), 'OLD_RESULT', 'made after the split but with the unadjusted holding')
  assert.equal(splits.splitPause('TEN', at('11T11:00:00'), recorded, []), null)
  assert.equal(splits.splitPause('OTHER', at('01T00:00:00'), recorded, pending), null)
  assert.equal(splits.splitPause('TEN', at('10T09:00:00'), [{ ...recorded[0], mode: 'LEDGER_ONLY' }], []), null, 'the holding was right already')
  assert.equal(splits.splitPause('TEN', at('09T21:00:00'), [{ ...recorded[0], mode: 'LEDGER_ONLY' }], []), 'OLD_RESULT')
  assert.equal(splits.splitPause('TEN', at('01T00:00:00'), [{ ...recorded[0], mode: 'DISMISSED' }], []), null)

  const shown = splits.withoutPausedAnalyses(
    { TEN: { analysedAt: '2026-06-12T00:00:00Z' }, OLD: { analysedAt: '2026-06-01T00:00:00Z' }, BAD: {}, FINE: { analysedAt: '2026-06-12T00:00:00Z' } },
    { TEN: '2026-06-12', OLD: '2026-06-01', BAD: '2026-06-01', FINE: '2026-06-12' }, ['TEN', 'OLD', 'BAD', 'FINE', 'NEW'],
    { recorded: [split('OLD', '2026-06-10', 1, 8), split('BAD', '2026-06-10', 1, 8), split('NEW', '2026-06-10', 1, 8)], pending })
  assert.deepEqual([Object.keys(shown.analyses), Object.keys(shown.analysisDates), shown.splitPauses], [['FINE'], ['FINE'], { TEN: 'UNCONFIRMED', OLD: 'OLD_RESULT', BAD: 'OLD_RESULT' }])

  const scaled = splits.withPendingSplits([{ symbol: 'TEN', shares: 10, cost_basis: 1000 }, { symbol: 'FINE', shares: 1, cost_basis: null }], pending)
  assert.deepEqual(scaled, [{ symbol: 'TEN', shares: 100, cost_basis: 100 }, { symbol: 'FINE', shares: 1, cost_basis: null }])
  assert.deepEqual([[10, 100], [55, 100], [56, 100], [179, 100], [180, 100], [null, 100], [10, null], [10, 0]].map(([price, close]) => splits.isSplitSizedJump(price, close)), [true, true, false, false, true, false, false, false])
}

// --- 6. repeat-buy guard, trade dates, statistics, warnings, input ---
{
  const ten = [split('TEN', '2026-06-10', 10, 1)]
  assert.deepEqual(splits.adjustPastTrade({ shares: 2, price: 1000, trade_date: '2026-06-09' }, 'TEN', ten), { shares: 20, price: 100, trade_date: '2026-06-09' })
  assert.deepEqual(splits.adjustPastTrade({ shares: 2, price: 100, trade_date: '2026-06-10' }, 'TEN', ten), { shares: 2, price: 100, trade_date: '2026-06-10' })
  assert.equal(splits.splitAfterTrade('TEN', '2026-06-09', ten)?.effective_date, '2026-06-10')
  assert.equal(splits.splitAfterTrade('TEN', '2026-06-10', ten), null)
  assert.equal(splits.splitAfterTrade('TEN', '2026-06-09', [{ ...ten[0], mode: 'DISMISSED' }]), null)

  const row = (action, before, now, analysis_date = '2026-06-09', evaluated_date = '2026-06-16') => ({ symbol: 'TEN', analysis_date, action, price_at_analysis: before, price_now: now, evaluated_date, pct_change: -89, is_correct: false })
  const judged = splits.adjustTrackRecord([row('BUY', 1000, 110), row('SELL_ALL', 1000, 110), row('HOLD', 1000, 104), row('HOLD', 1000, 106), row('BUY', 1000, 110, '2026-06-10'), row('BUY', 100, 110, '2026-06-11'), row('BUY', 900, 1000, '2026-05-01', '2026-06-09')], ten)
  assert.deepEqual(judged.map(item => [item.pct_change, item.is_correct]), [[10, true], [10, false], [4, true], [6, false], [10, true], [-89, false], [-89, false]], 'only results that cross the split are judged again')

  assert.ok(splits.priceSetBeforeSplit('ten', '2026-06-01T00:00:00Z', ten) && !splits.priceSetBeforeSplit('TEN', '2026-06-11T00:00:00Z', ten) && !splits.priceSetBeforeSplit('TEN', '2026-06-01T00:00:00Z', [{ ...ten[0], mode: 'DISMISSED' }]))

  const good = { symbol: ' brk.b ', effective_date: '2026-06-10', numerator: '10', denominator: 1, mode: 'ADJUSTED', dry_run: true }
  assert.deepEqual(splits.parseSplitInput(good, '2026-06-10'), { symbol: 'BRK.B', effective_date: '2026-06-10', numerator: 10, denominator: 1, mode: 'ADJUSTED', expected_shares: null, dry_run: true })
  for (const bad of [{ symbol: '' }, { symbol: 'A B' }, { effective_date: '2026-02-30' }, { effective_date: '2026-06-11' }, { numerator: 1 }, { numerator: 1.5 }, { numerator: 0 }, { numerator: 10001 }, { numerator: '' }, { mode: 'X' }, { expected_shares: 'x' }]) {
    assert.throws(() => splits.parseSplitInput({ ...good, ...bad }, '2026-06-10'), splits.SplitValidationError, JSON.stringify(bad))
  }
}

// --- 7. the real server loader and routes ---
const HOUR = 3600_000
const now = Date.now()
const day = offset => new Date(now + offset * 24 * HOUR).toISOString().slice(0, 10)
function world({ holdings, recorded = [], ledger = [], yahoo = {}, tableError = null, baselines = {}, prices = {}, rpc = {} }) {
  const w = { saved: {}, prompts: [], runs: [], calls: [] }
  const tables = {
    holdings: holdings.map(row => ({ user_id: 'u1', portfolio_id: 'p1', created_at: '2020-01-01T00:00:00Z', ...row })),
    user_settings: [{ user_id: 'u1', portfolio_id: 'p1', dime_balance: 1000, monthly_topup_budget: 0 }],
    daily_analyses: Object.entries(baselines).map(([symbol, lastClose]) => ({ user_id: 'u1', portfolio_id: 'p1', symbol, analysis_date: day(-1), error: null, result: { symbol, technical: { ...technical, lastClose }, recommendation: { action: 'HOLD', buyConditions: '', sellConditions: '' }, summary: '', analysedAt: new Date(now - 24 * HOUR).toISOString() } })),
    portfolio_stock_splits: recorded.map(row => ({ user_id: 'u1', portfolio_id: 'p1', ...row })),
    portfolio_transactions: ledger.map(row => ({ user_id: 'u1', portfolio_id: 'p1', ...row })),
  }
  const from = table => {
    let rows = [...(tables[table] ?? [])]
    const keep = test => { rows = rows.filter(test); return query }
    const error = table === 'portfolio_stock_splits' ? tableError : null
    const query = {
      select: () => query, order: () => query, limit: () => query, match: values => keep(row => Object.entries(values).every(([key, value]) => row[key] === value)),
      eq: (key, value) => keep(row => row[key] === value), in: (key, values) => keep(row => values.includes(row[key])), is: (key, value) => keep(row => row[key] === value),
      gt: (key, value) => keep(row => row[key] > value), gte: (key, value) => keep(row => row[key] >= value),
      maybeSingle: async () => ({ data: rows[0] ?? null, error }),
      insert: async list => { w.runs.push(...list); return { error: null } },
      upsert: async row => { w.saved[row.symbol] = row.result; return { error: null } },
      then: (resolve, reject) => Promise.resolve({ data: error ? null : rows, error }).then(resolve, reject),
    }
    return query
  }
  const db = {
    from, auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    rpc: async (name, args) => {
      w.calls.push([name, args])
      if (name in rpc) return rpc[name](args)
      if (name === 'save_latest_manual_analysis') { w.saved[args.p_symbol] = args.p_result; return { error: null } }
      if (name === 'get_track_record') return { data: rpc.track ?? [], error: null }
      assert.equal(name, 'get_decrypted_holdings')
      return { data: tables.holdings.map(row => ({ id: row.symbol, cost_basis: 100, ...row })), error: null }
    },
  }
  w.fetch = async (input, init) => {
    const url = new URL(String(input))
    const json = body => ({ ok: true, status: 200, headers: new Headers(), json: async () => body, text: async () => '' })
    if (url.hostname === 'api.groq.com') {
      const prompt = JSON.parse(init.body).messages[0].content
      w.prompts.push(prompt)
      const batch = prompt.match(/\nINPUT=(\[.*\])$/s)
      return json({ choices: [{ message: { content: batch
        ? JSON.parse(batch[1]).map(item => JSON.stringify({ s: item.s, a: 'HOLD', tb: false, et: [], ev: [], sm: 'x', bc: '', sc: '', hr: '', ni: [], c: '', o: '', r: [], n: [] })).join('\n')
        : JSON.stringify({ action: 'HOLD', thesisBroken: false, sellAllEvidenceTypes: [], sellAllEvidence: [], technicalSummary: '', summary: 'x', buyConditions: '', sellConditions: '', holdReason: '', newsImpact: [] }) } }] })
    }
    assert.equal(url.hostname, 'finnhub.io')
    const price = prices[url.searchParams.get('symbol')] ?? 100
    if (url.pathname.endsWith('/quote')) return json({ c: price, d: 0, dp: 0, h: price, l: price, o: price, pc: price, t: 1 })
    return json(url.pathname.endsWith('/company-news') ? [] : url.pathname.endsWith('/metric') ? { metric: {} } : { earningsCalendar: [] })
  }
  w.overrides = {
    '@/lib/supabase/server': { createClient: async () => db, createServiceClient: async () => db },
    '@/lib/supabase/runtime-safety.mjs': { isProductionCronRequestAllowed: async () => true },
    '@/lib/portfolio-context': { isPortfolioFoundationMissing: () => false, resolveActivePortfolio: async () => ({ mode: 'portfolio', portfolioId: 'p1' }), noPortfolioResponse: () => { throw new Error('no portfolio') } },
    '@/lib/indicators': { getTechnicalIndicators: async () => technical },
    '@/lib/premarket': { getPreMarketSnapshots: async symbols => Object.fromEntries(symbols.map(symbol => [symbol, { preMarketPrice: prices[symbol] ?? 100, changePct: -4, regularMarketPrice: prices[symbol] ?? 100 }])) },
    '@/lib/synced-trade-context': { loadLatestSyncedTrades: async () => new Map() },
    '@/lib/market-status': { ...load('lib/market-status.ts'), isPostCloseRunWindow: () => true, isPremarketCronWindow: () => true },
    './stock-meta': { getStockMeta: async () => ({ sector: null, business: null }) },
    '@/lib/cache': { cacheGet: () => null, cacheSet: () => {}, cacheDelete: () => {} },
    'yahoo-finance2': { __esModule: true, default: class { async chart(symbol) { if (yahoo[symbol] === 'fail') throw new Error('yahoo down'); return { events: { splits: (yahoo[symbol] ?? []).map(([date, numerator, denominator]) => ({ date: new Date(`${date}T13:30:00Z`), numerator, denominator })) } } } } },
  }
  w.db = db
  return w
}
const technical = {
  ema50: 95, ema100: 90, ema200: 85, rsi14: 40, weeklyRsi14: 45, macd: { macd: 1, signal: 0.5, histogram: 0.5 }, bollinger: { upper: 120, middle: 100, lower: 80 },
  trend: 'UPTREND', lastClose: 100, support: 98, resistance: 130, volumeRatio: 1, atr14: 3, scannerSupport: 98, scannerResistance: 130, scannerVolumeRatio: 2,
}
const request = (body, query = '') => ({ nextUrl: new URL(`http://local/${query}`), headers: new Headers({ authorization: `Bearer ${process.env.CRON_SECRET}` }), json: async () => body })
const original = { fetch: globalThis.fetch, warn: console.warn, error: console.error, info: console.info, log: console.log, env: ['CRON_SECRET', 'FINNHUB_API_KEY', 'GROQ_API_KEY'].map(name => [name, process.env[name]]) }
for (const [name] of original.env) process.env[name] = 'local'
console.warn = console.error = console.info = () => {}
try {
  const MISSING = { code: 'PGRST205', message: 'not found' }
  const held = [{ symbol: 'TEN', shares: 10 }, { symbol: 'FINE', shares: 100 }]
  const yahoo = { TEN: [[day(-2), 10, 1]] }
  const calls = async (w, file, method, req) => { globalThis.fetch = w.fetch; const response = await load(file, w.overrides)[method](req); return [response.status, await response.json()] }
  const DAILY = 'app/api/cron/daily-analyze/route.ts', PREMARKET = 'app/api/cron/premarket-analyze/route.ts', SPLITS = 'app/api/stock-splits/route.ts'

  {
    const [status, body] = await calls(world({ holdings: held, yahoo: { ...yahoo, FINE: 'fail' } }), SPLITS, 'GET', request())
    assert.deepEqual([status, body.available, body.pending.map(item => [item.symbol, item.blocking]), body.unchecked], [200, true, [['TEN', true]], ['FINE']], 'one failed check does not hide the other')
    // the server client bypasses row security, so the loader itself must ask for this owner and this portfolio only
    const others = [{ portfolio_id: 'p2' }, { user_id: 'u2' }]
    const mixed = await calls(world({ holdings: held, yahoo, recorded: others.map(who => ({ ...split('TEN', day(-2), 10, 1), ...who })), ledger: others.map(who => ({ ...trade('BUY', 'TEN', 10, 100, day(-1)), ...who })) }), SPLITS, 'GET', request())
    assert.deepEqual([mixed[1].recorded, mixed[1].pending.map(item => item.symbol)], [[], ['TEN']], 'other portfolios and other people do not count')
    assert.deepEqual((await calls(world({ holdings: held, yahoo, tableError: MISSING }), SPLITS, 'GET', request()))[1], { available: false, recorded: [], pending: [], unchecked: [] }, 'nothing is paused before the database part is installed')
    assert.equal((await calls(world({ holdings: held, yahoo, tableError: { code: '57014', message: 'timeout' } }), SPLITS, 'GET', request()))[0], 500, 'any other failure is an error, not "no splits"')
  }

  // scheduled run after the close
  {
    const w = world({ holdings: held, yahoo, prices: { TEN: 100, FINE: 100 } })
    assert.equal((await calls(w, DAILY, 'GET', request()))[0], 200)
    assert.deepEqual(Object.keys(w.saved), ['FINE'], 'the unconfirmed stock gets no advice')
    assert.ok(!w.prompts.some(prompt => prompt.match(/\nINPUT=(\[.*\])$/s)?.[1].includes('"TEN"')), 'and is not sent to the AI')
    assert.deepEqual([w.runs[0].status, w.runs[0].processed, w.runs[0].failed], ['ok', 1, 0])
    // 10 old shares = 100 new shares: both stocks weigh the same
    assert.deepEqual(JSON.parse(w.prompts[0].match(/\nINPUT=(\[.*\])$/s)[1]).map(item => [item.s, item.w]), [['FINE', 50]])
    const before = world({ holdings: held, yahoo, tableError: MISSING })
    await calls(before, DAILY, 'GET', request())
    assert.deepEqual(Object.keys(before.saved).sort(), ['FINE', 'TEN'], 'without the table the run works as in v1.45.4')
    const down = world({ holdings: held, yahoo: { TEN: 'fail', FINE: 'fail' } })
    await calls(down, DAILY, 'GET', request())
    assert.deepEqual(Object.keys(down.saved).sort(), ['FINE', 'TEN'], 'Yahoo being down does not stop the advice')
  }

  // scheduled run before the open
  {
    const w = world({ holdings: [...held, { symbol: 'LATE', shares: 10 }, { symbol: 'DONE', shares: 10 }], yahoo, baselines: { TEN: 1000, FINE: 100, LATE: 1000, DONE: 100 }, prices: { LATE: 100 },
      recorded: [split('DONE', day(-3), 10, 1, { created_at: new Date(now - HOUR).toISOString() })] })
    assert.equal((await calls(w, PREMARKET, 'GET', request()))[0], 200)
    assert.deepEqual(Object.keys(w.saved), ['FINE'], 'unconfirmed, split-sized price move and result older than the confirmation all keep the previous result')
  }

  // manual analysis
  {
    const [status, body] = await calls(world({ holdings: held, yahoo }), 'app/api/analyze/route.ts', 'POST', request({ symbol: 'TEN' }))
    assert.ok(status === 409 && body.error.includes('แตกพาร์แล้วแต่ยังไม่ได้ยืนยัน'))
    assert.equal((await calls(world({ holdings: held, yahoo }), 'app/api/analyze/route.ts', 'POST', request({ symbol: 'FINE' })))[0], 200)
  }

  // saving, undoing and error messages
  {
    const ok = world({ holdings: held, rpc: { record_stock_split: () => ({ data: { shares_after: 100 }, error: null }), undo_stock_split: () => ({ data: {}, error: null }) } })
    const input = { symbol: 'TEN', effective_date: day(-2), numerator: 10, denominator: 1, mode: 'ADJUSTED', expected_shares: 10, dry_run: false }
    assert.deepEqual(await calls(ok, SPLITS, 'POST', request(input)), [200, { ok: true, shares_after: 100 }])
    const args = ok.calls.at(-1)[1]
    assert.deepEqual([args.p_user_id, args.p_portfolio_id, args.p_expected_shares, args.p_dry_run], ['u1', 'p1', 10, false], 'owner and portfolio come from the session')
    assert.equal((await calls(ok, SPLITS, 'DELETE', request(null, '?id=11111111-1111-4111-8111-111111111111')))[0], 200)
    assert.equal((await calls(ok, SPLITS, 'DELETE', request(null, '?id=1')))[0], 400)
    assert.equal((await calls(ok, SPLITS, 'POST', request({ ...input, numerator: 1 })))[0], 400)
    // every error the database can raise has its own Thai message
    const raised = new Set([...read('supabase/migration_stock_splits_v1.46.0.sql').split('CREATE TABLE')[1].matchAll(/RAISE EXCEPTION '([^']+)'/g)].map(match => match[1]))
    assert.ok(raised.size >= 14)
    for (const message of raised) {
      const [status, body] = await calls(world({ holdings: held, rpc: { record_stock_split: () => ({ data: null, error: { code: 'P0001', message } }) } }), SPLITS, 'POST', request(input))
      assert.ok(status >= 400 && status < 500 && /[ก-๙]/.test(body.error), `no message for "${message}"`)
    }
    assert.equal((await calls(world({ holdings: held, rpc: { record_stock_split: () => ({ data: null, error: { code: 'PGRST202', message: 'x' } }) } }), SPLITS, 'POST', request(input)))[0], 503)
  }

  // statistics
  {
    // the route's own summary of the same rows, once with the wrong units and once with rows that need no change
    const row = (symbol, price_at_analysis, is_correct) => ({ symbol, analysis_date: day(-5), action: 'BUY', price_at_analysis, price_now: 110, evaluated_date: day(0), pct_change: is_correct ? 10 : -89, is_correct })
    const summary = async track => (await calls(world({ holdings: held, rpc: { track } }), 'app/api/track-record/route.ts', 'GET', request()))[1]
    const wrong = await summary([row('FINE', 120, false), row('TEN', 1000, false), row('TEN', 100, true)])
    assert.equal(wrong.overall.winRatePct, 33.3)
    const right = await summary([row('FINE', 120, false), row('TEN', 100, true), row('TEN', 10, true)])
    const adjusted = splits.adjustTrackRecordSummary(wrong, [split('TEN', day(-2), 10, 1)])
    assert.deepEqual([adjusted.overall, adjusted.bySymbol], [right.overall, right.bySymbol], 'the AI is not marked wrong because of a split, and the card totals follow the route')
    assert.equal(splits.adjustTrackRecordSummary(wrong, []), wrong)
  }

  // trades dated before a recorded split
  for (const file of ['app/api/trades/route.ts', 'app/api/trade-plans/execute/route.ts']) {
    const source = read(file)
    assert.ok(source.indexOf('splitAfterTrade(input.symbol') > 0 && source.indexOf('splitAfterTrade(input.symbol') < source.indexOf('.rpc('), `${file} checks the split before it writes`)
  }
  {
    const body = { transaction_type: 'BUY', symbol: 'TEN', shares: 1, price: 1000, fee: 0, trade_date: day(-3) }
    const w = world({ holdings: held, recorded: [split('TEN', day(-2), 10, 1)] })
    const [status, reply] = await calls(w, 'app/api/trades/route.ts', 'POST', request(body))
    assert.ok(status === 409 && reply.error.includes('แตกพาร์') && w.calls.length === 0, 'refused without touching the portfolio')
  }
} finally {
  Object.assign(console, { warn: original.warn, error: original.error, info: original.info, log: original.log })
  globalThis.fetch = original.fetch
  for (const [name, value] of original.env) if (value === undefined) delete process.env[name]; else process.env[name] = value
}

// --- 8. screens ---
for (const file of ['components/portfolio/PortfolioDashboard.tsx', 'components/portfolio/DailyActionsWorkspace.tsx']) {
  const source = read(file)
  assert.ok(source.includes('withoutPausedAnalyses(payload.analyses') && source.includes('fetchSplitState()') && source.includes('<StockSplitNotice '), `${file} hides paused advice and says why`)
}
const panel = read('components/portfolio/StockSplitPanel.tsx')
assert.ok(panel.includes('dry_run: true') && panel.includes('expected_shares: review.preview?.shares_before ?? null') && panel.includes('<ConfirmPanel'), 'numbers are shown first and the save is tied to them')
assert.ok(read('components/portfolio/TradePlanWorkspace.tsx').includes('trade-plan-split-warning') && read('components/portfolio/OpportunityHub.tsx').includes('rule-split-warning'))

console.log('✓ Stock split tests passed')

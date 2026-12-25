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
const split = (symbol, effective_date, numerator, denominator, more = {}) => ({ id: `${symbol}-${effective_date}`, symbol, effective_date, numerator, denominator, mode: 'ADJUSTED', shares_before: null, shares_after: null, trades_before: [], created_at: `${effective_date}T15:00:00Z`, ...more })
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
  // Trade dates are Bangkok dates, split dates are US dates. A purchase at 01:00 in Bangkok on the split day is still an old share.
  const D = split('D', '2026-06-10', 10, 1)
  const onDay = more => [trade('BUY', 'D', 10, 1000, '2026-06-01'), { ...trade('BUY', 'D', 5, 1000, '2026-06-10'), ...more }]
  const total = (rows, record = D) => perf.replayLedgerShares(splits.markTradesBeforeSplit(rows, [record]), [record]).get('D')
  assert.equal(total(onDay({ executed_at: '2026-06-09T18:00:00Z' })), 150, '14:00 in New York on the day before')
  assert.equal(total(onDay({ executed_at: '2026-06-10T03:59:00Z' })), 150, 'one minute before midnight in New York')
  assert.equal(total(onDay({ executed_at: '2026-06-10T14:00:00Z' })), 105, 'after the open on the split day')
  assert.equal(total(onDay({})), 105, 'no time and no answer in the record')
  assert.equal(total(onDay({ id: 'x' }), { ...D, trades_before: ['x'] }), 150, 'the answer of the owner')
  assert.equal(total(onDay({ id: 'x', executed_at: '2026-06-10T14:00:00Z' }), { ...D, trades_before: ['x'] }), 105, 'a stored time wins over the answer')
  {
    // sold in that night: 5 of 10 shares at 1,100 with a cost of 1,000 is a profit of 500, not 5,000
    const rows = splits.markTradesBeforeSplit([onDay()[0], { ...trade('SELL', 'D', 5, 1100, '2026-06-10'), executed_at: '2026-06-09T18:00:00Z' }, { ...trade('SELL', 'D', 10, 120, '2026-06-10'), executed_at: '2026-06-10T14:00:00Z' }], [D])
    const night = perf.calculatePerformance(rows, [{ symbol: 'D', shares: 40, cost_basis: 100, current_price: 120 }], [D])
    assert.deepEqual([night.summary.realized_pnl, night.by_symbol[0].ledger_shares ?? 40], [500 + 200, 40])
    const curve = perf.buildPerformanceCurve(rows, { D: [{ date: '2026-06-09', close: 110 }, { date: '2026-06-10', close: 120 }] }, ['2026-06-09', '2026-06-10'], [D], { D: [D] })
    assert.deepEqual(curve.map(point => [point.market_value, point.realized_pnl]), [[11000, 0], [4800, 700]])
  }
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
}).map(item => item.unusual ? [item.numerator, item.denominator, 'unusual', item.blocking] : [item.effective_date, item.blocking])
assert.deepEqual(pendingOf(), [['2026-06-10', true]])
assert.deepEqual(pendingOf({ holding: { symbol: 'TEN', shares: 100, created_at: '2026-01-05T00:00:00Z' } }), [['2026-06-10', false]], 'the owner already changed the shares')
assert.deepEqual(pendingOf({ holding: { symbol: 'TEN', shares: 37, created_at: '2026-01-05T00:00:00Z' } }), [['2026-06-10', true]], 'unknown state pauses')
assert.deepEqual(pendingOf({ recorded: [split('TEN', '2026-06-12', 10, 1, { mode: 'DISMISSED' })] }), [], 'answered, even with a date a few days off')
assert.deepEqual(pendingOf({ recorded: [split('TEN', '2025-06-12', 10, 1)] }).length, 1, 'an older split of the same stock does not hide a new one')
{
  const first = more => pendingOf({ holding: { symbol: 'TEN', shares: 10, created_at: '2026-06-09T18:00:00Z' }, ledger: [{ ...trade('BUY', 'TEN', 10, 100, '2026-06-10'), ...more }] })
  assert.deepEqual(first({ executed_at: '2026-06-10T14:00:00Z' }), [], 'bought on the split day: nothing to do')
  assert.deepEqual(first({ executed_at: '2026-06-09T18:00:00Z' }), [['2026-06-10', true]], 'the first purchase in the night before the split')
  assert.deepEqual(first({}), [['2026-06-10', true]], 'without a time it may be an old share, so ask')
  // shares that no ledger row explains, then one share bought after the split and before the confirmation
  const part = { holding: { symbol: 'TEN', shares: 11, created_at: '2026-01-05T00:00:00Z' }, ledger: [trade('BUY', 'TEN', 1, 100, '2026-06-12')] }
  assert.deepEqual(pendingOf(part), [['2026-06-10', true]], 'a later purchase does not hide the split')
  assert.deepEqual(pendingOf({ ...part, holding: { ...part.holding, created_at: '2026-06-12T00:00:00Z' } }), [], 'a holding opened after the split')
  // an earlier recorded split and a sale in its new shares do not hide the next one
  assert.deepEqual(pendingOf({ holding: { symbol: 'TEN', shares: 50, created_at: '2025-01-05T00:00:00Z' }, recorded: [split('TEN', '2025-06-12', 10, 1)], ledger: [trade('BUY', 'TEN', 10, 1000, '2025-01-05'), trade('SELL', 'TEN', 50, 100, '2025-07-05')] }), [['2026-06-10', true]])
  // a reverse split together with a spin-off (HON, June 2026) is reported with an odd ratio: say so, pause nothing
  const odd = (numerator, denominator) => pendingOf({ providerSplits: [{ symbol: 'TEN', effective_date: '2026-06-10', numerator, denominator }] })
  assert.deepEqual([odd(1907, 2000), odd(1323, 1000), odd(1.5, 1), odd(1_000_000, 954_321), odd(100_001, 100_000), odd(0, 1)], [[[1907, 2000, 'unusual', false]], [[1323, 1000, 'unusual', false]], [[1500, 1000, 'unusual', false]], [[1048, 1000, 'unusual', false]], [], []])
  assert.deepEqual(pendingOf({ providerSplits: [{ symbol: 'TEN', effective_date: '2026-06-10', numerator: 1907, denominator: 2000 }], recorded: [split('TEN', '2026-06-11', 1, 2)] }), [], 'answered by the real ratio')
}
assert.deepEqual(pendingOf({ ledger: [trade('BUY', 'TEN', 5, 1000, '2026-01-05'), trade('SELL', 'TEN', 5, 1000, '2026-02-05'), trade('BUY', 'TEN', 10, 100, '2026-07-05')] }), [], 'sold out before the split')
assert.deepEqual(pendingOf({ ledger: [] }), [['2026-06-10', true]], 'no ledger rows: the holding is older than the split')
assert.deepEqual(pendingOf({ ledger: [], holding: { symbol: 'TEN', shares: 10, created_at: '2026-07-05T00:00:00Z' } }), [])
assert.deepEqual(pendingOf({ nowMs: Date.parse('2026-06-10T07:59:00Z') }), [], 'the evening before, prices are still old')
assert.deepEqual(pendingOf({ nowMs: Date.parse('2026-06-10T08:00:00Z') }).length, 1, 'from the first pre-market trade')
assert.deepEqual([[10, 1], [1, 10], [3, 2], [21, 20], [1323, 1000], [1.5, 1], [2, 2], [0, 1], [20000, 1]].map(([numerator, denominator]) => splits.isShareSplit({ numerator, denominator })), [true, true, true, true, false, false, false, false, false], 'spin-offs are not splits')

// --- 5. pause: unconfirmed, or a result made with the old price ---
{
  const pending = [{ symbol: 'TEN', effective_date: '2026-06-10', numerator: 10, denominator: 1, blocking: true, unusual: false, adjusted_shares: 100 }]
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
    { JUMP: { analysedAt: '2026-06-12T00:00:00Z', priceJump: { before: 100, after: 50 } }, TEN: { analysedAt: '2026-06-12T00:00:00Z', priceJump: { before: 100, after: 50 } }, OLD: { analysedAt: '2026-06-01T00:00:00Z' }, BAD: {}, FINE: { analysedAt: '2026-06-12T00:00:00Z' } },
    { TEN: '2026-06-12', OLD: '2026-06-01', BAD: '2026-06-01', FINE: '2026-06-12' }, ['TEN', 'OLD', 'BAD', 'FINE', 'NEW'],
    { recorded: [split('OLD', '2026-06-10', 1, 8), split('BAD', '2026-06-10', 1, 8), split('NEW', '2026-06-10', 1, 8)], pending: [...pending, { ...pending[0], symbol: 'ODD', blocking: false, unusual: true }], unchecked: ['FINE'] })
  assert.deepEqual([Object.keys(shown.analyses), Object.keys(shown.analysisDates), shown.splitPauses], [['FINE'], ['FINE'], { TEN: 'UNCONFIRMED', OLD: 'OLD_RESULT', BAD: 'OLD_RESULT', JUMP: 'PRICE_JUMP' }])
  assert.deepEqual([shown.splitUnchecked, shown.splitUnusual], [['FINE'], ['ODD']], 'stocks that could not be checked and odd ratios are named')

  const scaled = splits.withPendingSplits([{ symbol: 'TEN', shares: 10, cost_basis: 1000 }, { symbol: 'FINE', shares: 1, cost_basis: null }], pending)
  assert.deepEqual(scaled, [{ symbol: 'TEN', shares: 100, cost_basis: 100 }, { symbol: 'FINE', shares: 1, cost_basis: null }])
  // 10 old shares and 5 bought after the split are 105 shares, not 150; the money put in stays the same
  const mixed = splits.findPendingSplits({ holding: { symbol: 'TEN', shares: 15 }, providerSplits: [{ symbol: 'TEN', effective_date: '2026-06-10', numerator: 10, denominator: 1 }], recorded: [], ledger: [trade('BUY', 'TEN', 10, 1000, '2026-01-05'), trade('BUY', 'TEN', 5, 100, '2026-06-12')], nowMs: YEAR })
  const [row] = splits.withPendingSplits([{ symbol: 'TEN', shares: 15, cost_basis: 700 }], mixed)
  assert.equal(row.shares, 105)
  near(row.cost_basis * row.shares, 10500, 'money put in')
  // the ledger does not explain the holding: it may already be 100 new shares, so never multiply again
  const adjusted = (shares, ledger) => splits.findPendingSplits({ holding: { symbol: 'TEN', shares, created_at: '2025-01-05T00:00:00Z' }, providerSplits: [{ symbol: 'TEN', effective_date: '2026-06-10', numerator: 10, denominator: 1 }], recorded: [], ledger, nowMs: YEAR })
  const bought = trade('BUY', 'TEN', 10, 1000, '2026-01-05')
  assert.deepEqual([adjusted(100, []), adjusted(51, [trade('BUY', 'TEN', 1, 100, '2026-06-12')]), adjusted(30, [bought]), adjusted(15, [bought, trade('BUY', 'TEN', 5, 100, '2026-06-10')]), adjusted(10, [bought])].map(([item]) => [item.blocking, item.adjusted_shares]),
    [[true, null], [true, null], [true, null], [true, null], [true, 100]])
  // undated trades on the split day: the converted number depends on which came first, so it is not known
  const day10 = '2026-06-10'
  assert.deepEqual(adjusted(16, [trade('BUY', 'TEN', 16, 100, '2026-01-05'), trade('BUY', 'TEN', 14, 100, day10), trade('SELL', 'TEN', 14, 100, day10)]).map(item => item.adjusted_shares), [null])
  // bought and sold on that day, nothing else before it: held before the split only if the buy came first
  assert.equal(adjusted(5, [trade('BUY', 'TEN', 14, 100, day10), trade('SELL', 'TEN', 14, 100, day10), trade('BUY', 'TEN', 5, 100, '2026-06-12')]).length, 1)
  assert.deepEqual(splits.unknownShareSymbols([{ symbol: 'ODD', unusual: true, blocking: false, adjusted_shares: 5 }]), ['ODD'])
  assert.deepEqual([splits.withPendingSplits([{ symbol: 'TEN', shares: 100, cost_basis: 7 }], adjusted(100, [])), splits.unknownShareSymbols(adjusted(100, [])), splits.unknownShareSymbols(mixed)], [[{ symbol: 'TEN', shares: 100, cost_basis: 7 }], ['TEN'], []])
  // before the open the quote may still be yesterday's close; the morning's notice stays until live prices arrive
  const marked = Date.parse('2026-06-10T12:35:00Z'), stale = (price, at, jump = { after: 100 }) => splits.isPriceFromBeforeJump(jump, marked, price, Date.parse(at))
  assert.deepEqual([stale(1000, '2026-06-10T13:00:00Z'), stale(null, '2026-06-10T13:00:00Z'), stale(104, '2026-06-10T13:00:00Z'), stale(1000, '2026-06-10T13:34:00Z'), stale(1000, '2026-06-10T13:35:00Z'), stale(1000, '2026-06-11T12:00:00Z')], [true, true, false, true, false, false])
  assert.deepEqual([[10, 100], [55, 100], [56, 100], [179, 100], [180, 100], [null, 100], [10, null], [10, 0]].map(([price, close]) => splits.isSplitSizedJump(price, close)), [true, true, false, false, true, false, false, false])
}

// --- 6. repeat-buy guard, trade dates, statistics, warnings, input ---
{
  const ten = [split('TEN', '2026-06-10', 10, 1)]
  assert.deepEqual(splits.adjustPastTrade({ shares: 2, price: 1000, trade_date: '2026-06-09' }, 'TEN', ten), { shares: 20, price: 100, trade_date: '2026-06-09' })
  assert.deepEqual(splits.adjustPastTrade({ shares: 2, price: 100, trade_date: '2026-06-10' }, 'TEN', ten), { shares: 2, price: 100, trade_date: '2026-06-10' })
  assert.equal(splits.adjustPastTrade({ shares: 2, price: 1000, trade_date: '2026-06-10', executed_at: '2026-06-09T18:00:00Z' }, 'TEN', ten).price, 100, 'bought in the night before the split')
  const problem = (trade_date, executed_at = null, records = ten) => splits.splitTradeProblem({ symbol: 'ten', trade_date, executed_at }, records)?.kind ?? null
  assert.deepEqual([problem('2026-06-09'), problem('2026-06-10'), problem('2026-06-10', '2026-06-09T18:00:00Z'), problem('2026-06-10', '2026-06-10T14:00:00Z'), problem('2026-06-11'), problem('2026-06-09', null, [{ ...ten[0], mode: 'DISMISSED' }]), problem('2026-06-10', null, [])],
    ['BEFORE_SPLIT', 'TIME_NEEDED', 'BEFORE_SPLIT', null, null, null, null])

  const row = (action, before, now, analysis_date = '2026-06-09', evaluated_date = '2026-06-16') => ({ symbol: 'TEN', analysis_date, action, price_at_analysis: before, price_now: now, evaluated_date, pct_change: -89, is_correct: false })
  const judged = splits.adjustTrackRecord([row('BUY', 1000, 110), row('SELL_ALL', 1000, 110), row('HOLD', 1000, 104), row('HOLD', 1000, 106), row('BUY', 1000, 110, '2026-06-10'), row('BUY', 100, 110, '2026-06-11'), row('BUY', 900, 1000, '2026-05-01', '2026-06-09')], ten)
  assert.deepEqual(judged.map(item => [item.pct_change, item.is_correct]), [[10, true], [10, false], [4, true], [6, false], [10, true], [-89, false], [-89, false]], 'only results that cross the split are judged again')

  assert.ok(splits.priceSetBeforeSplit('ten', '2026-06-01T00:00:00Z', ten) && !splits.priceSetBeforeSplit('TEN', '2026-06-11T00:00:00Z', ten) && !splits.priceSetBeforeSplit('TEN', '2026-06-01T00:00:00Z', [{ ...ten[0], mode: 'DISMISSED' }]))

  const good = { symbol: ' brk.b ', effective_date: '2026-06-10', numerator: '10', denominator: 1, mode: 'ADJUSTED', dry_run: true }
  assert.deepEqual(splits.parseSplitInput(good, '2026-06-10'), { symbol: 'BRK.B', effective_date: '2026-06-10', numerator: 10, denominator: 1, mode: 'ADJUSTED', expected_shares: null, dry_run: true, trades_before: [], trades_after: [] })
  for (const bad of [{ symbol: '' }, { symbol: 'A B' }, { effective_date: '2026-02-30' }, { effective_date: '2026-06-11' }, { numerator: 1 }, { numerator: 1.5 }, { numerator: 0 }, { numerator: 10001 }, { numerator: '' }, { mode: 'X' }, { expected_shares: 'x' }, { trades_before: 'x' }, { trades_after: ['1'] }]) {
    assert.throws(() => splits.parseSplitInput({ ...good, ...bad }, '2026-06-10'), splits.SplitValidationError, JSON.stringify(bad))
  }
}

// --- 7. the real server loader and routes ---
const HOUR = 3600_000
const now = Date.now()
const day = offset => new Date(now + offset * 24 * HOUR).toISOString().slice(0, 10)
function world({ holdings, recorded = [], ledger = [], yahoo = {}, tableError = null, baselines = {}, prices = {}, rpc = {}, times = [], stored = {}, history = [], storedError = null, advice = 'HOLD' }) {
  const w = { saved: {}, prompts: [], runs: [], calls: [] }
  const tables = {
    holdings: holdings.map(row => ({ user_id: 'u1', portfolio_id: 'p1', created_at: '2020-01-01T00:00:00Z', ...row })),
    user_settings: [{ user_id: 'u1', portfolio_id: 'p1', dime_balance: 1000, monthly_topup_budget: 0 }],
    daily_analyses: Object.entries(baselines).map(([symbol, value]) => [symbol, typeof value === 'number' ? { lastClose: value, action: 'HOLD' } : value]).map(([symbol, { lastClose, action }]) => ({ user_id: 'u1', portfolio_id: 'p1', symbol, analysis_date: day(-1), error: null, result: { symbol, technical: { ...technical, lastClose }, recommendation: { action, buyConditions: '', sellConditions: '' }, summary: '', analysedAt: new Date(now - 24 * HOUR).toISOString() } })).concat(history.map(row => ({ user_id: 'u1', portfolio_id: 'p1', error: null, ...row }))),
    manual_latest_analyses: Object.entries(stored).map(([symbol, result]) => ({ user_id: 'u1', portfolio_id: 'p1', symbol, result, analysed_at: result.analysedAt })),
    portfolio_stock_splits: recorded.map(row => ({ user_id: 'u1', portfolio_id: 'p1', ...row })),
    portfolio_transaction_times: times.map(row => ({ user_id: 'u1', portfolio_id: 'p1', ...row })),
    portfolios: [{ id: 'p1', user_id: 'u1', name: 'A', is_default: true }],
    portfolio_transactions: ledger.map(row => ({ user_id: 'u1', portfolio_id: 'p1', ...row })),
  }
  const from = table => {
    let rows = [...(tables[table] ?? [])]
    const keep = test => { rows = rows.filter(test); return query }
    const error = table === 'portfolio_stock_splits' ? tableError : table === 'manual_latest_analyses' ? storedError : null
    const query = {
      select: () => query, order: () => query, limit: () => query, match: values => keep(row => Object.entries(values).every(([key, value]) => row[key] === value)),
      eq: (key, value) => keep(row => row[key] === value), in: (key, values) => keep(row => values.includes(row[key])), is: (key, value) => keep(row => row[key] === value),
      gt: (key, value) => keep(row => row[key] > value), gte: (key, value) => keep(row => row[key] >= value), lte: (key, value) => keep(row => row[key] <= value),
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
        ? JSON.parse(batch[1]).map(item => JSON.stringify({ s: item.s, a: advice, tb: false, et: [], ev: [], sm: 'x', bc: '', sc: '', hr: '', ni: [], c: '', o: '', r: [], n: [] })).join('\n')
        : JSON.stringify({ action: advice, thesisBroken: false, sellAllEvidenceTypes: [], sellAllEvidence: [], technicalSummary: 'x', summary: 'x', buyConditions: '', sellConditions: '', holdReason: '', newsImpact: [] }) } }] })
    }
    assert.equal(url.hostname, 'finnhub.io')
    const price = prices[url.searchParams.get('symbol')] ?? 100
    if (url.pathname.endsWith('/quote')) return json({ c: price, d: 0, dp: 0, h: price, l: price, o: price, pc: price, t: 1 })
    return json(url.pathname.endsWith('/company-news') ? [] : url.pathname.endsWith('/metric') ? { metric: {} } : { earningsCalendar: [] })
  }
  w.overrides = {
    '@/lib/supabase/server': { createClient: async () => db, createServiceClient: async () => db },
    '@/lib/supabase/runtime-safety.mjs': { isProductionCronRequestAllowed: async () => true },
    'next/headers': { cookies: async () => ({ get: () => undefined }) },
    '@/lib/portfolio-context': { ACTIVE_PORTFOLIO_COOKIE: 'x', isPortfolioFoundationMissing: () => false, resolveActivePortfolio: async () => ({ mode: 'portfolio', portfolioId: 'p1', portfolio: { name: 'A' } }), noPortfolioResponse: () => { throw new Error('no portfolio') } },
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
  const known10 = [trade('BUY', 'TEN', 10, 100, day(-30))]
  const inputOf = w => JSON.parse(w.prompts.find(prompt => /\nINPUT=/.test(prompt)).match(/\nINPUT=(\[.*\])$/s)[1])
  const ago = (hours, more) => ({ analysedAt: new Date(now - hours * HOUR).toISOString(), ...more })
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

  // the stored time decides on which side of the split a purchase dated on the split day is
  {
    const ledger = [{ ...trade('BUY', 'TEN', 10, 100, day(-2)), created_at: 'c' }]
    const at = async executed_at => (await calls(world({ holdings: [{ symbol: 'TEN', shares: 10, created_at: new Date(now).toISOString() }], yahoo, ledger, times: [{ transaction_id: ledger[0].id, executed_at }] }), SPLITS, 'GET', request()))[1].pending.map(item => item.blocking)
    assert.deepEqual([await at(`${day(-2)}T14:00:00Z`), await at(`${day(-3)}T18:00:00Z`)], [[], [true]])
  }

  // scheduled run after the close
  {
    const w = world({ holdings: held, yahoo, prices: { TEN: 100, FINE: 100 }, ledger: known10 })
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
    // the owner already typed 100 shares, but no ledger row proves it: neither 100 nor 1,000 may be assumed
    const typed = world({ holdings: [{ symbol: 'TEN', shares: 100 }, { symbol: 'FINE', shares: 100 }], yahoo })
    await calls(typed, DAILY, 'GET', request())
    assert.deepEqual(inputOf(typed).map(item => [item.s, item.w ?? null]), [['FINE', null]])
    // Yahoo is down and REV went from 2 to 20: name it, hide its old result, and do not weigh the others against it
    const reverse = more => world({ holdings: [{ symbol: 'FINE', shares: 45 }, { symbol: 'REV', shares: 1000 }], yahoo: { REV: 'fail' }, baselines: { FINE: 100, REV: { lastClose: 2, action: 'BUY' } }, prices: { FINE: 100, REV: 20 }, ...more })
    const blind = reverse()
    await calls(blind, DAILY, 'GET', request())
    assert.deepEqual([inputOf(blind).map(item => [item.s, item.w ?? null]), blind.saved.REV.priceJump, blind.saved.REV.recommendation.action, blind.runs[0].error_summary.includes('REV')], [[['FINE', null]], { before: 2, after: 20 }, 'HOLD', true])
    // Yahoo answers but does not list it yet: REV is still analysed, the others are just not weighed against it
    const late = reverse({ yahoo: {} })
    await calls(late, DAILY, 'GET', request())
    assert.deepEqual([inputOf(late).map(item => [item.s, item.w ?? null]), late.saved.REV.priceJump], [[['FINE', null], ['REV', null]], undefined])
    // a recorded split explains the price change
    const explained = reverse({ recorded: [split('REV', day(-1), 1, 10, { created_at: new Date(now - HOUR).toISOString() })] })
    await calls(explained, DAILY, 'GET', request())
    assert.deepEqual([inputOf(explained).find(item => item.s === 'FINE').w, explained.saved.REV.priceJump], [18.4, undefined])
    // a newer result made at the new price survives the run; an older one is replaced by the notice
    const run = async more => { const w = reverse(more); await calls(w, DAILY, 'GET', request()); return w }
    assert.equal((await run({ stored: { REV: ago(2, { usedPrice: 20 }) } })).saved.REV, undefined)
    assert.ok((await run({ stored: { REV: ago(48, { usedPrice: 20 }) } })).saved.REV.priceJump)
    // the latest result has no close: compare with the one before it
    const gap = await run({ baselines: { FINE: 100, REV: { lastClose: null, action: 'BUY' } }, history: [{ symbol: 'REV', analysis_date: day(-2), result: { symbol: 'REV', technical: { ...technical, lastClose: 2 }, recommendation: { action: 'BUY', buyConditions: '', sellConditions: '' }, summary: '', analysedAt: new Date(now - 48 * HOUR).toISOString() } }] })
    assert.deepEqual(gap.saved.REV.priceJump, { before: 2, after: 20 })
    // nothing to compare with: say so
    const none = await run({ baselines: { FINE: 100 } })
    assert.ok(none.runs[0].error_summary.includes('no earlier price') && none.runs[0].error_summary.includes('REV'))
    // another portfolio's history is not this one's
    const other = reverse()
    const from = other.db.from
    other.db.from = table => { const query = from(table); if (table === 'daily_analyses') { const eq = query.eq; query.eq = (key, value) => eq(key, key === 'portfolio_id' ? 'p2' : value) } return query }
    await calls(other, DAILY, 'GET', request())
    assert.equal(other.saved.REV.priceJump, undefined)
  }

  // scheduled run before the open
  {
    const w = world({ holdings: [...held, { symbol: 'LATE', shares: 10 }, { symbol: 'DONE', shares: 10 }], yahoo, baselines: { TEN: 1000, FINE: 100, LATE: { lastClose: 1000, action: 'BUY' }, DONE: 100 }, prices: { LATE: 100 },
      recorded: [split('DONE', day(-3), 10, 1, { created_at: new Date(now - HOUR).toISOString() })] })
    assert.equal((await calls(w, PREMARKET, 'GET', request()))[0], 200)
    assert.deepEqual(Object.keys(w.saved).sort(), ['FINE', 'LATE'], 'unconfirmed and older than the confirmation keep the previous result')
    // a real drop and a split look the same: the old BUY must not stay on the screen, in this version or an older one
    const marker = w.saved.LATE
    assert.deepEqual([marker.priceJump, marker.recommendation, marker.baselineAction, marker.sizing, Date.parse(marker.analysedAt) >= now], [{ before: 1000, after: 100 }, { action: 'HOLD', buyConditions: '', sellConditions: '' }, 'BUY', undefined, true])
    assert.ok(!w.prompts.some(prompt => prompt.match(/\nINPUT=(\[.*\])$/s)?.[1].includes('"LATE"')), 'no AI call for it')
    assert.deepEqual(splits.withoutPausedAnalyses({ LATE: marker }, { LATE: day(0) }, ['LATE'], { recorded: [], pending: [], unchecked: [] }).analyses, {})
  }
  {
    // reverse split 1:10 before Yahoo reports it: ten times the price must not dilute the weight of the other stocks
    const w = world({ holdings: [{ symbol: 'BIG', shares: 45 }, { symbol: 'REV', shares: 1000 }], baselines: { BIG: 100, REV: 2 }, prices: { BIG: 100, REV: 20 } })
    await calls(w, PREMARKET, 'GET', request())
    const [item] = JSON.parse(w.prompts[0].match(/\nINPUT=(\[.*\])$/s)[1])
    assert.deepEqual([item.s, item.w ?? null], ['BIG', null], 'the weight is unknown, not 18%')
    // a split that Yahoo did report: its shares are already converted (10 -> 100 at 100), so the weight stays known
    const known = world({ holdings: [{ symbol: 'BIG', shares: 45 }, { symbol: 'TEN', shares: 10 }], yahoo, baselines: { BIG: 100, TEN: 1000 }, prices: { BIG: 100, TEN: 100 }, ledger: known10 })
    await calls(known, PREMARKET, 'GET', request())
    const [weighed] = JSON.parse(known.prompts[0].match(/\nINPUT=(\[.*\])$/s)[1])
    assert.deepEqual([weighed.s, weighed.w], ['BIG', 31])
    const typed = world({ holdings: [{ symbol: 'BIG', shares: 45 }, { symbol: 'TEN', shares: 100 }], yahoo, baselines: { BIG: 100, TEN: 1000 }, prices: { BIG: 100, TEN: 100 } })
    await calls(typed, PREMARKET, 'GET', request())
    assert.deepEqual(inputOf(typed).map(item => [item.s, item.w ?? null]), [['BIG', null]], 'typed by hand and not confirmed: unknown')
    // a result the owner made at the new price is newer and valid; one made at the old price, an older one and an old notice are not
    const kept = async result => Boolean((await (async () => { const w = world({ holdings: [{ symbol: 'LATE', shares: 10 }], baselines: { LATE: 1000 }, prices: { LATE: 390 }, stored: { LATE: result } }); await calls(w, PREMARKET, 'GET', request()); return w })()).saved.LATE?.priceJump)
    assert.deepEqual([await kept(ago(2, { usedPrice: 400 })), await kept(ago(2, { usedPrice: 1000 })), await kept(ago(48, { usedPrice: 400 })), await kept(ago(2, { usedPrice: 400, priceJump: { before: 1000, after: 400 } })), await kept(ago(2, { usedPrice: null }))], [false, true, true, true, true])
  }

  // manual analysis
  {
    const [status, body] = await calls(world({ holdings: held, yahoo }), 'app/api/analyze/route.ts', 'POST', request({ symbol: 'TEN' }))
    assert.ok(status === 409 && body.error.includes('แตกพาร์แล้วแต่ยังไม่ได้ยืนยัน'))
    assert.equal((await calls(world({ holdings: held, yahoo }), 'app/api/analyze/route.ts', 'POST', request({ symbol: 'FINE' })))[0], 200)
    // the notice of this morning is not replaced by a result made with yesterday's close
    const real = Date.now, morning = Date.parse('2026-06-10T13:00:00Z')
    const press = async (price, at) => {
      const w = world({ holdings: [{ symbol: 'FINE', shares: 10 }], prices: { FINE: price }, stored: { FINE: { analysedAt: '2026-06-10T12:35:00Z', usedPrice: 100, priceJump: { before: 1000, after: 100 } } } })
      Date.now = () => at
      try { return [(await calls(w, 'app/api/analyze/route.ts', 'POST', request({ symbol: 'FINE' })))[0], w.prompts.length > 0] } finally { Date.now = real }
    }
    assert.deepEqual([await press(1000, morning), await press(100, morning), await press(1000, morning + HOUR)], [[409, false], [200, true], [200, true]])
    // the weight of this stock is unknown while another one may be counted in the wrong unit
    const weight = async more => { const w = world({ holdings: [{ symbol: 'FINE', shares: 45 }, { symbol: 'REV', shares: 1000 }], baselines: { REV: 2 }, prices: { FINE: 100, REV: 20 }, ...more }); await calls(w, 'app/api/analyze/route.ts', 'POST', request({ symbol: 'FINE' })); return /18\.4\d*%/.test(w.prompts.join('')) }
    assert.deepEqual([await weight({}), await weight({ yahoo: { REV: 'fail' } }), await weight({ yahoo: { REV: [[day(-2), 1, 10]] } }), await weight({ recorded: [split('REV', day(-1), 1, 10, { created_at: new Date(now - HOUR).toISOString() })] })], [false, false, false, true])
  }

  // saving, undoing and error messages
  {
    const ok = world({ holdings: held, rpc: { record_stock_split: () => ({ data: { shares_after: 100 }, error: null }), undo_stock_split: () => ({ data: {}, error: null }) } })
    const input = { symbol: 'TEN', effective_date: day(-2), numerator: 10, denominator: 1, mode: 'ADJUSTED', expected_shares: 10, dry_run: false }
    assert.deepEqual(await calls(ok, SPLITS, 'POST', request(input)), [200, { ok: true, shares_after: 100 }])
    const args = ok.calls.at(-1)[1]
    assert.deepEqual([args.p_user_id, args.p_portfolio_id, args.p_expected_shares, args.p_dry_run, args.p_trades_before, args.p_trades_after], ['u1', 'p1', 10, false, [], []], 'owner and portfolio come from the session')
    // trades of the split day without a time come back as a question
    const sameDay = [{ ...trade('BUY', 'TEN', 5, 100, day(-2)), id: 'undated', created_at: '1' }, { ...trade('SELL', 'TEN', 2, 100, day(-2)), id: 'timed', created_at: '2' }, { ...trade('BUY', 'TEN', 9, 100, day(-2)), id: 'other', portfolio_id: 'p2', created_at: '3' }]
    const asked = await calls(world({ holdings: held, ledger: sameDay, times: [{ transaction_id: 'timed', executed_at: `${day(-2)}T14:00:00Z` }], rpc: { record_stock_split: () => ({ data: null, error: { code: 'P0001', message: 'same day trades need an answer' } }) } }), SPLITS, 'POST', request(input))
    assert.deepEqual([asked[0], asked[1].same_day_trades], [409, [{ id: 'undated', transaction_type: 'BUY', shares: 5, created_at: '1' }]])
    assert.equal((await calls(ok, SPLITS, 'DELETE', request(null, '?id=11111111-1111-4111-8111-111111111111')))[0], 200)
    assert.equal(ok.calls.at(-1)[1].p_record_only, false)
    await calls(ok, SPLITS, 'DELETE', request(null, '?id=11111111-1111-4111-8111-111111111111&record_only=1'))
    assert.equal(ok.calls.at(-1)[1].p_record_only, true)
    const stuck = await calls(world({ holdings: held, rpc: { undo_stock_split: () => ({ data: null, error: { code: 'P0001', message: 'holding changed after split' } }) } }), SPLITS, 'DELETE', request(null, '?id=11111111-1111-4111-8111-111111111111'))
    assert.deepEqual([stuck[0], stuck[1].record_only_possible], [409, true], 'the screen can offer to remove the record only')
    assert.equal((await calls(ok, SPLITS, 'DELETE', request(null, '?id=1')))[0], 400)
    assert.equal((await calls(ok, SPLITS, 'POST', request({ ...input, numerator: 1 })))[0], 400)
    // every error the database can raise has its own Thai message
    const raised = new Set([...read('supabase/migration_stock_splits_v1.46.0.sql').split('CREATE TABLE')[1].matchAll(/RAISE EXCEPTION '([^']+)'/g)].map(match => match[1]))
    assert.ok(raised.size >= 16)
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
    assert.ok(source.indexOf('splitTradeProblem(') > 0 && source.indexOf('splitTradeProblem(') < source.indexOf('.rpc('), `${file} checks the split before it writes`)
  }
  {
    const body = { transaction_type: 'BUY', symbol: 'TEN', shares: 1, price: 1000, fee: 0, trade_date: day(-3) }
    const w = world({ holdings: held, recorded: [split('TEN', day(-2), 10, 1)] })
    const [status, reply] = await calls(w, 'app/api/trades/route.ts', 'POST', request(body))
    assert.ok(status === 409 && reply.error.includes('แตกพาร์') && w.calls.length === 0, 'refused without touching the portfolio')
    // on the split day the time is required, also for a hand-written ledger row and for a plan, whose form has no time
    for (const [file, more] of [['app/api/trades/route.ts', {}], ['app/api/transactions/route.ts', {}], ['app/api/trade-plans/execute/route.ts', { trade_plan_id: '11111111-1111-4111-8111-111111111111', executed_time: '22:00' }]]) {
      const plain = world({ holdings: held, recorded: [split('TEN', day(-2), 10, 1)] })
      const reply2 = await calls(plain, file, 'POST', request({ ...body, trade_date: day(-2), ...more }))
      assert.ok(reply2[0] === 409 && reply2[1].error.includes('ใส่เวลา') && plain.calls.length === 0, `${file}: ${JSON.stringify(reply2)}`)
    }
    const timed = world({ holdings: held, recorded: [split('TEN', day(-2), 10, 1)], rpc: { record_synced_trade_at: () => ({ data: {}, error: null }) } })
    assert.equal((await calls(timed, 'app/api/trades/route.ts', 'POST', request({ ...body, trade_date: day(-2), executed_time: '22:00' })))[0], 200)
    // and the ledger comparison uses the time
    const items = [trade('BUY', 'TEN', 10, 1000, day(-5)), { ...trade('BUY', 'TEN', 5, 1000, day(-2)), id: 'night' }].map(row => ({ ...row, note: null, created_at: '1', updated_at: '1' }))
    const compare = async times => (await calls(world({ holdings: [{ symbol: 'TEN', shares: 150 }], recorded: [split('TEN', day(-2), 10, 1)], ledger: items.map(row => ({ ...row, sync_portfolio: false })), times, rpc: { get_decrypted_portfolio_transactions: () => ({ data: items, error: null }) } }), 'app/api/transactions/route.ts', 'GET', request()))[1].reconciliation[0]
    assert.deepEqual([(await compare([{ transaction_id: 'night', executed_at: `${day(-3)}T18:00:00Z` }])).is_match, (await compare([])).ledger_shares], [true, 105])
  }

  // a spin-off ratio: the stock itself is still analysed, but its value is not counted until the owner answers
  {
    const spin = more => world({ holdings: [{ symbol: 'FINE', shares: 45 }, { symbol: 'HON', shares: 10 }], yahoo: { HON: [[day(-2), 1907, 2000]] }, ledger: [trade('BUY', 'HON', 10, 100, day(-30))], baselines: { FINE: 100, HON: 100 }, prices: { FINE: 100, HON: 100 }, ...more })
    for (const route of [DAILY, PREMARKET]) {
      const w = spin()
      await calls(w, route, 'GET', request())
      const seen = inputOf(w)
      assert.deepEqual([seen.map(item => item.s).sort(), seen.find(item => item.s === 'FINE').w ?? null, w.saved.HON.usedPrice], [['FINE', 'HON'], null, 100], route)
    }
    const answered = spin({ recorded: [split('HON', day(-2), 1907, 2000, { mode: 'DISMISSED' })] })
    await calls(answered, DAILY, 'GET', request())
    assert.ok(inputOf(answered).find(item => item.s === 'FINE').w > 80)
    const manual = async more => { const w = spin(more); await calls(w, 'app/api/analyze/route.ts', 'POST', request({ symbol: 'FINE' })); return /81\.8/.test(w.prompts.join('')) }
    assert.deepEqual([await manual({}), await manual({ recorded: [split('HON', day(-2), 1907, 2000, { mode: 'DISMISSED' })] })], [false, true])
    // and the 30% limit does not use it either: with the cash, FINE is 44% of what is known and 14% if HON were counted
    const dismissed = [split('HON', day(-2), 1907, 2000, { mode: 'DISMISSED' })]
    const three = [{ symbol: 'FINE', shares: 20 }, { symbol: 'OTH', shares: 15 }, { symbol: 'HON', shares: 100 }]
    const action = async (route, symbol, holdings, more) => {
      const w = spin({ holdings, advice: 'BUY', baselines: { FINE: 100, OTH: 100, HON: 100 }, ...more })
      const [, body] = await calls(w, route, route === DAILY || route === PREMARKET ? 'GET' : 'POST', request({ symbol }))
      return (route === DAILY || route === PREMARKET ? w.saved[symbol] : body).recommendation.action
    }
    for (const route of [DAILY, PREMARKET, 'app/api/analyze/route.ts']) {
      assert.deepEqual([await action(route, 'FINE', three, {}), await action(route, 'FINE', three, { recorded: dismissed })], ['HOLD', 'BUY'], route)
    }
    // the value of the spun-off stock itself is unknown too, so it gets no BUY before the answer
    const small = [{ symbol: 'FINE', shares: 400 }, { symbol: 'HON', shares: 10 }]
    for (const route of [DAILY, PREMARKET, 'app/api/analyze/route.ts']) {
      assert.deepEqual([await action(route, 'HON', small, {}), await action(route, 'HON', small, { recorded: dismissed })], ['HOLD', 'BUY'], route)
    }
  }

  // the split stock analysed by hand before Yahoo lists it: no BUY from a value that is ten times too small
  {
    const holdings = [{ symbol: 'FINE', shares: 400 }, { symbol: 'TEN', shares: 10 }]
    const run = async (lastClose, more = {}) => {
      const w = world({ holdings, advice: 'BUY', baselines: { FINE: 100, TEN: lastClose }, prices: { FINE: 100, TEN: 100 }, ...more })
      const [, body] = await calls(w, 'app/api/analyze/route.ts', 'POST', request({ symbol: 'TEN' }))
      return body.recommendation.action
    }
    assert.deepEqual([await run(1000), await run(100)], ['HOLD', 'BUY'])
    // an old close is not a base to compare with
    const old = { symbol: 'TEN', analysis_date: day(-30), result: { symbol: 'TEN', technical: { ...technical, lastClose: 1000 }, recommendation: { action: 'HOLD', buyConditions: '', sellConditions: '' }, summary: '', analysedAt: new Date(now - 30 * 24 * HOUR).toISOString() } }
    const w = world({ holdings, advice: 'BUY', history: [old], baselines: { FINE: 100 }, prices: { FINE: 100, TEN: 100 } })
    const [, body] = await calls(w, 'app/api/analyze/route.ts', 'POST', request({ symbol: 'TEN' }))
    assert.equal(body.recommendation.action, 'BUY')
    for (const route of [DAILY, PREMARKET]) {
      const aged = world({ holdings, history: [old], baselines: { FINE: 100 }, prices: { FINE: 100, TEN: 100 }, yahoo: route === DAILY ? { TEN: 'fail' } : {} })
      await calls(aged, route, 'GET', request())
      assert.equal(aged.saved.TEN?.priceJump, undefined, `${route} old close`)
      assert.ok(inputOf(aged).find(item => item.s === 'FINE').w !== undefined, `${route} weights`)
    }
    // Yahoo answered: the run says why the stock was not weighed
    const answered = world({ holdings, baselines: { FINE: 100, TEN: 1000 }, prices: { FINE: 100, TEN: 100 } })
    await calls(answered, DAILY, 'GET', request())
    assert.ok(answered.runs[0].error_summary.includes('not counted for weights') && answered.runs[0].error_summary.includes('TEN'))
  }

  // market page: no summary made with the wrong units
  {
    const row = (symbol, summary) => ({ symbol, analysis_date: day(-3), error: null, user_id: 'u1', portfolio_id: 'p1', result: { summary, analysedAt: new Date(now - 72 * HOUR).toISOString() } })
    const page = async over => {
      const w = world({ holdings: held, ...over })
      const from = w.db.from
      w.db.from = table => table === 'daily_analyses' ? (() => { const q = { select: () => q, eq: () => q, in: () => q, is: () => q, gte: () => q, lte: () => q, order: () => q, limit: async () => ({ data: [row('TEN', 'old'), row('FINE', 'ok')], error: null }), then: r => r({ data: [row('TEN', 'old'), row('FINE', 'ok')], error: null }) }; q.limit = () => q; return q })() : from(table)
      const [, body] = await calls(w, 'app/api/market-intelligence/route.ts', 'GET')
      return [body.insights.map(item => item.symbol).sort(), body.warnings.filter(text => text.includes('แตกพาร์')).length]
    }
    assert.deepEqual(await page({ yahoo }), [['FINE'], 1], 'waiting for confirmation')
    assert.deepEqual(await page({ recorded: [split('TEN', day(-2), 10, 1)] }), [['FINE'], 0], 'summary older than the split')
    assert.deepEqual(await page({ tableError: MISSING }), [['FINE', 'TEN'], 0])
    const notice = hours => ({ stored: { TEN: ago(hours, { priceJump: { before: 1000, after: 100 } }), FINE: ago(1, { usedPrice: 100 }) } })
    assert.deepEqual([await page(notice(1)), await page(notice(90))], [[['FINE'], 0], [['FINE', 'TEN'], 0]], 'the summary behind a price notice is left out until a newer one exists')
    // one failing source does not switch the other off
    assert.deepEqual(await page({ ...notice(1), tableError: { code: '57014', message: 'x' } }), [['FINE'], 1])
    assert.deepEqual(await page({ yahoo, storedError: { code: '57014', message: 'x' } }), [['FINE'], 1])
    assert.deepEqual(await page({ tableError: { code: '57014', message: 'x' } }), [['FINE', 'TEN'], 1], 'the page still opens and says the check failed')
  }
} finally {
  Object.assign(console, { warn: original.warn, error: original.error, info: original.info, log: original.log })
  globalThis.fetch = original.fetch
  for (const [name, value] of original.env) if (value === undefined) delete process.env[name]; else process.env[name] = value
}

// --- 8. screens ---
for (const file of ['components/portfolio/PortfolioDashboard.tsx', 'components/portfolio/DailyActionsWorkspace.tsx']) {
  const source = read(file)
  assert.ok(source.includes('withoutPausedAnalyses(payload.analyses') && source.includes('fetchSplitState()') && /<StockSplitNotice [^>]*unchecked=[^>]*unusual=/.test(source), `${file} hides paused advice and says why`)
}
const panel = read('components/portfolio/StockSplitPanel.tsx')
assert.ok(panel.includes('dry_run: true') && panel.includes('expected_shares: review.preview?.shares_now ?? null') && panel.includes('<ConfirmPanel'), 'numbers are shown first and the save is tied to them')
assert.ok(panel.includes('disabled={busy || sameDay.trades.some(trade => !sameDay.answers[trade.id])}'), 'every trade of the split day needs an answer')
assert.ok(read('components/portfolio/TradePlanWorkspace.tsx').includes('trade-plan-split-warning') && read('components/portfolio/OpportunityHub.tsx').includes('rule-split-warning'))

console.log('✓ Stock split tests passed')

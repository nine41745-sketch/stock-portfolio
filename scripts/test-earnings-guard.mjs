// v1.45.2: no BUY within 7 days of a known earnings date, and a failed lookup never reads as "no earnings".
// No network and no database: Finnhub, the AI call and Supabase are replaced.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
function load(file, overrides = {}, cache = new Map()) {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full).exports
  const loaded = { exports: {} }
  cache.set(full, loaded)
  const source = ts.transpileModule(fs.readFileSync(full, 'utf8'), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', source)(name => {
    if (name in overrides) return overrides[name]
    if (name.startsWith('@/')) return load(`${name.slice(2)}.ts`, overrides, cache)
    if (name.startsWith('.')) return load(`${path.join(path.dirname(full), name).replace(/\.ts$/, '')}.ts`, overrides, cache)
    return require(name)
  }, loaded, loaded.exports)
  return loaded.exports
}

// --- 1. the stored date ---
const { storedUpcomingEarnings } = load('lib/earnings-status.ts')
const today = new Date('2027-01-20T06:20:00Z')
assert.deepEqual(storedUpcomingEarnings({ date: '2027-01-26', daysUntil: 40, hour: 'amc' }, today), { date: '2027-01-26', daysUntil: 6, hour: 'amc' }, 'the days are counted again from today')
assert.equal(storedUpcomingEarnings({ date: '2027-01-20' }, today).daysUntil, 0)
for (const bad of [null, undefined, 'x', {}, { date: '2027-01-19' }, { date: '2027-04-01' }, { date: '26/01/2027' }, { date: '2027-13-40' }, { date: 5 }]) assert.equal(storedUpcomingEarnings(bad, today), null)

// --- 2. lookup for held stocks ---
const silent = { error: console.error, warn: console.warn }
const found = date => ({ status: 'found', earnings: { date, daysUntil: 1, hour: null } })
const none = { status: 'none', earnings: null }
const unknown = { status: 'unknown', earnings: null }
function fakeSupabase(result) {
  const calls = []
  const builder = new Proxy({}, { get: (_, method) => method === 'then'
    ? (resolve, reject) => (result instanceof Error ? Promise.reject(result) : Promise.resolve(result)).then(resolve, reject)
    : (...args) => { calls.push([method, ...args]); return builder } })
  return { calls, client: { from: table => { calls.push(['from', table]); return builder } } }
}
async function lookup(statuses, result, portfolioId = 'p1') {
  const asked = []
  const { getHoldingEarnings } = load('lib/holding-earnings.ts', { '@/lib/finnhub': { getUpcomingEarningsStatusForSymbols: async (symbols, options) => { asked.push([symbols, options]); return structuredClone(statuses) } } })
  const db = fakeSupabase(result)
  const out = await getHoldingEarnings(db.client, { userId: 'u1', portfolioId, symbols: Object.keys(statuses), deadline: 123 }, today)
  return { out, calls: db.calls, asked }
}
try {
  console.error = () => {}
  console.warn = () => {}
  const fine = await lookup({ AAA: found('2027-01-22'), ETF: none }, { data: [], error: null })
  assert.deepEqual(fine.out, { AAA: found('2027-01-22'), ETF: none })
  assert.equal(fine.calls.length, 0, 'the database is not asked when every lookup worked')
  assert.deepEqual(fine.asked, [[['AAA', 'ETF'], { deadline: 123 }]])

  const rows = [
    { symbol: 'AAA', earnings: { date: '2027-01-21' } },
    { symbol: 'LOST', earnings: { date: '2027-01-25', hour: 'bmo' } }, { symbol: 'LOST', earnings: { date: '2027-02-20' } },
    { symbol: 'PAST', earnings: { date: '2027-01-19' } }, { symbol: 'PAST', earnings: { date: '2027-01-26' } }, { symbol: 'NODATE', earnings: null }, { symbol: 'NODATE', earnings: { date: '2027-01-26' } }, { symbol: 'ETF', earnings: { date: '2027-01-21' } },
  ]
  const restored = await lookup({ AAA: found('2027-01-22'), LOST: unknown, PAST: unknown, NODATE: unknown, NEW: unknown, ETF: none }, { data: rows, error: null })
  assert.deepEqual(restored.out, { AAA: found('2027-01-22'), LOST: { status: 'found', earnings: { date: '2027-01-25', daysUntil: 5, hour: 'bmo' } }, PAST: unknown, NODATE: unknown, NEW: unknown, ETF: none }, 'only failed lookups use a stored date, and only the one in the latest analysis while it is still ahead')
  const has = (...call) => restored.calls.some(item => JSON.stringify(item) === JSON.stringify(call))
  assert.ok(has('from', 'daily_analyses') && has('eq', 'user_id', 'u1') && has('eq', 'portfolio_id', 'p1') && has('in', 'symbol', ['LOST', 'PAST', 'NODATE', 'NEW']) && has('is', 'error', null) && has('gte', 'analysis_date', '2026-12-21'), 'the query stays inside this user and portfolio')
  assert.ok(!(await lookup({ LOST: unknown }, { data: [], error: null }, null)).calls.some(call => call[1] === 'portfolio_id'))
  assert.deepEqual((await lookup({ LOST: unknown }, { data: null, error: { message: 'down' } })).out, { LOST: unknown }, 'a database error does not stop the analysis')
  assert.deepEqual((await lookup({ LOST: unknown }, new Error('network'))).out, { LOST: unknown })
} finally {
  Object.assign(console, silent)
}

// --- 3. the guard ---
const { applyEarningsBuyGuard } = load('lib/earnings-guard.ts')
const analysis = (action, extra = {}) => ({
  symbol: 'AAA', summary: 'สรุปจาก AI', technicalSummary: 'x', newsImpact: [], risks: [], disclaimer: '', analysedAt: '2027-01-20T06:20:00Z',
  risksAndOpportunities: { caution: 'ระวังเดิม', opportunity: 'โอกาส' }, recommendation: { action, buyConditions: 'ซื้อเมื่อย่อ', sellConditions: 'ขายเมื่อเด้ง' },
  decisionTrace: { aiProposedAction: action, steps: [] }, usedPrice: 100, usedNews: [],
  technical: { trend: 'DOWNTREND', rsi14: 30, support: 95, resistance: 120, macd: {}, bollinger: {} }, ...extra,
})
const at = daysUntil => ({ date: '2027-01-23', daysUntil, hour: null })
for (const days of [0, 3, 7]) {
  const blocked = applyEarningsBuyGuard(analysis('BUY'), at(days))
  assert.equal(blocked.recommendation.action, 'HOLD', `${days} days before earnings`)
  assert.deepEqual(blocked.decisionTrace.steps.map(({ guard, from, to }) => [guard, from, to]), [['EARNINGS_SOON', 'BUY', 'HOLD']])
  assert.equal(blocked.decisionTrace.aiProposedAction, 'BUY')
  assert.ok(blocked.summary.includes('2027-01-23') && blocked.risksAndOpportunities.caution.includes('ระวังเดิม'))
}
for (const earnings of [at(8), at(-1), at(Number.NaN), null, undefined]) {
  const buy = analysis('BUY')
  assert.equal(applyEarningsBuyGuard(buy, earnings), buy, 'outside the window, or not known: unchanged')
}
for (const action of ['HOLD', 'SELL_PARTIAL', 'SELL_ALL']) { const other = analysis(action); assert.equal(applyEarningsBuyGuard(other, at(2)), other, `${action} is never changed`) }
const failed = analysis('BUY', { error: 'FAILED' })
assert.equal(applyEarningsBuyGuard(failed, at(2)), failed)

// the later text guard keeps the explanation
const { applyPortfolioAiClaimGuard } = load('lib/portfolio-ai-claim-guard.ts')
const shown = applyPortfolioAiClaimGuard({ ...applyEarningsBuyGuard(analysis('BUY'), at(3)), earnings: at(3), earningsStatus: 'found' })
assert.ok(shown.summary.includes('ประกาศงบในอีก 3 วัน') && shown.recommendation.action === 'HOLD')

// --- 4. both analysis paths ---
const holding = symbol => ({ symbol, shares: 10, cost_basis: 100, current_price: 100, market_value: 1000, pnl_pct: 0, pe: null, week52High: 150, week52Low: 50 })
const technical = analysis('BUY').technical
const batchBase = { analyzePortfolioBatch: async inputs => ({ results: Object.fromEntries(inputs.map(input => [input.holding.symbol, analysis('BUY', { symbol: input.holding.symbol })])), error: null }) }
const batch = load('lib/portfolio-batch-v114.ts', { './portfolio-batch': batchBase })
const outcome = await batch.analyzePortfolioBatch([
  { holding: holding('NEAR'), technical, earnings: at(3), earningsStatus: 'found', news: [] },
  { holding: holding('OPEN'), technical, earnings: null, earningsStatus: 'unknown', news: [] },
], 60, 100000)
assert.equal(outcome.results.NEAR.recommendation.action, 'HOLD')
assert.equal(outcome.results.NEAR.sizing, undefined)
assert.equal(outcome.results.NEAR.buyRuleCheck.eligible, false)
assert.equal(outcome.results.OPEN.recommendation.action, 'BUY', 'the blocked stock takes none of the cash, and an unknown date does not block')
const single = load('lib/groq-v114.ts', { './groq': { analyzeHoldingDetailed: async () => analysis('BUY') } })
assert.equal((await single.analyzeHoldingDetailed(holding('AAA'), technical, 1000, 100000, [], at(7))).recommendation.action, 'HOLD')
assert.equal((await single.analyzeHoldingDetailed(holding('AAA'), technical, 1000, 100000, [], at(8))).recommendation.action, 'BUY')

// --- 5. the card ---
const { buildActionRow } = load('lib/action-plan.ts')
const row = buildActionRow('NEAR', { ...outcome.results.NEAR, earnings: at(3), earningsStatus: 'found' }, null, false)
assert.deepEqual([row.group, row.earningsDate, row.earningsUnknown, row.holdDespiteBuyRule], ['HOLD', '2027-01-23', false, null])
assert.equal(buildActionRow('OPEN', { ...outcome.results.OPEN, earnings: null, earningsStatus: 'unknown' }, null, false).earningsUnknown, true)
assert.equal(buildActionRow('OLD', analysis('BUY'), null, false).earningsUnknown, false, 'older results have no status and show no warning')
const { summarizeGuardOverrides } = load('lib/guard-overrides.ts')
assert.deepEqual(summarizeGuardOverrides([outcome.results.NEAR]).byGuard, { EARNINGS_SOON: 1 }, 'the override is counted')

const workspace = read('components/portfolio/DailyActionsWorkspace.tsx')
const dashboard = read('components/portfolio/PortfolioDashboard.tsx')
for (const screen of [workspace, dashboard]) assert.ok(screen.includes("EARNINGS_SOON: 'ใกล้ประกาศงบภายใน 7 วัน'"))
assert.ok(workspace.includes("EARNINGS_SOON: 'ถือต่อ · ใกล้ประกาศงบ'") && workspace.includes('{buyCard && row.earningsUnknown && (') && workspace.includes('ยังไม่รู้วันประกาศงบ ตรวจก่อนซื้อ'))
assert.ok(dashboard.includes("{analysis.earningsStatus === 'unknown' && ("))
assert.ok(workspace.includes('daysUntilDate(row.earningsDate, new Date(nowMs))') && workspace.includes('earningsInDays <= EARNINGS_BLOCK_DAYS && <> · อยู่ในช่วงงดซื้อก่อนงบ'), 'an older BUY card counts the days again and warns inside the window')

// --- 6. what the AI is told, and what the routes pass on ---
const batchSource = read('lib/portfolio-batch.ts')
assert.ok(batchSource.includes("earningsStatus === 'unknown' ? 'UNKNOWN' : null") && batchSource.includes('earn="UNKNOWN" คือโหลดวันประกาศงบไม่สำเร็จ'))
assert.ok(/earningsStatus === 'unknown'\n\s+\? 'โหลดวันประกาศงบไม่สำเร็จ/.test(read('lib/groq.ts')))
const daily = read('app/api/cron/daily-analyze/route.ts')
const premarket = read('app/api/cron/premarket-analyze/route.ts')
const manual = read('app/api/analyze/route.ts')
for (const source of [daily, premarket]) {
  assert.ok(source.includes('+ FINNHUB_RUN_BUDGET_MS') && source.includes('deadline: finnhubDeadline })'), 'one time limit for the whole run')
  assert.match(source, /earningsStatus: earnings(\[symbol\])?\?\.status \?\? 'unknown'/)
}
assert.ok(daily.includes('askMissingAgain: true'))
for (const source of [daily, premarket, manual]) assert.ok(source.includes('getHoldingEarnings(supabase, {') && !/getUpcomingEarnings(ForSymbols)?\(/.test(source), 'no route turns a failed lookup into "no earnings"')
assert.ok(manual.includes('earnings.status,\n    )') && manual.includes(': input.earnings.status'), 'the manual analysis passes the status on and does not share its cache between the two cases')

console.log('✓ Earnings guard tests passed')

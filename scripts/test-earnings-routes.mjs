// v1.45.2: the earnings rule through the three real routes (after-close run, pre-market run, manual analysis).
// v1.45.3: the 30% position limit through the same routes when some prices cannot be loaded.
// v1.46.2: the headlines that reach the AI in the after-close run and the manual analysis.
// v1.47.0: the warning labels are saved by the same routes and change neither the prompt nor the advice.
// The route code, Finnhub client, AI response parsing, guards and position sizing are real. Finnhub and AI replies, the
// database, indicators and Yahoo prices are made up. Any other request fails the test; no server and no endpoint is used.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const aliases = JSON.parse(fs.readFileSync('tsconfig.json', 'utf8')).compilerOptions.paths
function load(file, overrides, cache = new Map()) {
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

const realNow = Date.now.bind(Date)
let clockAhead = 0
const day = offset => new Date(realNow() + offset * 86400000).toISOString().slice(0, 10)
const technical = {
  ema50: 95, ema100: 90, ema200: 85, rsi14: 40, weeklyRsi14: 45, macd: { macd: 1, signal: 0.5, histogram: 0.5 }, bollinger: { upper: 120, middle: 100, lower: 80 },
  trend: 'UPTREND', lastClose: 100, support: 98, resistance: 130, volumeRatio: 1, atr14: 3, scannerSupport: 98, scannerResistance: 130, scannerVolumeRatio: 2,
}
const baseline = symbol => ({ symbol, technical, recommendation: { action: 'HOLD', buyConditions: '', sellConditions: '' }, summary: 'baseline', analysedAt: new Date(realNow() - 86400000).toISOString(), earnings: null })

// one scenario = its own made-up world: portfolios, earnings dates, stored analyses
function world({ portfolios, earnings = {}, stored = [], onAi = () => {}, onMetric = () => {}, yahoo = 100, cash = 100000, shares = {}, unpriced = [], trades = {}, news = {}, metric = {}, indicators = technical, sector = null }) {
  clockAhead = 0
  const w = { saved: {}, runs: [], prompts: [], asked: [], unpriced }
  const tables = {
    holdings: Object.entries(portfolios).flatMap(([portfolio_id, symbols]) => symbols.map(symbol => ({ user_id: 'u1', portfolio_id, symbol, shares: shares[symbol] ?? 10 }))),
    user_settings: Object.keys(portfolios).map(portfolio_id => ({ user_id: 'u1', portfolio_id, dime_balance: cash, monthly_topup_budget: 0 })),
    daily_analyses: stored.map(row => ({ user_id: 'u1', portfolio_id: 'p1', error: null, ...row })),
  }
  const from = table => {
    let rows = [...(tables[table] ?? [])]
    let columns = ''
    const keep = test => { rows = rows.filter(test); return query }
    const query = {
      select: value => { columns = value; return query },
      eq: (key, value) => keep(row => row[key] === value),
      match: values => keep(row => Object.entries(values).every(([key, value]) => row[key] === value)),
      in: (key, values) => keep(row => values.includes(row[key])),
      is: (key, value) => keep(row => row[key] === value),
      gt: (key, value) => keep(row => row[key] > value),
      gte: (key, value) => keep(row => row[key] >= value),
      order: (key, { ascending }) => { rows.sort((a, b) => (a[key] < b[key] ? -1 : 1) * (ascending ? 1 : -1)); return query },
      limit: count => { rows = rows.slice(0, count); return query },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      insert: async list => { assert.equal(table, 'analysis_cron_runs'); w.runs.push(...list); return { error: null } },
      upsert: async row => { assert.equal(table, 'daily_analyses'); w.saved[row.symbol] = row.result; return { error: null } },
      then: (resolve, reject) => Promise.resolve({ data: columns.includes('earnings:result->earnings') ? rows.map(row => ({ symbol: row.symbol, analysis_date: row.analysis_date, earnings: row.result.earnings })) : rows, error: null }).then(resolve, reject),
    }
    return query
  }
  const db = {
    from,
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    rpc: async (name, args) => {
      if (name === 'save_latest_manual_analysis') { w.saved[args.p_symbol] = args.p_result; return { error: null } }
      assert.equal(name, 'get_decrypted_holdings')
      return { data: portfolios[args.p_portfolio_id].map(symbol => ({ id: symbol, symbol, shares: shares[symbol] ?? 10, cost_basis: 100 })), error: null }
    },
  }
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    const json = body => ({ ok: true, status: 200, headers: new Headers(), json: async () => body, text: async () => '' })
    if (url.hostname === 'api.groq.com') {
      const prompt = JSON.parse(init.body).messages[0].content
      if (prompt.startsWith('แปลหัวข้อข่าว')) return json({ choices: [{ message: { content: JSON.stringify([...prompt.matchAll(/^\d+\. \[\w+\] (.*)$/gm)].map(([, headline]) => ({ headlineTh: `ไทย ${headline}`, impact: 'NEUTRAL' }))) } }] })
      w.prompts.push(prompt)
      const batch = prompt.match(/\nINPUT=(\[.*\])$/s)
      const content = batch
        ? JSON.parse(batch[1]).map(item => JSON.stringify({ s: item.s, a: 'BUY', tb: false, et: [], ev: [], sm: 'สรุป', bc: 'ย่อ', sc: '', hr: '', ni: [], c: '', o: '', r: [], n: [] })).join('\n')
        : JSON.stringify({ action: 'BUY', thesisBroken: false, sellAllEvidenceTypes: [], sellAllEvidence: [], technicalSummary: 'เทคนิค', summary: 'สรุป', buyConditions: 'ย่อ', sellConditions: '' })
      onAi()
      return json({ choices: [{ message: { content } }] })
    }
    assert.equal(url.hostname, 'finnhub.io', `unexpected request to ${url.hostname}`)
    const symbol = url.searchParams.get('symbol')
    const kind = url.pathname.replace('/api/v1/', '')
    w.asked.push(`${kind} ${symbol}`)
    if (kind === 'quote' && w.unpriced.includes(symbol)) return json({ c: 0 })
    if (kind === 'quote') return json({ c: 100, d: 0, dp: 0, h: 100, l: 100, o: 100, pc: 100, t: 1 })
    if (kind === 'stock/metric') { onMetric(); return json({ metric }) }
    if (kind === 'company-news') return json(news[symbol] ?? [])
    assert.equal(kind, 'calendar/earnings')
    if (earnings[symbol] === undefined) return { ok: false, status: 429, json: async () => ({}) }
    return json({ earningsCalendar: earnings[symbol] === null ? [] : [{ date: day(earnings[symbol]), symbol, hour: 'amc' }] })
  }
  const market = load('lib/market-status.ts', {})
  w.overrides = {
    '@/lib/supabase/server': { createClient: async () => db, createServiceClient: async () => db },
    '@/lib/supabase/runtime-safety.mjs': { isProductionCronRequestAllowed: async () => true },
    '@/lib/portfolio-context': { isPortfolioFoundationMissing: () => false, resolveActivePortfolio: async () => ({ mode: 'portfolio', portfolioId: 'p1' }), noPortfolioResponse: () => { throw new Error('no portfolio') } },
    '@/lib/indicators': { getTechnicalIndicators: async () => indicators },
    '@/lib/premarket': { getPreMarketSnapshots: async symbols => Object.fromEntries(symbols.map(symbol => [symbol, { preMarketPrice: w.unpriced.includes(symbol) ? null : yahoo, changePct: -4, regularMarketPrice: w.unpriced.includes(symbol) ? null : yahoo }])) },
    '@/lib/synced-trade-context': { loadLatestSyncedTrades: async () => new Map(Object.entries(trades)) },
    '@/lib/market-status': { ...market, isPostCloseRunWindow: () => true, isPremarketCronWindow: () => true },
    './stock-meta': { getStockMeta: async () => ({ sector, business: null }) },
  }
  return w
}
const request = body => ({ nextUrl: { host: 'local' }, headers: new Headers({ authorization: `Bearer ${process.env.CRON_SECRET}` }), json: async () => body })
const run = async (w, file) => { const response = await load(file, w.overrides).GET(request()); assert.equal(response.status, 200); return response.json() }
const DAILY = 'app/api/cron/daily-analyze/route.ts'
const PREMARKET = 'app/api/cron/premarket-analyze/route.ts'
const outcome = w => Object.fromEntries(Object.entries(w.saved).map(([symbol, result]) => {
  assert.equal(result.usedPrice, 100, `${symbol} is saved with its price`)
  return [symbol, [result.recommendation.action, result.earningsStatus, result.earnings?.daysUntil ?? null]]
}))
const count = (w, kind) => w.asked.filter(item => item.startsWith(kind)).length

const original = { fetch: globalThis.fetch, now: Date.now, warn: console.warn, error: console.error, info: console.info, env: ['CRON_SECRET', 'FINNHUB_API_KEY'].map(name => [name, process.env[name]]) }
Date.now = () => realNow() + clockAhead
for (const [name] of original.env) process.env[name] = 'local'
console.warn = console.error = console.info = () => {}
try {
  // --- 1. the AI proposes BUY for every stock; only the known date inside 7 days is held back ---
  const mixed = {
    portfolios: { p1: ['NEAR', 'FAR', 'LOST', 'MOVED', 'NEW', 'ETF'] },
    earnings: { NEAR: 3, FAR: 20, ETF: null },
    stored: [
      { symbol: 'LOST', analysis_date: day(-3), result: { ...baseline('LOST'), earnings: { date: day(30) } } },
      { symbol: 'LOST', analysis_date: day(-2), result: { ...baseline('LOST'), earnings: { date: day(5) } } },
      { symbol: 'MOVED', analysis_date: day(-3), result: { ...baseline('MOVED'), earnings: { date: day(4) } } },
      { symbol: 'MOVED', analysis_date: day(-2), result: baseline('MOVED') },
      ...['NEAR', 'FAR', 'NEW', 'ETF'].map(symbol => ({ symbol, analysis_date: day(-2), result: baseline(symbol) })),
    ],
  }
  const expected = {
    NEAR: ['HOLD', 'found', 3], FAR: ['BUY', 'found', 20], LOST: ['HOLD', 'found', 5],
    MOVED: ['BUY', 'unknown', null], NEW: ['BUY', 'unknown', null], ETF: ['BUY', 'none', null],
  }
  for (const file of [DAILY, PREMARKET]) {
    const w = world(mixed)
    await run(w, file)
    assert.deepEqual(outcome(w), expected, `${file}: earnings reach the guard and the saved result`)
    assert.equal(w.saved.NEAR.decisionTrace.steps.at(-1).guard, 'EARNINGS_SOON')
    const input = Object.fromEntries(JSON.parse(w.prompts[0].match(/\nINPUT=(\[.*\])$/s)[1]).map(item => [item.s, item.earn]))
    assert.deepEqual([input.NEAR.d, input.LOST.d, input.NEW, input.ETF], [3, 5, 'UNKNOWN', null], `${file}: the AI is told found, unknown and none apart`)
    assert.deepEqual([w.runs[0].status, w.runs[0].processed, w.runs[0].failed], ['ok', 6, 0])
  }

  // --- 2. the manual analysis, first from the AI and then from its cache ---
  for (const symbol of ['NEAR', 'NEW', 'ETF']) {
    const w = world(mixed)
    const { POST } = load('app/api/analyze/route.ts', w.overrides)
    for (const turn of ['AI', 'cache']) {
      w.saved = {}
      const shown = await (await POST(request({ symbol }))).json()
      assert.deepEqual([shown.recommendation.action, shown.earningsStatus], expected[symbol].slice(0, 2), `${symbol} from ${turn}`)
      assert.deepEqual(outcome(w), { [symbol]: expected[symbol] })
    }
    assert.equal(w.prompts.length, 1, 'the second answer comes from the cache')
    assert.equal(w.prompts[0].includes('โหลดวันประกาศงบไม่สำเร็จ ไม่ทราบว่า'), symbol === 'NEW')
  }

  // --- 3. the time limit is shared by all portfolios of a run ---
  const two = { portfolios: { p1: ['AAA'], p2: ['BBB', 'CCC'] }, earnings: { AAA: 20, BBB: 20, CCC: 20 }, stored: [...['AAA', 'BBB', 'CCC'].map(symbol => ({ symbol, portfolio_id: symbol === 'AAA' ? 'p1' : 'p2', analysis_date: day(-2), result: baseline(symbol) }))], onAi: () => { clockAhead += 31_000 } }
  const slow = world(two)
  await run(slow, DAILY)
  assert.deepEqual(outcome(slow), { AAA: ['BUY', 'found', 20] }, 'a stock whose price was never requested gets no saved advice')
  assert.equal(slow.prompts.length, 1, 'and is not sent to the AI')
  assert.deepEqual(slow.runs.map(row => [row.portfolio_id, row.status, row.processed, row.failed]), [['p1', 'ok', 1, 0], ['p2', 'failed', 0, 2]], 'the run is recorded as failed, not ok')
  assert.match(slow.runs[1].error_summary, /BBB, CCC/)

  const noYahoo = world({ ...two, yahoo: null })
  await run(noYahoo, PREMARKET)
  assert.deepEqual(Object.keys(noYahoo.saved), ['AAA'], 'without any price the earlier advice stays')
  const newsTrigger = load('lib/premarket-trigger.ts', {})
  assert.ok(newsTrigger.evaluatePremarketTriggers({ price: null, changePct: -4, support: 98, resistance: 130, earningsDaysUntil: null, newRelevantNewsCount: 0 }).length, 'the made-up gap triggers an analysis even without a price')
  assert.deepEqual(noYahoo.runs.map(row => [row.portfolio_id, row.status, row.failed]), [['p1', 'ok', 0], ['p2', 'failed', 2]])
  const withYahoo = world(two)
  await run(withYahoo, PREMARKET)
  assert.deepEqual(Object.keys(withYahoo.saved).sort(), ['AAA', 'BBB', 'CCC'], 'a Yahoo price is enough for the pre-market run')

  // --- 4. the limit passes right after the prices: advice goes on, but no news or earnings request starts ---
  for (const [file, symbol] of [[DAILY, 'AAA'], [PREMARKET, 'BBB']]) {
    const w = world({ portfolios: { p1: [symbol] }, earnings: { [symbol]: 3 }, stored: [{ symbol, analysis_date: day(-2), result: baseline(symbol) }], onMetric: () => { clockAhead = 31_000 } })
    await run(w, file)
    assert.deepEqual([count(w, 'quote'), count(w, 'company-news'), count(w, 'calendar/earnings')], [1, 0, 0], `${file}: nothing new is asked after the limit`)
    assert.deepEqual(outcome(w), { [symbol]: ['BUY', 'unknown', null] })
  }

  // --- 5. a missing price never opens the 30% limit, and does not stop the stocks that are surely below it ---
  // values: BIG 4000, MID 1000, TINY 1000, GONE 1000 (its price is missing), cash 500
  const names = ['BIG', 'MID', 'TINY', 'GONE']
  const cap = { portfolios: { p1: names }, earnings: Object.fromEntries(names.map(symbol => [symbol, 20])), stored: names.map(symbol => ({ symbol, analysis_date: day(-2), result: baseline(symbol) })), cash: 500, shares: { BIG: 40 } }
  const verdict = result => [result.recommendation.action, result.decisionTrace.steps.at(-1)?.guard ?? null]
  const verdicts = w => Object.fromEntries(Object.entries(w.saved).map(([symbol, result]) => [symbol, verdict(result)]))
  const unknown = ['HOLD', 'BUY_CAPACITY_UNKNOWN']
  const buy = ['BUY', null]
  for (const file of [DAILY, PREMARKET]) {
    const all = world(cap)
    await run(all, file)
    assert.deepEqual(verdicts(all), { BIG: ['HOLD', 'BUY_CAPACITY'], MID: buy, TINY: buy, GONE: buy }, `${file}: every price known`)
    const some = world({ ...cap, unpriced: ['GONE'] })
    await run(some, file)
    assert.deepEqual(verdicts(some), { BIG: unknown, MID: buy, TINY: buy, GONE: unknown }, `${file}: one price missing`)
    assert.match(some.prompts[0], /stockValue=N\/A/, 'the AI is still told that the total is not known')
    const most = world({ ...cap, unpriced: ['BIG', 'TINY', 'GONE'] })
    await run(most, file)
    assert.deepEqual(verdicts(most), { BIG: unknown, MID: unknown, TINY: unknown, GONE: unknown }, `${file}: too few prices to be sure about any stock`)
  }
  const manual = async (settings, symbol) => {
    const made = world(settings)
    return verdict(await (await load('app/api/analyze/route.ts', made.overrides).POST(request({ symbol }))).json())
  }
  // the verdict for MID on every route
  const midEverywhere = async (settings, expectedVerdict, label) => {
    for (const file of [DAILY, PREMARKET]) {
      const made = world(settings)
      await run(made, file)
      assert.deepEqual(verdicts(made).MID, expectedVerdict, `${file}: ${label}`)
    }
    assert.deepEqual(await manual(settings, 'MID'), expectedVerdict, `manual: ${label}`)
  }
  // cash counts once: 30% of (2000 + 1000) is below MID's 1000, 30% of (2000 + 2000) would not be
  const cashDecides = { ...cap, portfolios: { p1: ['BIG', 'MID', 'GONE'] }, shares: {}, cash: 1000 }
  await midEverywhere({ ...cashDecides, unpriced: ['GONE'] }, unknown, 'cash is counted once, one price missing')
  await midEverywhere({ ...cashDecides, portfolios: { p1: ['BIG', 'MID'] } }, ['HOLD', 'BUY_CAPACITY'], 'cash is counted once, every price known')
  // MID's own value counts too: 30% of 3600 leaves room above 1000, 30% of 2600 does not
  await midEverywhere({ ...cap, portfolios: { p1: ['BIG', 'MID', 'GONE'] }, shares: { BIG: 21 }, unpriced: ['GONE'] }, buy, 'the own value is part of the portfolio')
  // a recent buy: the repeat-buy guard still refuses an incomplete portfolio value
  const trades = { MID: { transaction_type: 'BUY', shares: 1, price: 90, trade_date: day(0), created_at: new Date(realNow() - 5 * 3600000).toISOString() } }
  await midEverywhere({ ...cap, trades }, buy, 'the price moved enough since the last buy')
  await midEverywhere({ ...cap, trades, unpriced: ['GONE'] }, ['HOLD', 'SCALE_IN_GUARD'], 'a repeat buy needs the complete value')
  // the whole portfolio counts, not only the stocks analysed in this run; lower-case names count too
  const bangkokToday = new Date(realNow() + 7 * 3600000).toISOString().slice(0, 10)
  const done = world({ ...cap, unpriced: ['GONE'], stored: [{ symbol: 'BIG', analysis_date: bangkokToday, result: baseline('BIG') }] })
  await run(done, DAILY)
  assert.deepEqual(verdicts(done), { MID: buy, TINY: buy, GONE: unknown }, 'BIG was analysed earlier today and still counts')
  const noBaseline = world({ ...cap, portfolios: { p1: ['big', 'MID', 'TINY', 'GONE'] }, shares: { big: 40 }, unpriced: ['GONE'], stored: cap.stored.filter(row => row.symbol !== 'BIG') })
  await run(noBaseline, PREMARKET)
  assert.deepEqual(verdicts(noBaseline), { MID: buy, TINY: buy, GONE: unknown }, 'big has no earlier analysis and still counts')

  const w = world({ ...cap, unpriced: ['GONE'] })
  const { POST } = load('app/api/analyze/route.ts', w.overrides)
  const ask = async symbol => verdict(await (await POST(request({ symbol }))).json())
  assert.deepEqual([await ask('BIG'), await ask('MID'), await ask('GONE')], [unknown, buy, unknown], 'the manual analysis follows the same rule')
  assert.deepEqual([await ask('MID'), w.prompts.length], [buy, 3], 'the same prices are answered from the cache')
  w.unpriced = ['BIG', 'TINY', 'GONE']
  assert.deepEqual([await ask('MID'), w.prompts.length], [unknown, 4], 'fewer known prices do not reuse the earlier BUY')

  // --- 6. both routes send the two newest different headlines about the company, wherever they are in the list ---
  const row = (headline, datetime) => ({ headline, datetime, source: 'S', url: '' })
  const headlines = [...Array.from({ length: 10 }, (_, index) => row(`Five stocks to watch, part ${index}`, 900 + index)), row('Vertiv old', 100), row('Vertiv wins order', 200), row('Vertiv Wins Order!', 300), row('Vertiv names a CFO', 150)]
  const withNews = { portfolios: { p1: ['VRT'] }, earnings: { VRT: 20 }, news: { VRT: headlines } }
  const daily = world(withNews)
  await run(daily, DAILY)
  assert.deepEqual(JSON.parse(daily.prompts[0].match(/\nINPUT=(\[.*\])$/s)[1])[0].news, ['Vertiv Wins Order!', 'Vertiv names a CFO'], 'after-close run')
  assert.deepEqual(daily.saved.VRT.usedNews.map(item => item.headline), ['Vertiv Wins Order!', 'Vertiv names a CFO'], 'the saved result names the same headlines')
  assert.equal(count(daily, 'company-news'), 1, 'one news request per stock, as before')
  const byHand = world(withNews)
  await load('app/api/analyze/route.ts', byHand.overrides).POST(request({ symbol: 'VRT' }))
  assert.match(byHand.prompts[0], /\n1\. ไทย Vertiv Wins Order! \[NEUTRAL\]\n2\. ไทย Vertiv names a CFO \[NEUTRAL\]\n\n/, 'manual analysis')
  assert.equal(count(byHand, 'company-news'), 1)

  // --- 7. warning labels: saved with the result, while the prompt, the advice and the requests stay the same ---
  const weak = { metric: { grossMarginTTM: -72, cashFlowPerShareQuarterly: -1.21, revenueGrowthTTMYoy: 319.91 }, indicators: { ...technical, return20dPct: -30 } }
  const base = { portfolios: { p1: ['AAA'] }, earnings: { AAA: 20 }, sector: 'Industrials' }
  const storedWith = indicators => [{ symbol: 'AAA', analysis_date: day(-2), result: { ...baseline('AAA'), technical: indicators } }]
  const handle = async (w, file) => file === 'manual'
    ? (await load('app/api/analyze/route.ts', w.overrides).POST(request({ symbol: 'AAA' }))).json()
    : run(w, file)
  // times differ between two runs of the test, and the indicators themselves are saved as before
  const comparable = ({ fundamentalFlags, analysedAt, baselineAnalysedAt, technical: _technical, ...rest }) => rest
  const timeless = prompt => prompt.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, 'TIME')
  for (const file of [DAILY, PREMARKET, 'manual']) {
    const without = world({ ...base, stored: storedWith(technical) })
    await handle(without, file)
    const withLabels = world({ ...base, ...weak, stored: storedWith(weak.indicators) })
    await handle(withLabels, file)
    assert.deepEqual(withLabels.saved.AAA.fundamentalFlags.warnings, ['GROSS_MARGIN', 'FREE_CASH_FLOW', 'DROP_20D'], file)
    assert.deepEqual(without.saved.AAA.fundamentalFlags.missing, ['GROSS_MARGIN', 'FREE_CASH_FLOW', 'DROP_20D'], `${file}: nothing known`)
    assert.equal(withLabels.prompts.length, 1)
    assert.deepEqual(withLabels.prompts.map(timeless), without.prompts.map(timeless), `${file}: the AI gets the same text`)
    assert.deepEqual(comparable(withLabels.saved.AAA), comparable(without.saved.AAA), `${file}: the same advice`)
    assert.deepEqual(withLabels.asked, without.asked, `${file}: the same requests`)
  }
} finally {
  globalThis.fetch = original.fetch
  Date.now = original.now
  Object.assign(console, { warn: original.warn, error: original.error, info: original.info })
  for (const [name, value] of original.env) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

console.log('✓ Earnings route tests passed')

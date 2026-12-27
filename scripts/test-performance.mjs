import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

async function importTsModule(filePath, transform = source => source) {
  const source = transform(fs.readFileSync(filePath, 'utf8'))
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
      strict: true,
    },
    fileName: filePath,
    reportDiagnostics: true,
  })
  const errors = (compiled.diagnostics ?? []).filter(d => d.category === ts.DiagnosticCategory.Error)
  assert.equal(errors.length, 0, `${filePath} transpile diagnostics: ${errors.map(e => e.messageText).join('; ')}`)
  const encoded = Buffer.from(compiled.outputText).toString('base64')
  return import(`data:text/javascript;base64,${encoded}`)
}

const perf = await importTsModule('lib/performance.ts')
globalThis.__testPerformance = perf
globalThis.__testProviderSymbol = await importTsModule('lib/provider-symbol.ts')
globalThis.__testYahoo = { chart: undefined }
const historyModule = await importTsModule('lib/performance-history.ts', source => source
  .replace(/import YahooFinance from 'yahoo-finance2'\r?\n/, '')
  .replace(/import \{[\s\S]*?\} from '@\/lib\/performance'\r?\n/, 'const { buildCashEvents, buildPerformanceCurve, findPeakPnl, findPeakPortfolioValue } = globalThis.__testPerformance\n')
  .replace(/import \{ toHistorySymbol \} from '@\/lib\/provider-symbol'\r?\n/, 'const { toHistorySymbol } = globalThis.__testProviderSymbol\n')
  .replace('const yahooFinance = new YahooFinance()', 'const yahooFinance = globalThis.__testYahoo'))

const baseTransactions = [
  { id: '1', transaction_type: 'OPENING_POSITION', symbol: 'NVDA', shares: 10, price: 100, fee: null, amount: null, trade_date: '2026-01-02' },
  { id: '2', transaction_type: 'SELL', symbol: 'NVDA', shares: 4, price: 120, fee: 0, amount: null, trade_date: '2026-02-02' },
  { id: '3', transaction_type: 'DIVIDEND', symbol: 'NVDA', shares: null, price: null, fee: null, amount: 5, trade_date: '2026-02-10' },
]

const result = perf.calculatePerformance(baseTransactions, [
  { symbol: 'NVDA', shares: 6, cost_basis: 100, current_price: 130 },
])
assert.equal(result.summary.realized_pnl, 80)
assert.equal(result.summary.unrealized_pnl, 180)
assert.equal(result.summary.dividends, 5)
assert.equal(result.summary.total_pnl, 265)
assert.equal(result.summary.win_rate_pct, 100)
assert.equal(result.summary.ledger_complete, true)
assert.equal(result.by_symbol[0].is_match, true)

const fifo = perf.calculatePerformance([
  { id: 'a', transaction_type: 'OPENING_POSITION', symbol: 'AMD', shares: 2, price: 100, fee: null, amount: null, trade_date: '2026-01-01' },
  { id: 'b', transaction_type: 'BUY', symbol: 'AMD', shares: 2, price: 200, fee: 0, amount: null, trade_date: '2026-01-02' },
  { id: 'c', transaction_type: 'SELL', symbol: 'AMD', shares: 3, price: 150, fee: 0, amount: null, trade_date: '2026-01-03' },
], [{ symbol: 'AMD', shares: 1, cost_basis: 200, current_price: 210 }])
assert.equal(fifo.summary.realized_pnl, 50, 'Realized P/L must use FIFO lots')
assert.equal(fifo.closed_trades[0].cost, 400)

const oversell = perf.calculatePerformance([
  { id: 'o1', transaction_type: 'OPENING_POSITION', symbol: 'MSFT', shares: 2, price: 100, fee: null, amount: null, trade_date: '2026-01-01' },
  { id: 'o2', transaction_type: 'SELL', symbol: 'MSFT', shares: 3, price: 150, fee: 0, amount: null, trade_date: '2026-01-02' },
  { id: 'o3', transaction_type: 'SELL', symbol: 'MSFT', shares: 1, price: 160, fee: 0, amount: null, trade_date: '2026-01-03' },
], [{ symbol: 'MSFT', shares: 1, cost_basis: 100, current_price: 170 }])
assert.equal(oversell.summary.realized_pnl, 60, 'Rejected over-sell must not consume FIFO lots needed by later valid sells')
assert.equal(oversell.summary.net_sells, 160, 'Rejected over-sell must not inflate aggregate sell proceeds')
assert.equal(oversell.closed_trades.length, 1)
assert.equal(oversell.closed_trades[0].shares, 1)
assert.equal(oversell.by_symbol[0].ledger_shares, 1)
assert.equal(oversell.by_symbol[0].is_match, true)
assert.equal(oversell.summary.ledger_complete, false, 'Rejected over-sell must still mark the ledger incomplete')
assert.match(oversell.summary.warnings.join('\n'), /ขายมากกว่าจำนวนหุ้นใน Ledger/)

const mismatch = perf.calculatePerformance(baseTransactions, [
  { symbol: 'NVDA', shares: 7, cost_basis: 100, current_price: 130 },
])
assert.equal(mismatch.summary.ledger_complete, false)
assert.match(mismatch.summary.warnings.join('\n'), /Ledger 6 หุ้น แต่ Holdings 7 หุ้น/)

// v1.41.63: NUMERIC(18,8) permits 0.00000001 share: FIFO must keep it, not round it to zero.
const nanoBuy = { id: 'nano-buy', transaction_type: 'BUY', symbol: 'NANO', shares: 0.00000001, price: 100000000, fee: 0, amount: null, trade_date: '2026-01-01' }
const nanoSell = { ...nanoBuy, id: 'nano-sell', transaction_type: 'SELL', price: 200000000, trade_date: '2026-01-02' }
const nanoClosed = perf.calculatePerformance([nanoBuy, nanoSell], [])
assert.equal(nanoClosed.summary.ledger_complete, true, 'Selling 0.00000001 share must consume its lot')
assert.equal(nanoClosed.closed_trades[0].cost, 1, 'A 1e-8 share SELL must retain its FIFO cost')
assert.equal(nanoClosed.closed_trades[0].shares, 0.00000001)
const eightBuy = { id: 'eight-buy', transaction_type: 'BUY', symbol: 'EIGHT', shares: 1.12345678, price: 10, fee: 0, amount: null, trade_date: '2026-01-01' }
const eightOpen = perf.calculatePerformance([eightBuy], [{ symbol: 'EIGHT', shares: 1.12345678 }])
assert.equal(eightOpen.summary.ledger_complete, true, '8-decimal ledger and holding must match exactly')

// NUMERIC(15,6) permits one micro-share: it must never be treated as zero.
const microBuy = { id: 'micro-buy', transaction_type: 'BUY', symbol: 'SYNTH', shares: 0.000001, price: 1000000, fee: 0, amount: null, trade_date: '2026-01-01' }
const microSell = { ...microBuy, id: 'micro-sell', transaction_type: 'SELL', price: 2000000, trade_date: '2026-01-02' }
const microClosed = perf.calculatePerformance([microBuy, microSell], [])
assert.equal(microClosed.summary.ledger_complete, true, 'Selling one micro-share must consume its lot')
assert.equal(microClosed.closed_trades[0].cost, 1, 'A micro-share SELL must retain its FIFO cost')
assert.equal(microClosed.summary.realized_pnl, 1)

const microRemainder = perf.calculatePerformance([
  { ...microBuy, shares: 1.000001 },
  { ...microSell, shares: 1 },
], [{ symbol: 'SYNTH', shares: 0.000001, cost_basis: 1000000, current_price: 2000000 }])
assert.equal(microRemainder.by_symbol[0].ledger_shares, 0.000001, 'A valid micro-share remainder must not be discarded')
assert.equal(microRemainder.summary.ledger_complete, true)
assert.equal(microRemainder.summary.open_cost, 1, 'A positive micro-share holding must retain its cost basis')
assert.equal(microRemainder.summary.unrealized_pnl, 1)

const microOversell = perf.calculatePerformance([
  { ...microBuy, shares: 1 },
  { ...microSell, shares: 1.000001 },
], [{ symbol: 'SYNTH', shares: 1, cost_basis: 1000000, current_price: 1000000 }])
assert.equal(microOversell.summary.closed_trades, 0, 'An over-sell of one micro-share must be rejected')
assert.equal(microOversell.summary.net_sells, 0)
assert.equal(microOversell.by_symbol[0].ledger_shares, 1, 'Rejected SELL must preserve all lots')
assert.equal(microOversell.summary.ledger_complete, false)

const genuineFractionalMismatch = perf.calculatePerformance([
  { ...microBuy, transaction_type: 'OPENING_POSITION', shares: 2.123456, price: 10 },
  { ...microBuy, id: 'add', shares: 1, price: 11 },
  { ...microSell, id: 'reduce', shares: 0.5, price: 12 },
  { ...microSell, id: 'reduce-again', shares: 0.5, price: 12, trade_date: '2026-01-03' },
], [{ symbol: 'SYNTH', shares: 2.127656, cost_basis: 10, current_price: 12 }])
assert.equal(genuineFractionalMismatch.by_symbol[0].difference, -0.0042)
assert.equal(genuineFractionalMismatch.summary.ledger_complete, false, 'A real fractional discrepancy must remain visible')
assert.match(genuineFractionalMismatch.summary.warnings.join('\n'), /Ledger.*Holdings/)

const microCurve = perf.buildPerformanceCurve([microBuy], {
  SYNTH: [{ date: '2026-01-01', close: 2000000 }],
}, ['2026-01-01'])
assert.equal(microCurve[0].pnl, 1, 'Historical P/L must include positive micro-share positions')
assert.deepEqual(perf.buildPerformanceCurve([microBuy], {}, ['2026-01-01']), [], 'A micro-share position without a price must not produce a complete-looking curve')

const curve = perf.buildPerformanceCurve(
  [{ id: 'x', transaction_type: 'OPENING_POSITION', symbol: 'AAPL', shares: 1, price: 100, fee: null, amount: null, trade_date: '2026-01-01' }],
  { AAPL: [{ date: '2026-01-01', close: 100 }, { date: '2026-01-02', close: 110 }] },
  ['2026-01-01', '2026-01-02'],
)
assert.equal(curve.length, 2)
assert.equal(curve[0].pnl, 0)
assert.equal(curve[1].pnl, 10)
assert.equal(curve[1].return_on_gross_invested_pct, 10)

for (const path of [
  'app/api/performance/route.ts',
  'app/performance/page.tsx',
  'app/performance/error.tsx',
  'components/portfolio/PerformanceDashboard.tsx',
  'lib/performance.ts',
  'lib/performance-history.ts',
]) assert.equal(fs.existsSync(path), true, `${path} is required`)

const historyTransactions = Array.from({ length: 14 }, (_, index) => ({
  id: `h${index}`, transaction_type: 'BUY', symbol: `S${String(index).padStart(2, '0')}`,
  shares: 1, price: 10, fee: 0, amount: null, trade_date: '2026-01-01',
}))
let activeHistoryRequests = 0
let maximumHistoryConcurrency = 0
const historyCalls = []
globalThis.__testYahoo.chart = async (symbol, _options, moduleOptions) => {
    historyCalls.push(symbol)
    activeHistoryRequests += 1
    maximumHistoryConcurrency = Math.max(maximumHistoryConcurrency, activeHistoryRequests)
    try {
      assert.ok(moduleOptions?.fetchOptions?.signal instanceof AbortSignal, 'Yahoo chart must receive a cancellable signal')
      await new Promise(resolve => setTimeout(resolve, 5))
      return { quotes: [{ date: new Date('2026-01-01T00:00:00Z'), close: 10 }, { date: new Date('2026-01-02T00:00:00Z'), close: 11 }] }
    } finally {
      activeHistoryRequests -= 1
    }
  }
const boundedHistory = await historyModule.getPerformanceHistory(historyTransactions)
assert.ok(historyCalls.length <= 12, 'Performance history must cap all Yahoo requests, including SPY, at 12')
assert.ok(maximumHistoryConcurrency <= 2, 'Performance history Yahoo concurrency must not exceed two')
assert.equal(boundedHistory.complete, false, 'Capped symbols must mark historical coverage incomplete')
assert.deepEqual(boundedHistory.points, [], 'Incomplete price coverage must not produce a complete-looking curve')
assert.ok(boundedHistory.missing_symbols.length > 0)
assert.equal(maximumHistoryConcurrency, 2, 'the history loader should use its bounded parallelism for independent symbols')

const normalHistory = await historyModule.getPerformanceHistory(historyTransactions.slice(0, 1))
assert.equal(normalHistory.complete, true)
assert.equal(normalHistory.points.length, 2)
assert.ok(normalHistory.peak && normalHistory.peak.pnl > 0, 'A complete history with a gain must report the peak P/L')
assert.equal(normalHistory.peak.date, normalHistory.points.reduce((best, point) => point.pnl > best.pnl ? point : best).date, 'The peak must be the highest P/L day')

// v1.41.61: Peak P/L
const peakPoint = (date, pnl, pct) => ({ date, pnl, realized_pnl: 0, unrealized_pnl: pnl, dividends: 0, gross_invested: 100, return_on_gross_invested_pct: pct })
assert.equal(perf.findPeakPnl([]), null, 'No points means no peak')
assert.equal(perf.findPeakPnl([peakPoint('2026-01-01', 0, 0), peakPoint('2026-01-02', -5, -5)]), null, 'A portfolio that never gained has no peak')
assert.deepEqual(
  perf.findPeakPnl([peakPoint('2026-01-01', 3, 3), peakPoint('2026-01-02', 9, 9), peakPoint('2026-01-03', 9, 8), peakPoint('2026-01-04', -2, -2)]),
  { date: '2026-01-02', pnl: 9, return_on_gross_invested_pct: 9 },
  'The peak is the highest P/L and the first day it was reached',
)
assert.equal(perf.findPeakPnl([peakPoint('2026-01-01', 4, null)]).return_on_gross_invested_pct, null, 'A missing percent stays null')
assert.equal(perf.findPeakPnl([peakPoint('2026-01-01', Number.NaN, 1), peakPoint('2026-01-02', 2, 2)]).date, '2026-01-02', 'Non-finite P/L is ignored')
const historySource = fs.readFileSync('lib/performance-history.ts', 'utf8')
assert.match(historySource, /peak: complete \? findPeakPnl\(points\) : null/, 'The peak must come from the full curve before downsampling and only when complete')

// v1.41.70: peak portfolio value = stock value + Dime cash, cash rebuilt backwards from today's Dime balance
const valueTransactions = [
  { id: 'b1', transaction_type: 'BUY', symbol: 'AAA', shares: 10, price: 100, fee: 1, amount: null, trade_date: '2026-01-02' },
  { id: 's1', transaction_type: 'SELL', symbol: 'AAA', shares: 4, price: 120, fee: 0, amount: null, trade_date: '2026-01-10' },
  { id: 'd1', transaction_type: 'DIVIDEND', symbol: 'AAA', shares: null, price: null, fee: null, amount: 5, trade_date: '2026-01-12' },
  { id: 'x1', transaction_type: 'DEPOSIT', symbol: null, shares: null, price: null, fee: null, amount: 9999, trade_date: '2026-01-03' },
]
const valueMovements = [
  { movement_type: 'OPENING', amount: 2000, occurred_at: '2026-01-01T00:00:00.000Z' },
  { movement_type: 'DEPOSIT', amount: 500, occurred_at: '2026-01-05T10:00:00.000Z' },
  { movement_type: 'WITHDRAW', amount: 100, occurred_at: '2026-01-15T10:00:00.000Z' },
]
const valueEvents = perf.buildCashEvents(valueTransactions, valueMovements)
assert.deepEqual(valueEvents.map(event => [event.date, event.amount]), [
  ['2026-01-02', -1001], ['2026-01-05', 500], ['2026-01-10', 480], ['2026-01-12', 5], ['2026-01-15', -100],
], 'Cash events: BUY incl. fee, SELL net of fee, dividends, Dime deposits/withdrawals; OPENING and legacy ledger DEPOSIT rows do not move Dime cash')
// v1.47.1: a deposit or withdrawal belongs to its Thai calendar day, like the trade dates, not to the UTC day
assert.deepEqual(perf.buildCashEvents([], [
  { movement_type: 'DEPOSIT', amount: 1000, occurred_at: '2026-01-14T16:59:59.000Z' },
  { movement_type: 'DEPOSIT', amount: 2000, occurred_at: '2026-01-14T17:00:00+00:00' },
  { movement_type: 'WITHDRAW', amount: 300, occurred_at: '2026-01-31T23:30:00.000Z' },
]).map(event => [event.date, event.amount]), [
  ['2026-01-14', 1000], ['2026-01-15', 2000], ['2026-02-01', -300],
], 'Deposits and withdrawals before 07:00 Thai time stay on their Thai day')
const valuePoint = (date, marketValue) => ({ date, pnl: 0, realized_pnl: 0, unrealized_pnl: 0, dividends: 0, gross_invested: 1000, market_value: marketValue, return_on_gross_invested_pct: null })
const valuePoints = [valuePoint('2026-01-02', 1000), valuePoint('2026-01-05', 1200), valuePoint('2026-01-10', 780), valuePoint('2026-01-12', 840), valuePoint('2026-01-15', 660)]
assert.deepEqual(
  perf.findPeakPortfolioValue(valuePoints, valueEvents, 1000),
  { date: '2026-01-12', value: 1940, stock_value: 840, cash: 1100 },
  'Peak value is stock value + Dime cash (cash walked back from the current balance); same-day events count in that day',
)
assert.equal(perf.findPeakPortfolioValue(valuePoints, valueEvents, 1000).cash - 1000, 100, 'A later withdrawal means more cash before it')
assert.equal(perf.findPeakPortfolioValue([valuePoint('2026-01-03', 100), valuePoint('2026-01-04', 100)], [], 50).date, '2026-01-03', 'Equal values keep the first day')
assert.equal(perf.findPeakPortfolioValue([], valueEvents, 1000), null, 'No points means no peak value')
assert.equal(perf.findPeakPortfolioValue(valuePoints, valueEvents, Number.NaN), null, 'A non-finite current cash gives no peak value')
assert.equal(perf.findPeakPortfolioValue([valuePoint('2025-12-31', 500)], valueEvents, 1000).cash, 1116, 'Before every event the cash is today minus the net of all events')
const curveWithValue = perf.buildPerformanceCurve(
  [{ id: 'c1', transaction_type: 'BUY', symbol: 'AAA', shares: 2, price: 10, fee: 0, amount: null, trade_date: '2026-01-02' }],
  { AAA: [{ date: '2026-01-02', close: 10 }, { date: '2026-01-05', close: 15 }] },
  ['2026-01-02', '2026-01-05'],
)
assert.deepEqual(curveWithValue.map(point => point.market_value), [20, 30], 'The curve carries the daily stock market value')
assert.match(historySource, /peak_value: complete && cashContext/, 'Peak value needs complete prices and a cash context')
assert.match(historySource, /findPeakPortfolioValue\(points, buildCashEvents/, 'Peak value comes from the full curve before downsampling')
const performanceRoute = fs.readFileSync('app/api/performance/route.ts', 'utf8')
assert.ok(performanceRoute.includes(".from('portfolio_capital_movements')") && performanceRoute.includes(".eq('user_id', user.id)"), 'The route reads capital movements scoped to the user')
assert.ok(performanceRoute.includes("if (portfolio.mode === 'portfolio') movementsQuery = movementsQuery.eq('portfolio_id', portfolio.portfolioId)"), 'Capital movements are scoped to the active portfolio')
assert.ok(performanceRoute.includes('getPerformanceHistory(transactions, request.signal, cashContext, splits)'), 'The route passes the cash context and the recorded splits to the history loader')
assert.ok(!/\.(insert|update|delete|upsert)\(/.test(performanceRoute.slice(performanceRoute.indexOf('v1.41.70'), performanceRoute.indexOf('const performance = calculatePerformance'))), 'Reading capital movements never writes')
const performanceDashboardSource = fs.readFileSync('components/portfolio/PerformanceDashboard.tsx', 'utf8')
assert.ok(performanceDashboardSource.includes('data-testid="peak-value-card"') && performanceDashboardSource.includes('label="มูลค่าพอร์ตสูงสุด"'), 'The dashboard shows the peak portfolio value card')
assert.ok(performanceDashboardSource.includes('data-testid="peak-pnl-card"'), 'The peak profit card stays')

globalThis.__testYahoo.chart = async symbol => symbol === 'SPY'
  ? { quotes: [] }
  : { quotes: [{ date: new Date('2026-01-01T00:00:00Z'), close: 10 }, { date: new Date('2026-01-02T00:00:00Z'), close: 11 }] }
const benchmarkFailure = await historyModule.getPerformanceHistory(historyTransactions.slice(0, 1))
assert.equal(benchmarkFailure.complete, false, 'an unavailable SPY benchmark is not presented as complete history')
assert.deepEqual(benchmarkFailure.points, [])
assert.ok(benchmarkFailure.missing_symbols.includes('SPY'))

const spyQuotes = [
  { date: new Date('2026-01-01T00:00:00Z'), close: 10 },
  { date: new Date('2026-01-02T00:00:00Z'), close: 11 },
]
async function verifySpyDeduplication(symbols, label) {
  const calls = []
  globalThis.__testYahoo.chart = async symbol => {
    calls.push(symbol)
    return { quotes: spyQuotes }
  }
  const transactions = symbols.map((symbol, index) => ({
    id: `${label}-${index}`, transaction_type: 'BUY', symbol,
    shares: 1, price: 10, fee: 0, amount: null, trade_date: '2026-01-01',
  }))
  const history = await historyModule.getPerformanceHistory(transactions)
  assert.equal(calls.filter(symbol => symbol === 'SPY').length, 1, `${label}: benchmark SPY is fetched exactly once`)
  assert.equal(calls.length, new Set(calls).size, `${label}: the request budget contains unique symbols`)
  assert.ok(calls.length <= 12, `${label}: total requests remain within the twelve-symbol cap`)
  assert.equal(history.complete, true, `${label}: valid complete price coverage remains complete`)
  assert.equal(history.missing_symbols.includes('SPY'), false, `${label}: successful SPY is not marked missing`)
}

await verifySpyDeduplication(['AAA', 'SPY', 'ZZZ'], 'spy-inside-first-eleven')
await verifySpyDeduplication([
  'AAPL', 'AMZN', 'BRK.B', 'C', 'DIS', 'F', 'GOOGL', 'JPM', 'MSFT', 'NVDA', 'QQQ', 'SPY',
], 'spy-last-sorted')
await verifySpyDeduplication(['AAA', 'BBB'], 'spy-absent-from-portfolio')
const emptyHistory = await historyModule.getPerformanceHistory([])
assert.equal(emptyHistory.complete, true)
assert.deepEqual(emptyHistory.points, [])

const timedOutSymbols = []
globalThis.__testYahoo.chart = async (symbol, _options, moduleOptions) => {
  timedOutSymbols.push(symbol)
  const signal = moduleOptions.fetchOptions.signal
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new Error('aborted'))
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}
const originalConsoleError = console.error
console.error = () => {}
const timeoutStartedAt = Date.now()
const timedOutHistory = await historyModule.getPerformanceHistory(historyTransactions.slice(0, 1))
console.error = originalConsoleError
assert.ok(Date.now() - timeoutStartedAt >= 7_500 && Date.now() - timeoutStartedAt < 10_000, 'history deadline is enforced near eight seconds')
assert.equal(timedOutHistory.complete, false)
assert.deepEqual(timedOutHistory.points, [])
assert.deepEqual(new Set(timedOutHistory.missing_symbols), new Set(['S00', 'SPY']))
assert.equal(timedOutSymbols.length, 2)

const api = fs.readFileSync('app/api/performance/route.ts', 'utf8')
assert.match(api, /get_decrypted_portfolio_transactions/, 'Performance must read the encrypted Transaction Ledger server-side')
assert.match(api, /get_decrypted_holdings/, 'Performance must compare against current Holdings')
assert.match(api, /calculatePerformance/, 'Performance API must use the deterministic engine')
assert.match(api, /getPerformanceHistory/, 'Performance API must load isolated historical market data')
assert.doesNotMatch(api, /\.insert\(|\.update\(|\.delete\(|\.upsert\(/, 'Performance API must remain read-only')

const history = fs.readFileSync('lib/performance-history.ts', 'utf8')
assert.match(history, /yahoo-finance2/, 'Historical performance must use the existing Yahoo Finance dependency')
assert.match(history, /MAX_HISTORY_YEARS = 5/, 'Historical requests need a bounded lookback')
assert.match(history, /SPY/, 'Performance must include the SPY reference benchmark')
assert.match(history, /MAX_HISTORY_SYMBOLS\s*=\s*12/)
assert.match(history, /MAX_HISTORY_CONCURRENCY\s*=\s*2/)
assert.match(history, /HISTORY_DEADLINE_MS\s*=\s*8_000/)
assert.match(api, /getPerformanceHistory\(transactions, request\.signal, cashContext, splits\)/, 'client cancellation must reach the history adapter')

const ui = fs.readFileSync('components/portfolio/PerformanceDashboard.tsx', 'utf8')
assert.match(ui, /กำไร\/ขาดทุนที่รับรู้/, 'UI must expose realized P/L')
assert.match(ui, /กำไร\/ขาดทุนที่ยังไม่รับรู้/, 'UI must expose unrealized P/L')
assert.match(ui, /Win Rate/, 'UI must expose trade win rate')
assert.match(ui, /กราฟ P\/L สะสม/, 'UI must expose a performance curve')
assert.match(ui, /ดีลดีที่สุด/, 'UI must expose best trade')
assert.match(ui, /ดีลแย่ที่สุด/, 'UI must expose worst trade')
assert.match(ui, /Transaction Ledger ยังไม่แก้ Holdings อัตโนมัติ/, 'UI must preserve the no-auto-sync safety boundary')

const nav = fs.readFileSync('components/navigation/AppTabs.tsx', 'utf8')
assert.match(nav, /href: '\/performance'/, 'Performance must be a main navigation tab')

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
assert.match(pkg.scripts['test:critical'], /test-performance\.mjs/, 'Performance regression test must be part of the critical build gate')

console.log('✓ Performance regression tests passed')

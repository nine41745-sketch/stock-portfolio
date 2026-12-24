// v1.45.0: price check before saving a trade, split AI accuracy, what each profit figure is compared with, support badge on daily actions.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { checkTradePrice, fetchMarketPrice, tradeCashAmount, tradeCashText, tradePriceWarning } from '../lib/trade-price-check.ts'
import { splitTrackRecord } from '../lib/track-record-summary.ts'

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

// ---------- totals match what the database function does with the Dime balance ----------
assert.equal(tradeCashAmount('BUY', 2, 10, 1), 21)
assert.equal(tradeCashAmount('SELL', 2, 10, 1), 19)
for (const bad of [[0, 10, 0], [2, 0, 0], [NaN, 10, 0], [2, 10, NaN], [2, 10, -1]]) assert.equal(tradeCashAmount('BUY', ...bad), null, 'an unfinished form shows no total')
assert.equal(tradeCashText('BUY', 2, 10, 1), 'หักเงินสด Dime $21.00')
assert.equal(tradeCashText('SELL', 1, 1, 3), 'เงินเข้า Dime -$2.00', 'a fee above the proceeds is not hidden')

// ---------- the price check ----------
assert.equal(checkTradePrice(1, 125, 100).status, 'OK', 'exactly 25% is still fine')
assert.equal(checkTradePrice(1, 75, 100).status, 'OK')
assert.equal(checkTradePrice(3, 125.1, 100).status, 'FAR')
assert.equal(checkTradePrice(3, 74.9, 100).status, 'FAR')
assert.deepEqual(checkTradePrice(0.5, 50, 100).likely, 'TOTAL', 'the total was typed as the price')
assert.deepEqual(checkTradePrice(100, 5, 100).likely, 'SWAPPED', 'shares and price were swapped')
assert.equal(checkTradePrice(7, 300, 100).likely, null, 'no guess when neither mistake fits')
for (const market of [null, 0, NaN, -5]) assert.equal(checkTradePrice(1, 10, market).status, 'UNKNOWN')
const ask = patch => tradePriceWarning({ side: 'BUY', symbol: 'AAA', shares: 0.5, price: 50, fee: 0, marketPrice: 100, ...patch })
assert.ok(ask({}).includes('ต่ำกว่าราคาตลาดล่าสุดของ AAA ($100.00) 50%') && ask({}).includes('อาจกรอกยอดเงินรวมแทนราคาต่อหุ้น') && ask({}).includes('หักเงินสด Dime $25.00'))
assert.ok(ask({ shares: 7, price: 300 }).includes('สูงกว่า') && !ask({ shares: 7, price: 300 }).includes('อาจ'))
assert.equal(ask({ price: 101 }), null)
assert.equal(ask({ marketPrice: null }), null, 'no market price never blocks or asks')

const originalFetch = globalThis.fetch
try {
  const asked = []
  globalThis.fetch = async url => { asked.push(String(url)); return Response.json({ prices: { AAA: 12.5 } }) }
  assert.equal(await fetchMarketPrice(' aaa '), 12.5)
  assert.deepEqual(asked, ['/api/prices?symbols=AAA'])
  assert.equal(await fetchMarketPrice('BBB'), null, 'a symbol without a price')
  assert.equal(await fetchMarketPrice('  '), null)
  globalThis.fetch = async () => new Response('{}', { status: 500 })
  assert.equal(await fetchMarketPrice('AAA'), null)
  globalThis.fetch = async () => { throw new Error('offline') }
  assert.equal(await fetchMarketPrice('AAA'), null)
} finally {
  globalThis.fetch = originalFetch
}

for (const [file, saveCall] of [['components/portfolio/AutoTradeEntry.tsx', "fetch('/api/trades'"], ['components/portfolio/SyncedTradeCorrection.tsx', "fetch('/api/trades/correct'"]]) {
  const form = read(file)
  const submit = form.slice(form.indexOf('async function submit('), form.indexOf('async function save('))
  assert.ok(form.includes('<form onSubmit={submit}') && submit.includes('tradePriceWarning(') && /if \(warning\) \{[\s\S]*?return/.test(submit), file + ': a far-off price stops at the question')
  assert.ok(!submit.includes(saveCall) && form.split(saveCall).length === 2, file + ': only save() writes')
  assert.equal(form.split('void save(').length - 1, 1, file + ': the question can be answered with save')
  assert.ok(form.includes('disabled={saving || priceWarning !== null}'), file + ': the numbers cannot change while the question is open')
}

// ---------- AI accuracy: buy/sell apart from HOLD, same criteria as the database function ----------
const row = (action, is_correct) => ({ symbol: 'AAA', action, is_correct })
const split = splitTrackRecord([row('BUY', true), row('BUY', false), row('SELL_PARTIAL', true), row('SELL_ALL', false), row('SELL_ALL', false), row('HOLD', true), row('HOLD', true)])
assert.deepEqual(split.trades, { total: 5, correct: 2, pct: 40 })
assert.deepEqual([split.buy, split.sell, split.hold].map(s => [s.correct, s.total]), [[1, 2], [1, 3], [2, 2]])
assert.deepEqual(splitTrackRecord([row('HOLD', true)]).trades, { total: 0, correct: 0, pct: null }, 'only HOLD results -> no buy/sell percentage')
const dashboard = read('components/portfolio/PortfolioDashboard.tsx')
assert.ok(dashboard.includes('const winRate = signals.trades.pct') && !dashboard.includes('data?.overall.winRatePct'), 'the big number counts buy/sell only')
assert.ok(dashboard.includes('ถือถูก = ราคาขยับไม่เกิน ±5%') && read('supabase/migration_multi_portfolio_v1.27.0.sql').includes('<= 0.05 THEN TRUE'), 'the criteria on the card match the database function')
assert.ok(!dashboard.includes('ถูกง่ายกว่า'), 'v1.45.1: the card does not claim that HOLD is easier; the real results showed the opposite')

// ---------- the profit figures say what they are compared with ----------
assert.ok(dashboard.includes('label="กำไร/ขาดทุนหุ้นที่ถืออยู่"') && dashboard.includes('data-testid="capital-return-basis"'))
const performance = read('components/portfolio/PerformanceDashboard.tsx')
assert.ok(performance.includes('data-testid="performance-pnl-basis"') && performance.includes('data.history.start_date && !data.history.truncated'), 'the first-entry date is shown only when the history starts there')

// ---------- support badge on daily actions: information only ----------
const daily = read('components/portfolio/DailyActionsWorkspace.tsx')
const loader = daily.slice(daily.indexOf('async function loadSupportBreaks('), daily.indexOf('function RowCard('))
assert.ok(loader.includes('getImportantSupportState(price, item.importantSupport)') && loader.includes("state.status === 'BROKEN'"), 'same rule as the portfolio page')
assert.equal(daily.split('<SupportBreakBadge item={supportBreak} />').length - 1, 2, 'shown on the cards and on the HOLD rows')
const holdRow = daily.slice(daily.indexOf('function HoldRow('))
assert.ok(holdRow.indexOf('<SupportBreakBadge') < holdRow.indexOf('</summary>'), 'visible without opening the row')
assert.ok(!/supportBreak/i.test(read('lib/action-plan.ts')), 'the recommendation does not depend on it')

console.log('✓ Clearer screens tests passed (trade price check, accuracy split, profit labels, support badge)')

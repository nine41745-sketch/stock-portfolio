// v1.45.3: a BUY needs proof that the stock is below the 30% limit; prices that cannot be loaded are no proof.
// Also what an older buy result shows once it is within 7 days of earnings: a HOLD row on the daily page and a pause on the
// portfolio page (the real components, rendered to HTML).
// No network and no database. The three routes with missing prices are in test-earnings-routes.mjs.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const cache = new Map()
// a page rendered on the server has no router and no signed-in client
const stubs = { 'next/navigation': { useRouter: () => ({}), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }, '@/lib/supabase/client': { createClient: () => ({}) } }
function load(file, extra = '', change = source => source) {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full).exports
  const loaded = { exports: {} }
  cache.set(full, loaded)
  const source = ts.transpileModule(change(fs.readFileSync(full, 'utf8')) + extra, { compilerOptions: { esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', source)(name => {
    if (stubs[name]) return stubs[name]
    const base = name.startsWith('@/') ? path.resolve(name.slice(2)) : name.startsWith('.') ? path.join(path.dirname(full), name) : null
    if (base === null) return require(name)
    return load([`${base}.ts`, `${base}.tsx`, base].find(item => fs.existsSync(item)))
  }, loaded, loaded.exports)
  return loaded.exports
}

// --- 1. position sizing ---
const { applyPositionSizing } = load('lib/position-sizing.ts')
const technical = { trend: 'UPTREND', rsi14: null, atr14: 3, support: 95, resistance: 120, ema50: 90, ema100: 85, ema200: 80, macd: {}, bollinger: {} }
const analysis = (action = 'BUY') => ({
  symbol: 'AAA', summary: 'สรุป', risksAndOpportunities: { caution: 'ระวังเดิม', opportunity: '' }, recommendation: { action, buyConditions: 'ย่อ', sellConditions: 'เด้ง' },
  decisionTrace: { aiProposedAction: action, steps: [] }, analysedAt: '2027-01-20T06:20:00Z', usedPrice: 100, technical,
})
// 10 shares at 100 = 1000; the smallest step (5%) costs 50, so the limit value must be at least 3500
const holding = (extra = {}) => ({ symbol: 'AAA', shares: 10, cost_basis: 100, current_price: 100, market_value: 1000, pnl_pct: 0, ...extra })
const size = ({ action, held = holding(), total, known, cash = 1000 }) => applyPositionSizing(analysis(action), held, technical, cash, total, null, cash, known)
const seen = outcome => [outcome.result.recommendation.action, outcome.result.decisionTrace.steps.at(-1)?.guard ?? null, outcome.buyCashUsed > 0]
const held = ['HOLD', 'BUY_CAPACITY_UNKNOWN', false]
assert.deepEqual(seen(size({ total: null, known: 3499 })), held, 'just too little room below the limit')
assert.deepEqual(seen(size({ total: null, known: 3500 })), ['BUY', null, true], 'exactly enough room for the smallest step')
assert.deepEqual(seen(size({ total: null, known: 2000 })), held, 'above the limit with the prices that are known')
assert.deepEqual(seen(size({ total: null, known: null })), held, 'nothing known')
assert.deepEqual(seen(size({ total: null, known: 0 })), held)
assert.deepEqual(seen(size({ total: 3000, known: 3499 })), ['HOLD', 'BUY_CAPACITY', false], 'with every price known the reason stays "limit reached"')
assert.deepEqual(seen(size({ total: null, known: 100000, cash: 1 })), ['HOLD', 'BUY_CASH', false], 'too little cash stays its own reason')
for (const price of [null, 0]) assert.deepEqual(seen(size({ held: holding({ current_price: price, market_value: price }), total: 100000, known: 100000 })), held, `own price ${price}`)
const small = size({ total: null, known: 4000 }).result.sizing
assert.ok(small.usd <= 0.3 * 4000 - 1000, 'the step itself also stays below the limit')
const reason = size({ total: null, known: 2000 }).result
assert.equal(reason.sizing, undefined)
assert.ok(reason.risksAndOpportunities.caution.includes('ราคาหุ้นบางตัวในพอร์ตโหลดไม่ได้') && reason.risksAndOpportunities.caution.includes('ระวังเดิม'))
assert.match(size({ held: holding({ current_price: null, market_value: null }), total: null, known: 5000 }).result.risksAndOpportunities.caution, /โหลดราคาหุ้นตัวนี้ไม่ได้/)

// the size of a sale never uses the incomplete value: it would look like a bigger position and sell more
assert.equal(size({ action: 'SELL_PARTIAL', total: null, known: 2000 }).result.sizing.pct, 10)
assert.equal(size({ action: 'SELL_PARTIAL', total: 1000, known: 2000 }).result.sizing.pct, 33, 'the complete value still raises the size')
const { summarizeGuardOverrides } = load('lib/guard-overrides.ts')
assert.deepEqual(summarizeGuardOverrides([reason]).byGuard, { BUY_CAPACITY_UNKNOWN: 1 })

// --- 2. the cards ---
const { buildActionRow } = load('lib/action-plan.ts')
const { RowCard, HoldRow, holdHeadline, pauseBeforeEarnings } = load('components/portfolio/DailyActionsWorkspace.tsx', '\nexport { RowCard, HoldRow, holdHeadline, pauseBeforeEarnings }\n')
const holdRow = buildActionRow('AAA', reason, null, false, 10)
assert.deepEqual([holdRow.group, holdHeadline(holdRow)], ['HOLD', 'ถือต่อ · ราคาหุ้นบางตัวโหลดไม่ได้ ยังตรวจเพดานไม่ได้'])

const analysedAt = '2027-01-19T06:20:00Z'
const card = (date, result = size({ total: 100000, known: 100000 }).result) => {
  const nowMs = Date.parse('2027-01-20T03:00:00Z')
  const row = pauseBeforeEarnings(buildActionRow('AAA', { ...result, analysedAt, earnings: date && { date, daysUntil: 8, hour: null }, earningsStatus: 'found' }, null, false, 10), nowMs)
  return [row.group, renderToStaticMarkup(React.createElement(row.group === 'HOLD' ? HoldRow : RowCard, { row, nowMs, weightPct: null, supportBreak: null }))]
}
const waiting = size({ total: 100000, known: 100000, cash: 1 }).result
for (const [date, shown] of [['2027-01-20', '20 ม.ค.'], ['2027-01-27', '27 ม.ค.']]) {
  for (const result of [undefined, waiting]) {
    const [group, html] = card(date, result)
    assert.equal(group, 'HOLD', 'counted as HOLD, not as a buy')
    assert.ok(html.includes(`>งดซื้อก่อน ใกล้ประกาศงบ ${shown}<`) && html.includes('ใกล้ประกาศงบภายใน 7 วัน'), date)
    assert.ok(!html.includes('ช้อนเพิ่มได้') && !html.includes('daily-action-watch-level') && !html.includes('ซื้อได้ถ้าราคาสด'), 'no price levels')
    assert.ok(!html.includes('🟢') && !html.includes('ช้อนเพิ่ม<') && !html.includes('ซื้อใน Dime แล้ว') && !html.includes('daily-action-limit-note') && !html.includes('เงินที่พร้อมใช้ไม่พอ'), 'no buy badge, no buying notes and nothing about cash')
  }
}
for (const date of ['2027-01-28', '2027-01-19', null]) {
  const [group, html] = card(date)
  assert.equal(group, 'BUY')
  assert.ok(html.includes('ช้อนเพิ่มได้') && html.includes('ซื้อได้ถ้าราคาสด') && html.includes('🟢') && html.includes('ซื้อใน Dime แล้ว') && !html.includes('งดซื้อก่อน'), `outside the window: ${date}`)
  assert.equal(html.includes('daily-action-earnings-date'), date === '2027-01-28')
}

for (const action of ['SELL_PARTIAL', 'SELL_ALL', 'HOLD']) {
  const row = buildActionRow('AAA', { ...analysis(action), earnings: { date: '2027-01-22', daysUntil: 2, hour: null }, earningsStatus: 'found' }, null, false, 10)
  assert.equal(pauseBeforeEarnings(row, Date.parse('2027-01-20T03:00:00Z')), row, `${action} is untouched`)
}
const dailySource = fs.readFileSync('components/portfolio/DailyActionsWorkspace.tsx', 'utf8')
assert.ok(dailySource.includes('basePlan.rows.map(row => pauseBeforeEarnings(row, nowMs))') && dailySource.split('basePlan').length === 5, 'the counts and the groups both use the paused rows')

// --- 3. the portfolio page counts the days again too ---
// the page starts with one opened stock; the results normally come from the network after the first render
let start = {}
stubs['test:start'] = { get analyses() { return start } }
const page = load('components/portfolio/PortfolioDashboard.tsx', '\nexport { latestActionLabel, isBuyPausedForEarnings, earningsWithinBlock }\n', source => {
  for (const [from, to] of [
    ['useState<Record<string, DetailedAnalysisResult>>({})', "useState<Record<string, DetailedAnalysisResult>>(require('test:start').analyses)"],
    ['[expandedAnalysisSymbol, setExpandedAnalysisSymbol] = useState<string | null>(null)', "[expandedAnalysisSymbol, setExpandedAnalysisSymbol] = useState<string | null>('AAA')"],
    ['[settingsLoaded, setSettingsLoaded] = useState(false)', '[settingsLoaded, setSettingsLoaded] = useState(true)'],
    ['[dimeBalanceUSD, setDimeBalanceUSD] = useState(0)', '[dimeBalanceUSD, setDimeBalanceUSD] = useState(500)'],
  ]) {
    assert.equal(source.split(from).length, 2, from)
    source = source.replace(from, to)
  }
  return source
})
const now = new Date('2027-01-20T03:00:00Z')
const saved = (result, date) => ({ ...result, earnings: date && { date, daysUntil: 9, hour: null } })
const bought = size({ total: 100000, known: 100000 }).result
for (const [date, days] of [['2027-01-20', 0], ['2027-01-27', 7], ['2027-01-28', null], ['2027-01-19', null], [null, null]]) {
  assert.equal(page.earningsWithinBlock(saved(bought, date), now), days, `${date}`)
  for (const result of [bought, waiting]) assert.equal(page.isBuyPausedForEarnings(saved(result, date), now), days !== null)
  for (const action of ['HOLD', 'SELL_PARTIAL', 'SELL_ALL']) assert.equal(page.isBuyPausedForEarnings(saved(analysis(action), date), now), false, `${action} keeps its own label`)
}
const todayText = new Date().toISOString().slice(0, 10)
assert.deepEqual([bought, waiting, analysis('HOLD')].map(result => page.latestActionLabel(saved(result, todayText))), ['🟡 งดซื้อก่อนงบ', '🟡 งดซื้อก่อนงบ', '🟡 ถือต่อ'])
assert.deepEqual([bought, waiting].map(result => page.latestActionLabel(saved(result, null))), ['🟢 ช้อนเพิ่ม', '🟢 ช้อนเพิ่ม'], 'v1.47.5: the same word as the daily actions page, with or without enough cash')

// the opened panel itself
const inDays = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
const panel = (result, extra = {}) => {
  start = { AAA: { ...result, risks: [], usedNews: [], newsImpact: [], earningsStatus: 'found', ...extra } }
  const held = { ...holding(), id: '1', user_id: 'u', total_cost: 1000, pnl: 0, created_at: analysedAt, updated_at: analysedAt }
  const html = renderToStaticMarkup(React.createElement(page.default, { holdings: [held] }))
  const from = html.indexOf('data-testid="analysis-action"')
  assert.ok(from > 0 || result.error, 'the panel is open')
  const badge = from < 0 ? '' : html.slice(html.lastIndexOf('<span', from), html.indexOf('</span>', from))
  return { html, badge, has: text => html.includes(text) }
}
const at = days => ({ earnings: { date: inDays(days), daysUntil: 30, hour: null } })
const plans = { action: 'BUY', buyConditions: 'แผนซื้อตัวอย่าง', sellConditions: 'แผนขายตัวอย่าง' }
const topped = { ...bought, recommendation: plans, sizing: { ...bought.sizing, action: 'BUY', topUpUsd: 50 } }
for (const [days, warning] of [[0, 'ประกาศงบวันนี้'], [6, 'ประกาศงบในอีก 6 วัน']]) {
  for (const result of [topped, { ...waiting, recommendation: { ...plans, action: 'HOLD' } }]) {
    const { html, badge, has } = panel(result, at(days))
    assert.ok(badge.endsWith('🟡 งดซื้อก่อนงบ') && badge.includes('yellow') && !badge.includes('green'), badge)
    assert.ok(has(warning) && has('งดซื้อก่อน รอคำแนะนำรอบใหม่') && has('แผนขายตัวอย่าง'), 'the warning and the sell plan are shown')
    // the line that tells what the AI proposed before the system changed it is history, so it may name the buy
    const shown = html.replace(/<p[^>]*data-testid="analysis-decision-trace".*?<\/p>/s, '')
    assert.ok(!has('แผนซื้อตัวอย่าง') && !has('analysis-topup-badge') && !has('💰 เงินสด Dime') && !shown.includes('🟢 ช้อนเพิ่ม'), 'nothing invites a buy')
  }
  const sell = panel({ ...analysis('SELL_PARTIAL'), recommendation: { ...plans, action: 'SELL_PARTIAL' } }, at(days))
  assert.ok(sell.badge.endsWith('🟠 ขายบางส่วน') && sell.has(warning) && !sell.has('งดซื้อก่อน'), 'a sale keeps its label and still warns')
}
const onlyBuyPlan = panel({ ...topped, recommendation: { ...plans, sellConditions: '' } }, at(3))
assert.ok(!onlyBuyPlan.has('📌 แผนการเทรด'), 'no empty plan box')
for (const earnings of [at(20).earnings, at(-2).earnings, null, { daysUntil: 2 }, { date: null, daysUntil: 2 }, { date: 'abc', daysUntil: 2 }]) {
  const { badge, has } = panel(topped, { earnings })
  assert.ok(badge.endsWith('🟢 ช้อนเพิ่ม') && badge.includes('green') && has('แผนซื้อตัวอย่าง') && has('analysis-topup-badge') && has('💰 เงินสด Dime') && !has('ประกาศงบในอีก'), `a buy outside the window: ${JSON.stringify(earnings)}`)
}
// v1.47.5: a buy the cash guard turned into HOLD reads like the daily actions page, and the panel still tells why
const short = panel({ ...waiting, recommendation: { ...plans, action: 'HOLD' } }, at(20))
assert.ok(short.badge.endsWith('🟢 ช้อนเพิ่ม') && short.badge.includes('green') && !short.badge.includes('yellow'), short.badge)
assert.ok(short.has('data-testid="analysis-decision-trace"') && short.has('เงินที่พร้อมใช้ไม่พอไม้ขั้นต่ำ') && !short.has('รอเงินเพื่อช้อน'), 'the cash reason stays visible')
const plainHold = panel(analysis('HOLD'), at(20))
assert.ok(plainHold.badge.endsWith('🟡 ถือต่อ') && plainHold.badge.includes('yellow'), 'a plain HOLD does not change')
const failed = panel({ ...bought, error: 'โหลดไม่สำเร็จ' }, at(3))
assert.ok(failed.has('⚠️ วิเคราะห์ไม่สำเร็จ') && !failed.has('งดซื้อก่อน'), 'a failed analysis is not a pause')

console.log('✓ Position limit tests passed')

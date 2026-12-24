// v1.45.3: a BUY needs proof that the stock is below the 30% limit; prices that cannot be loaded are no proof.
// Also what an older buy card shows once it is within 7 days of earnings (the real component, rendered to HTML), and the
// matching label on the portfolio page.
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
function load(file, extra = '') {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full).exports
  const loaded = { exports: {} }
  cache.set(full, loaded)
  const source = ts.transpileModule(fs.readFileSync(full, 'utf8') + extra, { compilerOptions: { esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', source)(name => {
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
const { RowCard, holdHeadline } = load('components/portfolio/DailyActionsWorkspace.tsx', '\nexport { RowCard, holdHeadline }\n')
const holdRow = buildActionRow('AAA', reason, null, false, 10)
assert.deepEqual([holdRow.group, holdHeadline(holdRow)], ['HOLD', 'ถือต่อ · ราคาหุ้นบางตัวโหลดไม่ได้ ยังตรวจเพดานไม่ได้'])

const analysedAt = '2027-01-19T06:20:00Z'
const card = (date, result = size({ total: 100000, known: 100000 }).result) => {
  const row = buildActionRow('AAA', { ...result, analysedAt, earnings: date && { date, daysUntil: 8, hour: null }, earningsStatus: 'found' }, null, false, 10)
  return renderToStaticMarkup(React.createElement(RowCard, { row, nowMs: Date.parse('2027-01-20T03:00:00Z'), weightPct: null, supportBreak: null }))
}
const waiting = size({ total: 100000, known: 100000, cash: 1 }).result
for (const [date, when, shown] of [['2027-01-20', 'วันนี้', '20 ม.ค.'], ['2027-01-27', 'อีก 7 วัน', '27 ม.ค.']]) {
  for (const result of [undefined, waiting]) {
    const html = card(date, result)
    assert.ok(html.includes(`งดซื้อก่อน · ใกล้ประกาศงบ ${shown}`) && html.includes(`📅 ประกาศงบ ${shown} (${when})`), date)
    assert.ok(!html.includes('ช้อนเพิ่มได้') && !html.includes('daily-action-watch-level') && !html.includes('ซื้อได้ถ้าราคาสด'), 'no price levels')
    assert.ok(html.includes('🟡 งดซื้อก่อน') && !html.includes('🟢') && !html.includes('ช้อนเพิ่ม<') && !html.includes('ซื้อใน Dime แล้ว'), 'no buy badge and no "after you bought" line')
  }
}
for (const date of ['2027-01-28', '2027-01-19', null]) {
  const html = card(date)
  assert.ok(html.includes('ช้อนเพิ่มได้') && html.includes('ซื้อได้ถ้าราคาสด') && html.includes('🟢') && html.includes('ซื้อใน Dime แล้ว') && !html.includes('งดซื้อก่อน'), `outside the window: ${date}`)
  assert.equal(html.includes('daily-action-earnings-date'), date === '2027-01-28')
}

// --- 3. the portfolio page counts the days again too ---
const page = load('components/portfolio/PortfolioDashboard.tsx', '\nexport { latestActionLabel, isBuyPausedForEarnings, earningsWithinBlock }\n')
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
assert.deepEqual([bought, waiting].map(result => page.latestActionLabel(saved(result, null))), ['🟢 ซื้อเพิ่ม', '💵 รอเงินเพื่อช้อน'])
const pageSource = fs.readFileSync('components/portfolio/PortfolioDashboard.tsx', 'utf8')
for (const part of ['{buyPaused ? EARNINGS_PAUSE_LABEL : ', 'analysis.recommendation.buyConditions && !buyPaused && <p', "action === 'BUY' && !buyPaused && analysis.sizing", "action === 'BUY' && !buyPaused && ("]) assert.ok(pageSource.includes(part), `the opened panel follows the same rule: ${part}`)
assert.ok(!pageSource.includes('earnings!.daysUntil') && !pageSource.includes('earnings.daysUntil'), 'the stored number of days is never shown')

console.log('✓ Position limit tests passed')

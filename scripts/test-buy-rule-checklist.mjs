import assert from 'node:assert/strict'
import fs from 'node:fs'
import { BUY_RULE_RSI_MAX, EARNINGS_BLOCK_DAYS, evaluateBuyRuleChecklist, NEAR_SUPPORT_PCT } from '../lib/buy-rule-checklist.ts'
import { buildActionRow, describeMetBuyConditions } from '../lib/action-plan.ts'

// v1.41.59: the system computes the BUY rule checklist itself (display only). It must never change the action and is not sent to the AI.

const read = file => fs.readFileSync(file, 'utf8')
const tech = (overrides = {}) => ({
  trend: 'DOWNTREND',
  rsi14: 50,
  support: 80,
  resistance: 120,
  bollinger: { upper: 130, middle: 100, lower: 70 },
  ...overrides,
})
const holding = (overrides = {}) => ({ current_price: 100, pnl_pct: -10, week52High: 150, ...overrides })
const check = (h = {}, t = {}, earnings = null, cash = 500) => evaluateBuyRuleChecklist(holding(h), tech(t), earnings, cash)

assert.equal(BUY_RULE_RSI_MAX, 45)
assert.equal(NEAR_SUPPORT_PCT, 3)
assert.equal(EARNINGS_BLOCK_DAYS, 7)

// ---------- conditions ----------
assert.equal(check().eligible, false, 'downtrend, RSI 50, far above support: no condition')
assert.equal(check({}, { rsi14: 44.9 }).conditions.rsiBelowMax, true)
assert.equal(check({}, { rsi14: 45 }).conditions.rsiBelowMax, false, 'RSI < 45, not <=')
assert.equal(check({}, { rsi14: 34.9 }).eligible, true, 'the screenshot case: downtrend + RSI 34.9 is eligible by the prompt rule')
assert.equal(check({}, { trend: 'UPTREND' }).conditions.uptrend, true)
assert.equal(check({}, { trend: 'SIDEWAYS' }).conditions.uptrend, false)
assert.equal(check({ current_price: 82.4 }, { support: 80 }).conditions.nearSupport, true, '+3% exactly is near')
assert.equal(check({ current_price: 82.41 }, { support: 80 }).conditions.nearSupport, false, 'above +3% is not near')
assert.equal(check({ current_price: 70 }, { support: 80 }).conditions.nearSupport, true, 'below support counts')
assert.equal(check({}, { support: null }).conditions.nearSupport, false)
assert.equal(check({}, { support: 0 }).conditions.nearSupport, false, 'non-positive support ignored')
assert.equal(check({ current_price: null }, { support: 80 }).conditions.nearSupport, false)
assert.equal(check({}, { rsi14: null }).conditions.rsiBelowMax, false)
assert.equal(check({}, { rsi14: Number.NaN }).conditions.rsiBelowMax, false)

// ---------- blockers ----------
assert.equal(check({}, { rsi14: 30 }, { daysUntil: 7 }).blockers.earningsSoon, true)
assert.equal(check({}, { rsi14: 30 }, { daysUntil: 7 }).eligible, false, 'earnings within 7 days blocks')
assert.equal(check({}, { rsi14: 30 }, { daysUntil: 8 }).eligible, true)
assert.equal(check({}, { rsi14: 30 }, { daysUntil: -1 }).blockers.earningsSoon, false, 'past earnings do not block')
assert.equal(check({}, { rsi14: 30 }, { daysUntil: 0 }).blockers.earningsSoon, true)
assert.equal(check({ pnl_pct: 20.1 }, { trend: 'UPTREND' }).eligible, false, 'P&L > 20% matches SELL_PARTIAL')
assert.equal(check({ pnl_pct: 20 }, { trend: 'UPTREND' }).eligible, true)
assert.equal(check({}, { trend: 'UPTREND', rsi14: 70.1 }).eligible, false, 'RSI > 70 matches SELL_PARTIAL')
assert.equal(check({ current_price: 121, pnl_pct: 16 }, { trend: 'UPTREND' }).blockers.sellPartialRule, true, 'broke resistance with P&L > 15%')
assert.equal(check({ current_price: 121, pnl_pct: 15 }, { trend: 'UPTREND' }).blockers.sellPartialRule, false)
assert.equal(check({ current_price: 151, pnl_pct: 16 }, { trend: 'UPTREND', resistance: null, bollinger: { upper: null } }).blockers.sellPartialRule, true, '52W high breakout')
assert.equal(check({ current_price: 131, pnl_pct: 16 }, { trend: 'UPTREND', resistance: null }).blockers.sellPartialRule, true, 'BB upper breakout')

// ---------- buying power and null technical ----------
assert.equal(check({}, {}, null, -5).buyingPower, 0)
assert.equal(check({}, {}, null, Number.NaN).buyingPower, 0)
assert.equal(check({}, {}, null, 1234.5).buyingPower, 1234.5)
const empty = evaluateBuyRuleChecklist(holding(), null, null, 100)
assert.equal(empty.eligible, false, 'missing technical is never eligible')

// ---------- action plan row ----------
const result = (action, extra = {}) => ({
  symbol: 'X',
  recommendation: { action, buyConditions: '', sellConditions: '' },
  summary: 's',
  analysedAt: '2026-11-30T14:16:00Z',
  usedPrice: 100,
  ...extra,
})
const eligibleCheck = check({}, { rsi14: 34.9 }, null, 900)
assert.deepEqual(describeMetBuyConditions(eligibleCheck), ['RSI รายวัน 34.9 < 45'])
const row = buildActionRow('X', result('HOLD', { buyRuleCheck: eligibleCheck, holdReason: '  ยังอยู่ใน  downtrend ' }), null, false)
assert.deepEqual(row.holdDespiteBuyRule, { met: ['RSI รายวัน 34.9 < 45'], buyingPower: 900, holdReason: 'ยังอยู่ใน downtrend' })
assert.equal(row.action, 'HOLD', 'the checklist never changes the action')
assert.equal(row.group, 'HOLD')
assert.equal(buildActionRow('X', result('HOLD', { buyRuleCheck: eligibleCheck }), null, false).holdDespiteBuyRule.holdReason, '', 'missing reason shown as missing')
assert.equal(buildActionRow('X', result('BUY', { buyRuleCheck: eligibleCheck }), null, false).holdDespiteBuyRule, null, 'only HOLD')
assert.equal(buildActionRow('X', result('HOLD', { buyRuleCheck: check() }), null, false).holdDespiteBuyRule, null, 'not eligible')
assert.equal(buildActionRow('X', result('HOLD'), null, false).holdDespiteBuyRule, null, 'older results have no checklist')
assert.equal(buildActionRow('X', result('HOLD', { buyRuleCheck: { ...eligibleCheck, eligible: 'true' } }), null, false).holdDespiteBuyRule, null, 'stored JSON must be a real boolean')

// ---------- wiring (static) ----------
const batch = read('lib/portfolio-batch.ts')
const batchWrapper = read('lib/portfolio-batch-v114.ts')
const groq = read('lib/groq.ts')
const groqWrapper = read('lib/groq-v114.ts')
const workspace = read('components/portfolio/DailyActionsWorkspace.tsx')
assert.ok(/"hr":"ถ้า a=HOLD/.test(batch) && /holdReason: obj\.hr \?\? obj\.holdReason/.test(batch), 'batch prompt asks for and parses the HOLD reason')
assert.ok(/holdReason: finalAction === 'HOLD'/.test(batch), 'batch keeps the reason only for a final HOLD')
assert.ok(/"holdReason": "ถ้า action เป็น HOLD/.test(groq) && /holdReason: finalAction === 'HOLD'/.test(groq), 'manual analysis asks for and keeps the HOLD reason')
assert.ok(/buyRuleCheck: evaluateBuyRuleChecklist\(input\.holding, input\.technical, input\.earnings, cashBalance\)/.test(batchWrapper), 'batch wrapper attaches the checklist with the full buying power')
assert.ok(/buyRuleCheck: evaluateBuyRuleChecklist\(holding, technical, earnings, cashBalance\)/.test(groqWrapper), 'manual wrapper attaches the checklist')
assert.ok(!/evaluateBuyRuleChecklist|buyRuleCheck/.test(batch) && !/evaluateBuyRuleChecklist|buyRuleCheck/.test(groq), 'the checklist is not part of the AI prompt')
assert.ok(/Math\.min\(2200, 600 \+ inputs\.length \* 220\)/.test(batch), 'token cap unchanged at 2200')
assert.ok(/\(row\.aiProposedAction === null \|\| row\.aiProposedAction === 'HOLD'\) && \(/.test(workspace), 'no "AI gave no reason" line when a guard turned another AI action into HOLD')
const guardFlip = buildActionRow('X', result('HOLD', { buyRuleCheck: eligibleCheck, decisionTrace: { aiProposedAction: 'BUY', steps: [{ guard: 'BUY_CASH', from: 'BUY', to: 'HOLD', note: '' }] } }), null, false)
assert.equal(guardFlip.aiProposedAction, 'BUY')
assert.equal(guardFlip.holdDespiteBuyRule.holdReason, '', 'no AI reason when the AI did not choose HOLD')
assert.ok(/data-testid="daily-action-buy-rule"/.test(workspace) && /ไม่ใช่คำแนะนำให้ซื้อ/.test(workspace), 'card shows the checklist with a disclaimer')

console.log('buy rule checklist tests passed')

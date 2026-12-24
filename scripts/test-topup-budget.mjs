// v1.43.0: งบเติมเงินรายเดือน — คำนวณงบที่เหลือ, จัดไม้ซื้อ, ลำดับจัดสรร, การอ่านแบบทนพัง และไฟล์ migration
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { bangkokMonthRange, buyAllocationOrder, loadTopupBudget, remainingTopupBudget } from '../lib/topup-budget.ts'
import { buildActionPlan, buildActionRow } from '../lib/action-plan.ts'

const read = file => fs.readFileSync(file, 'utf8')

// ---------- เดือนตามเวลาไทย ----------
assert.deepEqual(bangkokMonthRange(new Date('2026-12-12T03:00:00Z')), {
  start: '2026-11-30T17:00:00.000Z', end: '2026-12-31T17:00:00.000Z', month: '2026-12',
})
// 31 ธ.ค. 17:30 UTC = 1 ม.ค. 00:30 น. เวลาไทย -> เดือนใหม่แล้ว
assert.equal(bangkokMonthRange(new Date('2026-12-31T17:30:00Z')).month, '2027-01')
assert.equal(bangkokMonthRange(new Date('2026-12-31T16:59:59Z')).month, '2026-12', 'ยังเป็นเดือนเดิมก่อนเที่ยงคืนเวลาไทย')

// ---------- งบที่เหลือ ----------
assert.equal(remainingTopupBudget(0, 0), 0)
assert.equal(remainingTopupBudget(300, 0), 300)
assert.equal(remainingTopupBudget(300, 120.5), 179.5)
assert.equal(remainingTopupBudget(300, 450), 0, 'ฝากเกินงบ = เหลือ 0')
assert.equal(remainingTopupBudget(300, null), 0, 'อ่านยอดฝากไม่ได้ = ไม่ใช้งบ')
assert.equal(remainingTopupBudget(-5, 0), 0)
assert.equal(remainingTopupBudget(Number.NaN, 0), 0)

// ---------- อ่านงบแบบทนพัง (ไม่ต่อฐานข้อมูลจริง) ----------
function fakeClient({ settings, deposits }) {
  const calls = []
  const query = (table) => {
    const filters = []
    const builder = {
      select: () => builder,
      eq: (column, value) => { filters.push(['eq', column, value]); return builder },
      gte: (column, value) => { filters.push(['gte', column, value]); return builder },
      lt: (column, value) => { filters.push(['lt', column, value]); return builder },
      maybeSingle: async () => settings,
      then: (resolve, reject) => Promise.resolve(deposits).then(resolve, reject),
    }
    calls.push({ table, filters })
    return builder
  }
  return { client: { from: query }, calls }
}
const now = new Date('2026-12-12T03:00:00Z')
const scope = { userId: 'u1', portfolioId: 'p1' }

let fake = fakeClient({ settings: { data: null, error: { code: '42703', message: 'column does not exist' } }, deposits: { data: [], error: null } })
assert.deepEqual(await loadTopupBudget(fake.client, scope, now), { budget: 0, depositsThisMonth: 0, remaining: 0, month: '2026-12' }, 'ยังไม่รัน migration = งบ 0')
assert.equal(fake.calls.length, 1, 'งบ 0 ไม่ต้องอ่านยอดฝาก')

fake = fakeClient({ settings: { data: { monthly_topup_budget: '300.00' }, error: null }, deposits: { data: [{ amount: '100' }, { amount: 50.25 }], error: null } })
const loaded = await loadTopupBudget(fake.client, scope, now)
assert.deepEqual(loaded, { budget: 300, depositsThisMonth: 150.25, remaining: 149.75, month: '2026-12' })
const depositQuery = fake.calls[1]
assert.equal(depositQuery.table, 'portfolio_capital_movements')
assert.deepEqual(depositQuery.filters, [
  ['eq', 'user_id', 'u1'], ['eq', 'portfolio_id', 'p1'], ['eq', 'movement_type', 'DEPOSIT'],
  ['gte', 'occurred_at', '2026-11-30T17:00:00.000Z'], ['lt', 'occurred_at', '2026-12-31T17:00:00.000Z'],
], 'ยอดฝากจำกัดที่เจ้าของ พอร์ต ประเภท DEPOSIT และเดือนนี้ตามเวลาไทย')

fake = fakeClient({ settings: { data: { monthly_topup_budget: 300 }, error: null }, deposits: { data: null, error: { message: 'boom' } } })
assert.equal((await loadTopupBudget(fake.client, scope, now)).remaining, 0, 'อ่านยอดฝากไม่ได้ = ไม่ใช้งบ')
fake = fakeClient({ settings: { data: { monthly_topup_budget: 300 }, error: null }, deposits: { data: [], error: null } })
assert.equal((await loadTopupBudget(fake.client, { userId: 'u1', portfolioId: null }, now)).remaining, 0, 'โหมด legacy ไม่มีประวัติเติมทุน จึงไม่ใช้งบ')

// ---------- ลำดับจัดสรรเงินให้ BUY ----------
const inp = (symbol, market_value) => ({ holding: { symbol, market_value } })
const order = buyAllocationOrder(
  [inp('ZZZ', 100), inp('HOLDME', 50), inp('BBB', 300), inp('AAA', 300), inp('NOPRICE', null), inp('SMALL', 10)],
  symbol => symbol !== 'HOLDME',
  1000,
).map(i => i.holding.symbol)
assert.deepEqual(order, ['HOLDME', 'SMALL', 'ZZZ', 'AAA', 'BBB', 'NOPRICE'], 'สัดส่วนน้อยก่อน เท่ากันเรียงตามชื่อ ไม่รู้มูลค่าไปท้าย')

// ---------- position sizing กับงบเติม ----------
const sizingSource = read('lib/position-sizing.ts')
  .replace(/^import \{[^}]*\} from '@\/types'\r?\n/m, '')
  .replace("from '@/lib/analysis-execution-guard'", `from '${pathToFileURL(path.resolve('lib/analysis-execution-guard.ts')).href}'`)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'topup-sizing-'))
const tmpFile = path.join(tmpDir, 'position-sizing.ts')
fs.writeFileSync(tmpFile, sizingSource)
const { applyPositionSizing } = await import(pathToFileURL(tmpFile).href)
fs.rmSync(tmpDir, { recursive: true, force: true })

const buy = () => ({
  symbol: 'TEST',
  recommendation: { action: 'BUY', buyConditions: 'buy on dip', sellConditions: '' },
  summary: 's', risksAndOpportunities: { caution: '', opportunity: '' },
  analysedAt: '2026-12-12T01:00:00.000Z', usedPrice: 100,
  decisionTrace: { aiProposedAction: 'BUY', steps: [] },
})
// ถือ 10 หุ้น ราคา 100 -> ไม้ 5% = 0.5 หุ้น = $50, ไม้ 15% = $150
const holding = { symbol: 'TEST', shares: 10, cost_basis: 100, current_price: 100, market_value: 1000, pnl_pct: 0 }
const technical = { rsi14: null, support: null }
const size = (dime, topup, total = 100000) => applyPositionSizing(buy(), holding, technical, dime, total, null, dime, total, topup)

const noBudget = size(20, 0)
assert.equal(noBudget.result.recommendation.action, 'HOLD', 'งบ 0 = พฤติกรรมเดิม: เงินไม่พอ -> HOLD')
assert.equal(noBudget.result.decisionTrace.steps[0].guard, 'BUY_CASH')
assert.match(noBudget.result.decisionTrace.steps[0].note, /^ระบบปรับ BUY เป็น HOLD: เงินสดใน Dime ที่พร้อมใช้ \$20\.00/, 'ข้อความเดิมเมื่อไม่มีงบ')
assert.equal(noBudget.topUpUsed, 0)

const dimeEnough = size(1000, 500)
assert.equal(dimeEnough.result.recommendation.action, 'BUY')
assert.equal(dimeEnough.topUpUsed, 0, 'เงินใน Dime พอ = ไม่ใช้งบ')
assert.equal(dimeEnough.result.sizing.topUpUsd, undefined)

const needsTopup = size(20, 200)
assert.equal(needsTopup.result.recommendation.action, 'BUY', 'Dime ไม่พอแต่รวมงบพอ = ยังเป็น BUY')
assert.equal(needsTopup.result.sizing.pct, 15)
assert.equal(needsTopup.buyCashUsed, 150)
assert.equal(needsTopup.topUpUsed, 130)
assert.equal(needsTopup.result.sizing.topUpUsd, 130)
assert.deepEqual(needsTopup.result.decisionTrace.steps, [], 'ใช้งบเติมไม่ใช่ guard override')
assert.match(needsTopup.result.recommendation.buyConditions, /ต้องเติมเงินเข้า Dime ~\$130\.00 ก่อนซื้อ/)
const row = buildActionRow('TEST', needsTopup.result, '2026-12-12', false, 10)
assert.equal(row.group, 'BUY')
assert.equal(row.topUpUsd, 130)
const planTotals = buildActionPlan({ analyses: { TEST: needsTopup.result, OTHER: dimeEnough.result }, heldShares: { TEST: 10, OTHER: 10 } }).totals
assert.equal(planTotals.buyUsd, 300, 'ยอดซื้อรวมยังนับทุกไม้')
assert.equal(planTotals.topUpUsd, 130, 'ยอดต้องเติมรวมเฉพาะไม้ที่ใช้งบ')
assert.equal(planTotals.sellUsd, 0)

const stillShort = size(10, 20)
assert.equal(stillShort.result.recommendation.action, 'HOLD', 'รวมงบแล้วยังไม่พอ = HOLD')
assert.equal(stillShort.result.decisionTrace.steps[0].guard, 'BUY_CASH')
assert.match(stillShort.result.decisionTrace.steps[0].note, /เงินพร้อมช้อน \$30\.00 \(เงินใน Dime \$10\.00 \+ งบเติมเดือนนี้ที่เหลือ \$20\.00\)/)
const awaitRow = buildActionRow('TEST', stillShort.result, '2026-12-12', false, 10)
assert.equal(awaitRow.group, 'AWAIT_CASH')
assert.equal(awaitRow.awaitCash.availableUsd, 30, 'กลุ่มรอเงินอ่านยอดรวมงบเป็นเงินที่พร้อมใช้')
assert.equal(awaitRow.awaitCash.shortfallUsd, 20)

// เพดาน concentration ยังชนะงบ: พอร์ต 3300 -> 30% = 990 < มูลค่าที่ถือ 1000
const capped = applyPositionSizing(buy(), holding, technical, 10, 3300, null, 10, 3300, 100000)
assert.equal(capped.result.recommendation.action, 'HOLD')
assert.equal(capped.result.decisionTrace.steps[0].guard, 'BUY_CAPACITY')

// ---------- wiring (static) ----------
const batchWrapper = read('lib/portfolio-batch-v114.ts')
assert.match(batchWrapper, /analyzePortfolioBatchBase\(inputs, cashBalance, totalPortfolioValue\)/, 'AI prompt ยังเห็นเฉพาะเงินใน Dime')
assert.match(batchWrapper, /remainingCash = Math\.max\(0, remainingCash - \(sized\.buyCashUsed - sized\.topUpUsed\)\)/)
assert.match(batchWrapper, /remainingTopup = Math\.max\(0, remainingTopup - sized\.topUpUsed\)/, 'งบเติมหักสะสม ไม่นับซ้ำ')
for (const file of ['app/api/cron/daily-analyze/route.ts', 'app/api/cron/premarket-analyze/route.ts']) {
  const source = read(file)
  assert.match(source, /loadTopupBudget\(supabase, \{ userId, portfolioId \}\)/, `${file} อ่านงบของพอร์ตนั้น`)
  assert.match(source, /analyzePortfolioBatch\([^)]*, topup\.remaining, knownPortfolioValue\)/, `${file} ส่งงบที่เหลือ`)
}
const manual = read('app/api/analyze/route.ts')
assert.match(manual, /analyzeHoldingDetailedWithTopup\(\s*topup\.remaining,\s*knownPortfolioValue,\s*holding,/)
assert.match(manual, /input\.topupRemaining\.toFixed\(2\)/, 'แคชผลวิเคราะห์แยกตามงบที่เหลือ')
const groqWrapper = read('lib/groq-v114.ts')
assert.match(groqWrapper, /return analyzeHoldingDetailedWithTopup\(0, null, \.\.\.args\)/, 'จุดเรียกเดิมไม่ใช้งบ')
const settingsRoute = read('app/api/user-settings/route.ts')
assert.match(settingsRoute, /parseSettingAmount\(body\.monthly_topup_budget, 'งบเติมเงินต่อเดือน'\)/)
assert.match(settingsRoute, /monthly_topup_budget:\s+topup\.budget/)

// ---------- migration (static) ----------
const migration = read('supabase/migration_topup_budget_v1.43.0.sql')
assert.match(migration, /^BEGIN;/m)
assert.match(migration, /^COMMIT;/m)
assert.match(migration, /ADD COLUMN IF NOT EXISTS monthly_topup_budget NUMERIC\(15,2\) NOT NULL DEFAULT 0/)
assert.match(migration, /CHECK \(monthly_topup_budget <> 'NaN'::numeric AND monthly_topup_budget >= 0 AND monthly_topup_budget <= 999999999999\.99\)/)
assert.ok(!/\b(GRANT|REVOKE|CREATE POLICY|DROP POLICY|CREATE TABLE|DISABLE ROW LEVEL SECURITY)\b/i.test(migration.replace(/^--.*$/gm, '')), 'ไม่แตะสิทธิ์ policy หรือตาราง')
const rollback = read('supabase/rollback_topup_budget_v1.43.0.sql')
assert.match(rollback, /DROP COLUMN IF EXISTS monthly_topup_budget/)
assert.ok(fs.existsSync('supabase/verify_topup_budget_v1.43.0.sql'))
assert.match(read('supabase/schema.sql'), /monthly_topup_budget NUMERIC\(15,2\) NOT NULL DEFAULT 0/)

console.log('test-topup-budget: ok')

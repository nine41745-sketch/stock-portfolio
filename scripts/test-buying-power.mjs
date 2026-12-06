import assert from 'node:assert/strict'
import fs from 'node:fs'
import { resolveBuyingPower } from '../lib/buying-power.ts'

// v1.41.61: งบซื้อ = เงินสด DIME อย่างเดียว (เงินในธนาคารเป็นเงินนอกพอร์ต ไม่นับเป็นงบซื้อ)
assert.equal(resolveBuyingPower(12.34), 12.34, 'Buying power must equal the DIME cash')
assert.equal(resolveBuyingPower('12.34'), 12.34, 'Numeric strings from the database must be accepted')
assert.equal(resolveBuyingPower(null), 0, 'A missing balance must be zero')
assert.equal(resolveBuyingPower(undefined), 0, 'An undefined balance must be zero')
assert.equal(resolveBuyingPower(Number.NaN), 0, 'NaN must be ignored')
assert.equal(resolveBuyingPower(Infinity), 0, 'Infinity must be ignored')
assert.equal(resolveBuyingPower(-50), 0, 'A negative balance must never fake buying power')
assert.equal(resolveBuyingPower(''), 0, 'Blank strings must be zero')
assert.equal(resolveBuyingPower('abc'), 0, 'Non-numeric strings must be zero')
assert.equal(resolveBuyingPower({}), 0, 'Non-primitive values must be zero')
assert.equal(resolveBuyingPower.length, 1, 'The helper must take only the DIME balance')

// ทุกจุดที่อ่านงบซื้อต้องใช้ helper เดียวกัน และต้องไม่อ่าน cash_balance (กันกลับไปนับเงินธนาคารซ้ำ)
const routes = [
  'app/api/cron/daily-analyze/route.ts',
  'app/api/cron/premarket-analyze/route.ts',
  'app/api/analyze/route.ts',
]
for (const file of routes) {
  const source = fs.readFileSync(file, 'utf8')
  assert.match(source, /from '@\/lib\/buying-power'/, `${file} must import the shared buying power helper`)
  assert.match(source, /\.select\('dime_balance'\)/, `${file} must load the DIME balance`)
  assert.ok(!source.includes('cash_balance'), `${file} must not read the bank balance`)
  assert.match(
    source,
    /const buyingPower = resolveBuyingPower\(\s*\w+\??\.(?:data\??\.)?dime_balance\s*\)/,
    `${file} must derive buying power from the DIME balance through the helper`,
  )
  assert.ok(!/const buyingPower = Number\(/.test(source), `${file} must not bypass the helper`)
}

const sizing = fs.readFileSync('lib/position-sizing.ts', 'utf8')
assert.ok(sizing.includes('เงินสดใน Dime ที่พร้อมใช้'), 'The cash shortfall note must say the balance is the DIME cash')
assert.ok(!sizing.includes('Dime + เงินในธนาคาร'), 'The old DIME + bank wording must be gone')

// v1.41.65: one portfolio total everywhere — holdings + DIME cash; the bank balance is outside the portfolio
const riskRoute = fs.readFileSync('app/api/risk/route.ts', 'utf8')
assert.match(riskRoute, /calculateRiskSnapshot\(holdings, Number\.isFinite\(dimeBalance\) \? dimeBalance : 0\)/, 'Risk must size positions against holdings + DIME')
assert.ok(!/calculateRiskSnapshot\(holdings, cashBalance\)/.test(riskRoute), 'Risk must not use the bank balance')
assert.match(riskRoute, /dime_included_in_risk_total: true/)
const commandRoute = fs.readFileSync('app/api/portfolio-command/route.ts', 'utf8')
assert.match(commandRoute, /const investableTotal = marketValueComplete \? marketValue \+ \(Number\.isFinite\(dimeBalance\) \? Math\.max\(0, dimeBalance\) : 0\) : null/, 'Command Center total must be holdings + DIME')
const performanceRoute = fs.readFileSync('app/api/performance/route.ts', 'utf8')
assert.match(performanceRoute, /Math\.round\(\(performance\.summary\.market_value \+ dimeBalance\) \* 100\) \/ 100/, 'Performance total must be holdings + DIME')
assert.ok(!/market_value \+ cashBalance/.test(performanceRoute), 'Performance must not add the bank balance')
const evaluateRoute = fs.readFileSync('app/api/watchlist/rules/evaluate/route.ts', 'utf8')
assert.match(evaluateRoute, /calculateRiskSnapshot\(holdings, dimeBalance!\)/, 'Rule position weights must match the Risk total')
assert.ok(!/calculateRiskSnapshot\(holdings, cashBalance/.test(evaluateRoute))
const stockCommand = fs.readFileSync('components/portfolio/StockCommandCenter.tsx', 'utf8')
assert.match(stockCommand, /availableCash: data\.dime_balance/, 'Tranche simulation must use the DIME cash')
const opportunityHub = fs.readFileSync('components/portfolio/OpportunityHub.tsx', 'utf8')
assert.ok(!opportunityHub.includes('<option value="CASH_AT_OR_BELOW">'), 'New bank-cash rules can no longer be created')
const dashboardSource = fs.readFileSync('components/portfolio/PortfolioDashboard.tsx', 'utf8')
assert.match(dashboardSource, /\(dimeBalanceUSD \/ \(totalValue \+ dimeBalanceUSD\)\) \* 100/, 'Dashboard cash ratio must use the DIME cash')
assert.match(dashboardSource, /settingsLoaded && \(cashBalanceUSD > 0 \|\| editingCash\) && \(/, 'The retired bank card shows only while a balance remains')
for (const file of ['components/portfolio/RiskDashboard.tsx', 'components/portfolio/PerformanceDashboard.tsx']) {
  assert.ok(fs.readFileSync(file, 'utf8').includes('เงินสด Dime'), `${file} must label the cash as DIME cash`)
}

console.log('PASS buying power uses only the DIME cash in every stock analysis path and portfolio total')

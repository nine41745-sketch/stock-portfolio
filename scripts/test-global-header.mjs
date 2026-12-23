import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const appTabs = read('components/navigation/AppTabs.tsx')
const parts = read('components/navigation/HeaderParts.tsx')
const switcher = read('components/navigation/PortfolioSwitcher.tsx')
const store = read('lib/currency-store.ts')
const dashboard = read('components/portfolio/PortfolioDashboard.tsx')

// Top bar: portfolio selector + age badge on the left, currency toggle in front of add/theme/lock/account on the right
assert.match(appTabs, /<PortfolioSwitcher[\s\S]*leftExtra=\{<InvestingSinceBadge \/>\}[\s\S]*beforeAdd=\{<CurrencyToggle \/>\}/, 'age badge on the left and currency toggle before the add-portfolio button')
assert.ok(switcher.indexOf('{beforeAdd}') < switcher.indexOf('ref={addButtonRef}'), 'currency toggle comes before the add-portfolio button')
assert.ok(switcher.indexOf('{leftExtra}') < switcher.indexOf('{beforeAdd}'), 'left extras render before the right-hand group')

// v1.41.76: market status + version sit at the right of the main tab row; the page-actions bar only shows when a page sends buttons
assert.match(appTabs, /aria-label="เมนูหลัก"[\s\S]*data-testid="app-status-badges"[\s\S]*<MarketStatusBadge \/>[\s\S]*<VersionBadge \/>/, 'status badges share the tab row')
assert.match(appTabs, /id=\{HEADER_ACTIONS_ID\}[^>]*empty:hidden/, 'the page-actions bar hides itself when a page has no actions')
assert.ok(!appTabs.includes('justify-between gap-2 rounded-xl border border-gray-800 bg-gray-900/30'), 'no always-on sub-header row with only badges')
assert.match(parts, /export function HeaderActions/, 'pages can portal their buttons into the sub-header')

// Currency: shared store, persisted, USD-only note for unsupported pages, no formula change
assert.match(store, /localStorage\.setItem\(STORAGE_KEY/, 'currency choice is persisted')
assert.match(parts, /usd-only-note/, 'USD-only note exists for pages without THB support')
// v1.41.79: amount-only THB pages added; portfolio and performance stay THB-capable
assert.match(parts, /THB_PAGES = \['\/dashboard', '\/performance', \.\.\.AMOUNT_ONLY_THB_PAGES\]/, 'portfolio and performance pages are THB-capable')
assert.match(parts, /AMOUNT_ONLY_THB_PAGES = \['\/daily-actions', '\/command-center', '\/transactions', '\/trade-plan', '\/risk'\]/, 'amount-only THB pages are listed explicitly')
assert.ok(parts.includes('thb-amount-only-note') && parts.includes('ราคาหุ้นยังเป็น USD') && parts.includes('ไม่ใช่เรท ณ วันที่ซื้อขายจริง'), 'amount-only pages say amounts are estimates and prices stay USD')
assert.ok(store.includes('export function formatThb(value: number, rate: number)') && store.includes('Math.abs(value * rate)'), 'THB is a display-time conversion of the USD value')
assert.ok(store.includes("currency === 'thb' ? formatThb(value, exchangeRate) : formatUsd(value)"), 'USD display keeps each page formatter')

// v1.41.79: each amount-only page converts money amounts but leaves per-share prices (which match Dime orders) in USD
const pageUi = file => read(`components/portfolio/${file}.tsx`)
const risk = pageUi('RiskDashboard')
assert.ok(risk.includes('const amount = useMoneyFormatter(value => money(value))') && risk.includes('{amount(position.stop_risk_amount)}') && risk.includes('{amount(data.summary.investable_portfolio_value)}'), 'risk amounts follow the currency')
assert.ok(risk.includes("if (position.stop_state === 'VALID') return money(position.stop_loss)"), 'risk stop prices stay USD')
// v1.41.80: the risk page sub-panels follow the currency too; reference/indicative/zone prices stay USD
const allocation = pageUi('AllocationPlanner')
assert.ok(allocation.includes('{amount(row.current_value)}') && allocation.includes('+{amount(item.amount)}') && allocation.includes('${amount(Math.abs(row.gap_amount))}'), 'allocation amounts follow the currency')
const dca = pageUi('SmartDcaPlanner')
assert.ok(dca.includes('{amount(row.amount)} / {amount(row.fee)}') && dca.includes('DIME คงเหลือ {amount(plan.remaining_dime)}') && dca.includes('{money(row.price)}'), 'Smart DCA amounts follow the currency, reference price stays USD')
const dip = pageUi('SmartDipBuying')
assert.ok(dip.includes('{amount(scenario.totalSpendIncludingFees)}') && dip.includes('{amount(leg.estimatedPurchaseAmount)}') && dip.includes('{money(scenario.currentPrice)}') && dip.includes('{money(leg.indicativePrice)}'), 'Smart Dip amounts follow the currency, quote and tranche prices stay USD')
const ledger = pageUi('TransactionLedger')
// v1.42.5: summary totals animate through NumberTicker but still use the currency-aware `amount` formatter
assert.ok(ledger.includes('<NumberTicker value={Number(value)} format={amount} />') &&ledger.includes('{amount(rowValue(item))}') && ledger.includes('{amount(item.fee)}') && ledger.includes('{money(item.price)}'), 'ledger totals/values follow the currency, price per share stays USD')
const tradePlan = pageUi('TradePlanWorkspace')
assert.ok(!tradePlan.includes('{fmtMoney(') && tradePlan.includes('{amount(metrics.risk_amount)}') && tradePlan.includes('{fmtPrice(item.stop_loss)}'), 'trade plan budgets/max loss follow the currency, entry/stop/target stay USD')
const commandCenter = pageUi('InvestmentCommandCenter')
assert.ok(commandCenter.includes("{amount(snapshot.overview.dimeBalance, 'ยังประเมินไม่ได้')}") && commandCenter.includes('เป้า {formatMoney(item.targetPrice)}'), 'Dime cash follows the currency, watchlist prices stay USD')
const daily = pageUi('DailyActionsWorkspace')
assert.ok(daily.includes('≈ {amount(row.usd)}</>') && daily.includes('ขายรวม <span') && daily.includes('{amount(plan.totals.sellUsd)}') && daily.includes('` · ราคา ${fmtUsd(row.price)}`') && !daily.includes('amount(plan.totals.buyUsd)'), 'daily action sell amounts follow the currency, analysis price stays USD (buy cards carry no amount since v1.44.0)')
assert.match(dashboard, /useCurrency\(\)/, 'dashboard reads the shared currency state')
assert.match(dashboard, /const val = currency === 'thb' \? n \* exchangeRate : n/, 'dashboard keeps converting from USD at render time')
assert.ok(!dashboard.includes("setCurrency(e.target.value"), 'bottom currency select is removed from the dashboard')
assert.ok(!dashboard.includes('MarketStatusBadge') && !dashboard.includes('setShowChangelog'), 'market status and version badge live in the shared header, not the dashboard')

// Every page gets the age badge only through the shared header (no duplicates)
for (const dir of fs.readdirSync('app')) {
  const page = `app/${dir}/page.tsx`
  if (fs.existsSync(page)) assert.ok(!read(page).includes('InvestingSinceBadge'), `${page} must not render its own age badge`)
}

// v1.41.76: performance page shows THB with today's rate, clearly marked as an estimate; maths stay in USD
const performanceUi = read('components/portfolio/PerformanceDashboard.tsx')
assert.ok(performanceUi.includes('const money = (value: number | null) => formatMoney(value, currency, exchangeRate)'), 'performance money goes through the shared currency')
assert.ok(performanceUi.includes('Math.abs(value * rate)'), 'THB is a display-time conversion of the USD value')
assert.ok(performanceUi.includes('performance-thb-note') && performanceUi.includes('ไม่ใช่เรท ณ วันที่ซื้อขายจริง'), 'THB numbers are labelled as an estimate at today rate')
// v1.44.10: the accessible name of a button must contain its visible text (WCAG 2.5.3).
assert.ok(/aria-label=\{theme === 'light' \? 'สว่าง · /.test(appTabs) && appTabs.includes(": 'มืด · โหมดปัจจุบัน"), 'the theme button name starts with its visible text')
assert.ok(!commandCenter.includes('aria-label="โหลดข้อมูลพอร์ตที่เลือกใหม่"') && !commandCenter.includes('aria-label="ร้องขอราคา Finnhub แบบจำกัด"'), 'Command Center buttons are named by their visible text')
assert.ok(!/<\/dd>\s*<span/.test(read('components/portfolio/FundamentalsPanel.tsx')), 'definition lists hold only dt and dd')
console.log('PASS global header, sub-header and shared currency')

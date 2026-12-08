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
assert.match(parts, /THB_PAGES = \['\/dashboard', '\/performance'\]/, 'portfolio and performance pages are THB-capable')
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
console.log('PASS global header, sub-header and shared currency')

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

// Sub-header: market status + version on the left, page actions slot on the right, on every page
assert.match(appTabs, /data-testid="app-subheader"[\s\S]*<MarketStatusBadge \/>[\s\S]*<VersionBadge \/>[\s\S]*id=\{HEADER_ACTIONS_ID\}/, 'sub-header holds market status, version badge and the page actions slot')
assert.match(parts, /export function HeaderActions/, 'pages can portal their buttons into the sub-header')

// Currency: shared store, persisted, USD-only note for unsupported pages, no formula change
assert.match(store, /localStorage\.setItem\(STORAGE_KEY/, 'currency choice is persisted')
assert.match(parts, /usd-only-note/, 'USD-only note exists for pages without THB support')
assert.match(parts, /THB_PAGES = \['\/dashboard'\]/, 'only the portfolio page is listed as THB-capable')
assert.match(dashboard, /useCurrency\(\)/, 'dashboard reads the shared currency state')
assert.match(dashboard, /const val = currency === 'thb' \? n \* exchangeRate : n/, 'dashboard keeps converting from USD at render time')
assert.ok(!dashboard.includes("setCurrency(e.target.value"), 'bottom currency select is removed from the dashboard')
assert.ok(!dashboard.includes('MarketStatusBadge') && !dashboard.includes('setShowChangelog'), 'market status and version badge live in the shared header, not the dashboard')

// Every page gets the age badge only through the shared header (no duplicates)
for (const dir of fs.readdirSync('app')) {
  const page = `app/${dir}/page.tsx`
  if (fs.existsSync(page)) assert.ok(!read(page).includes('InvestingSinceBadge'), `${page} must not render its own age badge`)
}
console.log('PASS global header, sub-header and shared currency')

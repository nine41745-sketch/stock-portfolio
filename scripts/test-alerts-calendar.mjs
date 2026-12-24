import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

async function importTsModule(filePath) {
  const source = fs.readFileSync(filePath, 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2020,
      strict: true,
    },
    fileName: filePath,
    reportDiagnostics: true,
  })
  const errors = (compiled.diagnostics ?? []).filter(d => d.category === ts.DiagnosticCategory.Error)
  assert.equal(errors.length, 0, `${filePath} transpile diagnostics: ${errors.map(e => e.messageText).join('; ')}`)
  return import(`data:text/javascript;base64,${Buffer.from(compiled.outputText).toString('base64')}`)
}

const alerts = await importTsModule('lib/alerts.ts')
const calendar = await importTsModule('lib/market-calendar.ts')

const items = alerts.buildAlerts([
  {
    symbol: 'aaa',
    price: 98,
    support: 99,
    importantSupport: 99,
    resistance: 110,
    volumeRatio: 1,
    stopLoss: 100,
    target1: 120,
    target2: 130,
    allTimeHigh: 130,
    earnings: { date: '2026-09-11', daysUntil: 1, hour: 'bmo' },
  },
  {
    symbol: 'bbb',
    price: 121,
    support: 100,
    importantSupport: 118,
    resistance: 120,
    volumeRatio: 1.3,
    stopLoss: 90,
    target1: 115,
    target2: 120,
    allTimeHigh: 121,
    earnings: null,
  },
  {
    symbol: 'ccc',
    price: 101,
    support: 100,
    importantSupport: 100,
    resistance: 110,
    volumeRatio: null,
    stopLoss: 100,
    target1: null,
    target2: null,
    allTimeHigh: 120,
    earnings: null,
  },
])

assert.equal(items[0].severity, 'CRITICAL', 'Critical alerts must sort first')
assert.ok(items.some(item => item.symbol === 'AAA' && item.kind === 'STOP' && item.title === 'ถึง/หลุด Stop'))
assert.ok(items.some(item => item.symbol === 'AAA' && item.kind === 'NEAR_SUPPORT' && item.title === 'หลุดแนวรับ'))
assert.ok(items.some(item => item.symbol === 'AAA' && item.kind === 'EARNINGS' && item.severity === 'WARNING'))
assert.ok(items.some(item => item.symbol === 'BBB' && item.kind === 'TARGET' && item.title === 'ถึง Target 2'))
assert.ok(items.some(item => item.symbol === 'BBB' && item.kind === 'BREAKOUT' && item.title === 'Breakout + Volume'))
assert.ok(items.some(item => item.symbol === 'BBB' && item.kind === 'ATH' && item.title === 'แตะ All-Time High (ATH)'))
assert.ok(items.some(item => item.symbol === 'CCC' && item.kind === 'STOP' && item.title === 'ใกล้ Stop'))
assert.ok(items.some(item => item.symbol === 'CCC' && item.kind === 'NEAR_SUPPORT' && item.title === 'ใกล้แนวรับ'))
assert.ok(items.some(item => item.symbol === 'CCC' && item.kind === 'IMPORTANT_SUPPORT' && item.title === 'ใกล้แนวรับสำคัญ'))
assert.ok(items.some(item => item.symbol === 'AAA' && item.kind === 'IMPORTANT_SUPPORT' && item.title === 'หลุดแนวรับสำคัญ'))

const summary = alerts.summarizeAlerts(items)
assert.equal(summary.total, items.length)
assert.ok(summary.critical >= 2)
assert.ok(summary.warning >= 1)
assert.ok(summary.info >= 2)

const macros = calendar.getMacroEvents('2026-09-10', 40)
assert.ok(macros.some(event => event.type === 'CPI' && event.date === '2026-09-11'))
assert.ok(macros.some(event => event.type === 'FOMC' && event.date === '2026-09-15'))
assert.ok(macros.some(event => event.type === 'CPI' && event.date === '2026-10-14'))
assert.equal(calendar.daysBetween('2026-09-10', '2026-09-11'), 1)

const earningsEvent = calendar.makeEarningsEvent('nvda', { date: '2026-11-18', daysUntil: 20, hour: 'amc' })
assert.equal(earningsEvent.symbol, 'NVDA')
assert.equal(earningsEvent.timing, 'After market close')

for (const path of [
  'lib/alerts.ts',
  'lib/alerts-data.ts',
  'lib/market-calendar.ts',
  'app/api/alerts/route.ts',
  'app/api/calendar/route.ts',
  'app/alerts/page.tsx',
  'app/alerts/error.tsx',
  'app/calendar/page.tsx',
  'app/calendar/error.tsx',
  'components/portfolio/AlertsCenter.tsx',
  'components/portfolio/MarketCalendar.tsx',
]) assert.equal(fs.existsSync(path), true, `${path} is required`)

const dataLoader = fs.readFileSync('lib/alerts-data.ts', 'utf8')
assert.match(dataLoader, /get_decrypted_holdings/, 'Alerts must track real Holdings')
assert.match(dataLoader, /get_decrypted_trade_plans/, 'Alerts must use active Trade Plan levels')
assert.match(dataLoader, /getMultipleQuotes/, 'Alerts must use current prices')
assert.match(dataLoader, /getTechnicalIndicators/, 'Support/Resistance alerts must use technical data')
assert.match(dataLoader, /getUpcomingEarningsStatusForSymbols/, 'Alerts must use the grouped per-symbol earnings lookup')
assert.match(dataLoader, /getMultipleAllTimeHigh/, 'Alerts must load ATH levels with a bounded batch helper')
assert.doesNotMatch(dataLoader, /getUpcomingEarnings\(symbol\)/, 'Alerts must not start its own unbounded earnings calls')
assert.doesNotMatch(dataLoader, /\.insert\(|\.update\(|\.delete\(|\.upsert\(/, 'Alerts/Calendar loader must remain read-only')

const finnhub = fs.readFileSync('lib/finnhub.ts', 'utf8')
assert.match(finnhub, /export async function getUpcomingEarningsForSymbols/, 'Finnhub helper must serve many symbols')
assert.match(finnhub, /for \(let i = 0; i < uniqueSymbols\.length; i \+= CHUNK_SIZE\)/, 'Multi-quote requests must be chunked instead of one unbounded Promise.all')
// v1.44.11: a whole-market request came back incomplete; every request must name its symbol (behaviour: test-earnings-calendar.mjs)
assert.equal((finnhub.match(/calendar\/earnings\?/g) ?? []).length, 1, 'There is one earnings request in the quote library')
assert.match(finnhub, /calendar\/earnings\?from=.*&to=.*&symbol=.*&token=/, 'The earnings request must name a symbol')

const alertsUi = fs.readFileSync('components/portfolio/AlertsCenter.tsx', 'utf8')
assert.match(alertsUi, /🔔 แจ้งเตือน/)
assert.match(alertsUi, /จุดตัดขาดทุน เป้าหมาย แนวรับ Breakout, ATH และวันประกาศงบ/)
assert.match(alertsUi, /value: 'IMPORTANT_SUPPORT'/)
assert.match(alertsUi, /value: 'ATH'/)
assert.match(alertsUi, /Live Alerts/)
assert.match(alertsUi, /ไม่สร้าง BUY\/SELL/)

const calendarUi = fs.readFileSync('components/portfolio/MarketCalendar.tsx', 'utf8')
assert.match(calendarUi, /📅 ปฏิทินตลาด/)
assert.match(calendarUi, /Earnings ของหุ้นที่ติดตาม พร้อม US CPI และ FOMC/)
assert.match(calendarUi, /Source:/)
assert.match(calendarUi, /อ่านอย่างเดียว/)

const nav = fs.readFileSync('components/navigation/AppTabs.tsx', 'utf8')
assert.match(nav, /PLAN_SUBTABS/, 'Alerts and Calendar should remain nested under Plan')
assert.match(nav, /href: '\/alerts'/)
assert.match(nav, /href: '\/calendar'/)
const mainTabsSection = nav.split('const PLAN_SUBTABS')[0]
assert.equal((mainTabsSection.match(/href: '\/(dashboard|scanner|transactions|performance|trade-plan|risk)'/g) ?? []).length, 6, 'Keep six main tabs')

const setup = fs.readFileSync('SETUP.md', 'utf8')
assert.match(setup, /migration_trade_plan_v1\.23\.0\.sql/, 'Setup must identify the latest Production schema migration')
assert.match(setup, /v1\.24\.0.*v1\.25\.0.*no SQL migration/i, 'Setup must document no-SQL releases after Trade Plan')

const versioning = fs.readFileSync('VERSIONING.md', 'utf8')
assert.match(versioning, /package-lock\.json.*track/i, 'Versioning guide must reflect that package-lock.json is tracked')
assert.doesNotMatch(versioning, /ไม่ track package-lock\.json/, 'Versioning guide must not claim the lockfile is untracked')

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
assert.equal(pkg.version, '1.45.4', 'Prepared Release Candidate must expose v1.41.57 metadata')
assert.match(pkg.scripts['test:critical'], /test-alerts-calendar\.mjs/, 'Alerts/Calendar regression must be part of critical build gate')

console.log('✓ Alerts + Calendar regression tests passed')

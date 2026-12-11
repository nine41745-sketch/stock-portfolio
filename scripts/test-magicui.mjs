import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = file => fs.readFileSync(file, 'utf8')

// ---------- scope: copy-in only, no shadcn init ----------
assert.equal(fs.existsSync('components.json'), false, 'shadcn init is not used: no components.json')
assert.equal(fs.existsSync('lib/utils.ts'), false, 'shadcn init is not used: no lib/utils.ts')
const tailwind = read('tailwind.config.ts')
assert.match(tailwind, /darkMode: \['selector', '\[data-theme="dark"\]'\]/, 'dark mode stays on data-theme')
assert.match(tailwind, /plugins: \[\]/, 'no tailwind plugin was added')
const css = read('app/globals.css')
assert.doesNotMatch(css, /@apply border-border|bg-background|--background:/, 'no shadcn theme variables in globals.css')

const pkg = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
assert.equal(pkg.dependencies?.motion, '15.0.2', 'motion is pinned to the reviewed version')
assert.equal(lock.packages?.['node_modules/motion']?.version, '15.0.2')
assert.ok(lock.packages?.['node_modules/motion']?.integrity, 'motion keeps an integrity hash')
for (const name of ['framer-motion', 'clsx', 'tailwind-merge', 'tailwindcss-animate', 'class-variance-authority', 'lucide-react']) {
  assert.equal(pkg.dependencies?.[name], undefined, `${name} is not a direct dependency`)
}
assert.match(pkg.devDependencies?.tailwindcss ?? '', /^\^3\./, 'Tailwind stays on v3')

// ---------- NumberTicker ----------
const ticker = read('components/magicui/NumberTicker.tsx')
assert.match(ticker, /^'use client'/)
assert.match(ticker, /Magic UI NumberTicker \(MIT License/, 'keeps the MIT attribution')
assert.match(ticker, /from 'motion\/react'/)
assert.match(ticker, /useReducedMotion\(\)/, 'respects prefers-reduced-motion')
assert.match(ticker, /if \(reduceMotion\) \{\r?\n\s+motionValue\.jump\(value\)\r?\n\s+spring\.jump\(value\)/, 'reduced motion jumps straight to the value')
assert.match(ticker, /useState\(\(\) => format\(value\)\)/, 'the first render shows the real value')
assert.doesNotMatch(ticker, /startValue|useInView/, 'no count-up from 0 on mount')
assert.match(ticker, /tabular-nums/)

// ---------- CircularProgress ----------
const ring = read('components/magicui/CircularProgress.tsx')
assert.match(ring, /AnimatedCircularProgressBar \(MIT License/)
assert.match(ring, /aria-hidden="true"/, 'decorative: the percentage text carries the meaning')
assert.match(ring, /motion-reduce:transition-none/)
assert.match(ring, /Math\.max\(0, Math\.min\(100, value\)\)/, 'value is clamped to 0-100')
assert.doesNotMatch(ring, /motion\/react|'use client'/, 'the ring needs no client JS of its own')

// ---------- placement ----------
const dashboard = read('components/portfolio/PortfolioDashboard.tsx')
assert.match(dashboard, /import NumberTicker from '@\/components\/magicui\/NumberTicker'/)
for (const v of ['cashBalanceUSD', 'dimeBalanceUSD', 'initialCapital']) {
  assert.ok(dashboard.includes(`<NumberTicker value={${v}} format={n => fmtAmt(n)} />`), `${v} card uses the ticker with the same formatter`)
}
assert.ok(dashboard.includes("<NumberTicker value={realPnl} format={n => `${n >= 0 ? '+' : ''}${fmtAmt(n)}`} />"), 'return card keeps its sign rule')
assert.equal((dashboard.match(/<NumberTicker /g) ?? []).length, 4)

const risk = read('components/portfolio/RiskDashboard.tsx')
assert.match(risk, /import CircularProgress from '@\/components\/magicui\/CircularProgress'/)
assert.ok(risk.includes('<CircularProgress value={data.summary.cash_pct}'))
assert.ok(risk.includes('<CircularProgress value={data.summary.largest_position_pct}'))
assert.ok(risk.includes('{percent(data.summary.cash_pct)}') && risk.includes('{percent(data.summary.largest_position_pct)}'), 'the percentage text stays')

// v1.42.1: Win Rate ring on the performance page
const performance = read('components/portfolio/PerformanceDashboard.tsx')
assert.match(performance, /import CircularProgress from '@\/components\/magicui\/CircularProgress'/)
assert.ok(performance.includes("ring={summary.win_rate_pct === null ? undefined : <CircularProgress value={summary.win_rate_pct} colorClassName={summary.win_rate_pct >= 50 ? 'text-green-400' : 'text-yellow-400'} />}"), 'Win Rate ring is hidden when there is no closed trade')
assert.ok(performance.includes("value={summary.win_rate_pct === null ? '—' : `${summary.win_rate_pct.toFixed(1)}%`}"), 'the Win Rate text stays')
assert.equal((performance.match(/<CircularProgress /g) ?? []).length, 1, 'only the Win Rate card has a ring')
assert.doesNotMatch(performance, /NumberTicker/, 'performance data loads once, so no ticker here')

// v1.42.2: progress ring on daily actions, score ring on discovery
assert.match(ring, /sizeClassName = 'h-10 w-10'/, 'default ring size stays as before')
const daily = read('components/portfolio/DailyActionsWorkspace.tsx')
assert.match(daily, /import CircularProgress from '@\/components\/magicui\/CircularProgress'/)
assert.ok(daily.includes('{running && <CircularProgress value={((running.index - 1) / running.total) * 100} colorClassName="text-white" sizeClassName="h-5 w-5" />}'), 'the ring shows finished stocks / total only while analysing')
assert.ok(daily.includes("{running ? `กำลังวิเคราะห์ ${running.symbol} (${running.index}/${running.total})` : '🔄 วิเคราะห์ใหม่'}"), 'the button text stays')
assert.equal((daily.match(/<CircularProgress /g) ?? []).length, 1)
const discovery = read('components/portfolio/DiscoveryWorkspace.tsx')
assert.match(discovery, /import CircularProgress from '@\/components\/magicui\/CircularProgress'/)
assert.ok(discovery.includes('{item.score !== null && <CircularProgress value={item.score} sizeClassName="h-7 w-7" />}'), 'no ring when the score is not ready')
assert.ok(discovery.includes("<b>{item.score === null ? 'คะแนนไม่พร้อม' : item.score + '/100'}</b>"), 'the score text stays')
assert.equal((discovery.match(/<CircularProgress /g) ?? []).length, 2, 'one ring on the full card and one in the standout strip')

// v1.42.3: the standout section is a compact strip that links to the full card (no stock shown as two full cards)
assert.ok(discovery.includes('<TrendingStrip data={visible.trending}/>'), 'the standout section uses the strip')
assert.ok(discovery.includes('<Results data={visible.trending}') === false, 'the standout section no longer renders full cards')
assert.ok(discovery.includes('<Results data={visible.items}/>'), 'the full survey below still lists every stock')
assert.ok(discovery.includes("id={'discovery-card-' + item.symbol}") && discovery.includes("href={'#discovery-card-' + item.symbol}"), 'each strip item links to its full card')
assert.ok(discovery.includes('<CircularProgress value={item.score} sizeClassName="h-6 w-6" />'), 'the strip ring is smaller than the card ring')
assert.equal((discovery.match(/<Results /g) ?? []).length, 1, 'full cards are rendered only once per stock')

// v1.42.4: AI Track Record rings on the dashboard, target total ring in the allocation planner
assert.match(dashboard, /import CircularProgress from '@\/components\/magicui\/CircularProgress'/)
assert.ok(dashboard.includes('{winRate !== null && <CircularProgress value={winRate} colorClassName={winColor} />}'), 'overall accuracy ring is hidden when there is no win rate')
assert.ok(dashboard.includes('<CircularProgress value={s.winRatePct} colorClassName={c} sizeClassName="h-8 w-8" />'), 'each symbol shows its own accuracy ring')
assert.ok(dashboard.includes("<span className={`text-2xl font-bold ${winColor}`}>{winRate}%</span>"), 'the accuracy text stays')
assert.equal((dashboard.match(/<CircularProgress /g) ?? []).length, 2)
const allocation = read('components/portfolio/AllocationPlanner.tsx')
assert.match(allocation, /import CircularProgress from '@\/components\/magicui\/CircularProgress'/)
assert.ok(allocation.includes("<CircularProgress value={draftSnapshot.target_total_pct} colorClassName={draftSnapshot.targets_valid ? 'text-green-300' : 'text-yellow-300'} sizeClassName=\"h-6 w-6\" />"), 'target total ring follows the same valid/invalid colour as the text')
assert.ok(allocation.includes("{draftSnapshot.target_total_pct.toFixed(2)}%</span>"), 'the target total text stays')
assert.equal((allocation.match(/<CircularProgress /g) ?? []).length, 1)
// v1.42.5: NumberTicker on summary numbers of alerts, trade plan, transactions and market intelligence
const alerts = read('components/portfolio/AlertsCenter.tsx')
assert.match(alerts, /import NumberTicker from '@\/components\/magicui\/NumberTicker'/)
assert.ok(alerts.includes('const formatCount = (n: number) => String(Math.round(n))'), 'counts never show a fraction while moving')
for (const key of ['total', 'critical', 'warning', 'info']) {
  assert.ok(alerts.includes(`<NumberTicker value={data.summary.${key}} format={formatCount} />`), `alerts ${key} count uses the ticker`)
}
assert.equal((alerts.match(/<NumberTicker /g) ?? []).length, 4)
const tradePlanUi = read('components/portfolio/TradePlanWorkspace.tsx')
assert.ok(tradePlanUi.includes('const formatCount = (n: number) => String(Math.round(n))'))
for (const snippet of ['<NumberTicker value={summary.active} format={formatCount} />', '<NumberTicker value={summary.entered} format={formatCount} />', '<NumberTicker value={summary.budget} format={amount} />', '<NumberTicker value={summary.risk} format={amount} />']) {
  assert.ok(tradePlanUi.includes(snippet), `trade plan summary: ${snippet}`)
}
assert.equal((tradePlanUi.match(/<NumberTicker /g) ?? []).length, 4)
assert.match(tradePlanUi, /const amount = useMoneyFormatter\(/, 'trade plan money still follows the header currency')
const ledgerUi = read('components/portfolio/TransactionLedger.tsx')
assert.ok(ledgerUi.includes('<NumberTicker value={Number(value)} format={amount} />'), 'ledger summary totals use the currency-aware formatter')
assert.equal((ledgerUi.match(/<NumberTicker /g) ?? []).length, 1)
// The summaries are 0 until the data arrives: the ticker mounts only after loading, so money never counts up from $0
assert.ok(ledgerUi.includes('{loading ? amount(Number(value)) : <NumberTicker value={Number(value)} format={amount} />}'), 'ledger totals show plain text while loading')
for (const snippet of ['{loading ? formatCount(summary.active) : <NumberTicker', '{loading ? formatCount(summary.entered) : <NumberTicker', '{loading ? amount(summary.budget) : <NumberTicker', '{loading ? amount(summary.risk) : <NumberTicker']) {
  assert.ok(tradePlanUi.includes(snippet), `trade plan shows plain text while loading: ${snippet}`)
}
assert.ok(alerts.includes('if (error || !data) {'), 'alerts render the tickers only after their data has loaded')
const intelligence = read('components/portfolio/MarketIntelligenceWorkspace.tsx')
assert.ok(intelligence.includes("const formatPrice = (n: number) => '$' + n.toFixed(2)"), 'benchmark prices keep 2 decimals in USD')
assert.ok(intelligence.includes("{b.price === null ? 'ไม่มีราคา' : <NumberTicker value={b.price} format={formatPrice} />}"), 'no ticker when the price is missing')
assert.equal((intelligence.match(/<NumberTicker /g) ?? []).length, 1)
assert.ok(intelligence.includes('{data && (') && intelligence.includes('data.benchmarks.map'), 'market summary renders the ticker only after its data has loaded')

// ---------- not touched ----------
for (const file of ['lib/finnhub.ts', 'proxy.ts', 'app/api/risk/route.ts', 'lib/risk.ts', 'app/api/performance/route.ts', 'lib/performance.ts', 'app/api/track-record/route.ts', 'lib/allocation.ts', 'lib/currency-store.ts', 'lib/market-intelligence.ts']) {
  assert.doesNotMatch(read(file), /NumberTicker|CircularProgress|motion\/react/, `${file} is not part of this change`)
}

console.log('✓ Magic UI copy-in (NumberTicker, CircularProgress, reduced motion, no shadcn init) regression tests passed')

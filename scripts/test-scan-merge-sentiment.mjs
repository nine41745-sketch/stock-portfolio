import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const tabs = read('components/navigation/AppTabs.tsx')
const mainTabs = tabs.split('const PLAN_SUBTABS')[0]

// One merged tab; both routes remain reachable; the market-analysis tab leaves the menu
assert.ok(mainTabs.includes("label: 'ค้นหาหุ้น'") && mainTabs.includes("alsoActive: ['/discovery']"), 'single search tab is active on /scanner and /discovery')
assert.ok(!mainTabs.includes("label: 'สแกนหุ้น'") && !mainTabs.includes("label: 'ค้นหาโอกาส'") && !mainTabs.includes("label: 'วิเคราะห์ตลาด'"), 'old tabs are gone from the main menu')
assert.ok(!mainTabs.includes("href: '/discovery'") && !mainTabs.includes("href: '/intelligence'"), 'no separate menu entries for discovery or intelligence')
assert.ok(fs.existsSync('app/discovery/page.tsx') && fs.existsSync('app/intelligence/page.tsx') && fs.existsSync('app/scanner/page.tsx'), 'no route was deleted')

// In-page 2-mode switch on both pages
const modeSwitch = read('components/navigation/ScanModeSwitch.tsx')
assert.ok(modeSwitch.includes("href: '/scanner'") && modeSwitch.includes("href: '/discovery'"), 'switch links the two modes')
assert.ok(read('app/scanner/page.tsx').includes('<ScanModeSwitch />') && read('app/discovery/page.tsx').includes('<ScanModeSwitch />'), 'both pages show the switch')

// Sentiment summary on the daily actions page, read-only, linking to the full page
const card = read('components/portfolio/MarketSentimentSummary.tsx')
assert.ok(read('app/daily-actions/page.tsx').includes('<MarketSentimentSummary />'), 'daily actions shows the sentiment summary')
assert.ok(card.includes("fetch('/api/market-intelligence', { cache: 'no-store' })") && !card.includes("method: 'POST'"), 'summary only reads (no AI brief call)')
assert.ok(card.includes('sentiment.week') && card.includes('sentiment.month') && card.includes('href="/intelligence"'), 'shows 7/30 day scores and links to the full page')
console.log('PASS merged search tab and market sentiment summary')

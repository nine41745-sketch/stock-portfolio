// v1.47.0: warning labels about the business and a sharp 20-session drop. Display only: they never change the advice and are not sent to the AI.
// No network: Finnhub replies are made up. The three real routes are covered in test-earnings-routes.mjs.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { describeFundamentalFlags, DROP_20D_WARN_PCT, evaluateFundamentalFlags } from '../lib/fundamental-flags.ts'
import { buildActionRow } from '../lib/action-plan.ts'

const require = createRequire(import.meta.url)
const read = file => fs.readFileSync(file, 'utf8')
function load(file, overrides = {}, cache = new Map()) {
  const full = path.resolve(file)
  if (cache.has(full)) return cache.get(full).exports
  const loaded = { exports: {} }
  cache.set(full, loaded)
  const source = ts.transpileModule(read(full), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', source)(name => {
    if (name in overrides) return overrides[name]
    if (name.startsWith('@/')) return load(`${name.slice(2)}.ts`, overrides, cache)
    if (name.startsWith('.')) return load(`${path.join(path.dirname(full), name).replace(/\.ts$/, '')}.ts`, overrides, cache)
    return require(name)
  }, loaded, loaded.exports)
  return loaded.exports
}

// ---------- 1. the rules ----------
const good = { grossMarginPct: 40, fcfPerShare: 2, revenueGrowthPct: 10 }
const flags = (metrics = {}, return20dPct = 0, sector = 'Technology') => evaluateFundamentalFlags({ ...good, ...metrics }, { return20dPct }, sector)
const verdict = item => [item.warnings, item.missing]
assert.equal(DROP_20D_WARN_PCT, 20)
assert.deepEqual(verdict(flags()), [[], []])
assert.deepEqual(verdict(flags({ grossMarginPct: -0.1 })), [['GROSS_MARGIN'], []])
assert.deepEqual(verdict(flags({ grossMarginPct: 0, fcfPerShare: 0 })), [[], []], 'zero is not negative')
assert.deepEqual(verdict(flags({ fcfPerShare: -0.01 })), [['FREE_CASH_FLOW'], []])
assert.deepEqual(verdict(flags({}, -20)), [[], []], 'more than 20%, not exactly 20%')
assert.deepEqual(verdict(flags({}, -20.1)), [['DROP_20D'], []])
assert.deepEqual(verdict(flags({ grossMarginPct: -72, fcfPerShare: -1.2 }, -30)), [['GROSS_MARGIN', 'FREE_CASH_FLOW', 'DROP_20D'], []])

// missing is said to be missing, never "fine"
for (const nothing of [null, undefined]) {
  assert.deepEqual(verdict(evaluateFundamentalFlags(nothing, nothing, 'Technology')), [[], ['GROSS_MARGIN', 'FREE_CASH_FLOW', 'DROP_20D']])
}
for (const bad of [null, undefined, Number.NaN, Infinity, '-5']) {
  assert.deepEqual(verdict(evaluateFundamentalFlags({ grossMarginPct: bad, fcfPerShare: bad, revenueGrowthPct: bad }, { return20dPct: bad }, 'Technology')), [[], ['GROSS_MARGIN', 'FREE_CASH_FLOW', 'DROP_20D']])
}

// financial companies: cash flow and gross margin say nothing about them, the price drop still counts
for (const sector of ['การเงิน (Fintech)', 'Financial Services']) {
  const bank = flags({ grossMarginPct: null, fcfPerShare: -8.1 }, -25, sector)
  assert.deepEqual([bank.financial, ...verdict(bank)], [true, ['DROP_20D'], []], sector)
  assert.deepEqual(verdict(flags({ grossMarginPct: -5 }, 0, sector)), [[], []])
}
// a company whose sector is not known may be a bank, so its cash flow is not judged
for (const sector of ['', null, undefined]) assert.deepEqual(verdict(evaluateFundamentalFlags({ ...good, fcfPerShare: -1 }, { return20dPct: 0 }, sector)), [[], ['FREE_CASH_FLOW']])

// ---------- 2. the words ----------
const words = describeFundamentalFlags(flags({ grossMarginPct: -72, fcfPerShare: -1.2, revenueGrowthPct: 319.91 }, -30.4))
assert.deepEqual(words.badges, ['มาร์จินขั้นต้นติดลบ', 'กระแสเงินสดอิสระติดลบ', 'ราคาลง 30.4% ใน 20 วันทำการ'])
assert.ok(words.lines.some(line => line.includes('-72.0%')) && words.lines.some(line => line.includes('รายได้') && line.includes('+319.9%')))
const nothingKnown = describeFundamentalFlags(evaluateFundamentalFlags(null, null, 'Technology'))
assert.deepEqual(nothingKnown.badges, [])
assert.ok(nothingKnown.lines.includes('ไม่มีข้อมูล: มาร์จินขั้นต้น, กระแสเงินสดอิสระ, ราคาย้อนหลัง 20 วันทำการ'))
const bankWords = describeFundamentalFlags(flags({ revenueGrowthPct: 205 }, 0, 'Financial Services')).lines.join('\n')
assert.ok(bankWords.includes('ธุรกิจการเงิน') && !bankWords.includes('รายได้'), 'provider revenue growth of a bank is not shown')
assert.ok(!/ปกติ|ปลอดภัย|แข็งแรง/.test(JSON.stringify([words, nothingKnown, describeFundamentalFlags(flags())])), 'no warning is never called safe')

// ---------- 3. Finnhub fields: same request, right fields ----------
process.env.FINNHUB_API_KEY = 'fake'
const realFetch = globalThis.fetch
try {
  const asked = []
  let metric = {}
  globalThis.fetch = async input => {
    const url = new URL(String(input))
    asked.push(url.pathname.replace('/api/v1/', ''))
    return { ok: true, status: 200, headers: new Headers(), json: async () => url.pathname.endsWith('/quote') ? { c: 100, dp: 1 } : { metric } }
  }
  const finnhub = load('lib/finnhub.ts')
  // cashFlowPerShareQuarterly is free cash flow of the last 12 months per share (checked against SEC filings);
  // cashFlowPerShareTTM and pfcfShareTTM had the wrong sign for real companies and must not be used
  metric = { grossMarginTTM: 61.94, cashFlowPerShareQuarterly: -9.4974, cashFlowPerShareTTM: 5.56, pfcfShareTTM: 44.45, revenueGrowthTTMYoy: 27.52 }
  assert.deepEqual((await finnhub.getMultipleQuotesWithMetrics(['AAA'])).AAA.fundamentals, { grossMarginPct: 61.94, fcfPerShare: -9.4974, revenueGrowthPct: 27.52 })
  assert.deepEqual(asked.sort(), ['quote', 'stock/metric'], 'no extra request')
  metric = { cashFlowPerShareTTM: 5.56, pfcfShareTTM: 44.45, grossMarginTTM: 'n/a' }
  assert.deepEqual((await finnhub.getMultipleQuotesWithMetrics(['BBB'])).BBB.fundamentals, { grossMarginPct: null, fcfPerShare: null, revenueGrowthPct: null })
} finally { globalThis.fetch = realFetch }

// ---------- 4. the card row ----------
const saved = flags({ fcfPerShare: -1 })
const result = extra => ({ symbol: 'X', recommendation: { action: 'BUY', buyConditions: '', sellConditions: '' }, summary: 's', analysedAt: '2026-12-28T06:15:00Z', usedPrice: 100, ...extra })
const row = buildActionRow('X', result({ fundamentalFlags: saved }), null, false)
const plain = buildActionRow('X', result(), null, false)
assert.deepEqual(row.fundamentalFlags, saved)
assert.equal(plain.fundamentalFlags, null, 'older results show nothing')
assert.deepEqual({ ...row, fundamentalFlags: null }, plain, 'the label changes nothing else on the card')
assert.equal(buildActionRow('X', result({ fundamentalFlags: { warnings: 'x' } }), null, false).fundamentalFlags, null)

// ---------- 5. not part of the prompts, shown on both screens ----------
for (const file of ['lib/groq.ts', 'lib/portfolio-batch.ts']) {
  assert.ok(!/fundamentalFlags|\bfundamentals\b(?=[?.])|fcfPerShare|grossMargin|return20dPct/.test(read(file)), `${file} does not see the values`)
}
for (const file of ['components/portfolio/DailyActionsWorkspace.tsx', 'components/portfolio/PortfolioDashboard.tsx']) assert.ok(read(file).includes('<FundamentalFlagNote'), file)
assert.equal(read('components/portfolio/DailyActionsWorkspace.tsx').split('<FundamentalFlagBadges').length - 1, 2, 'on cards and on hold rows')
assert.match(read('components/portfolio/FundamentalFlags.tsx'), /ไม่ได้เปลี่ยนคำแนะนำ/)

console.log('✓ Fundamental flag tests passed')

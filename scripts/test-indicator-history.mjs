// v1.47.4: EMA200 needs more than one year of daily bars. With 252 bars the average is seeded from the first
// 200 and updated only 52 times, so it stayed -8.1% to +14.5% away from the settled value (39 real symbols, median 2%).
// The indicator module is loaded as it is; only the two price providers are replaced.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { EMA } = require('technicalindicators')

function load(file, overrides, cache = new Map()) {
  file = path.resolve(file)
  if (cache.has(file)) return cache.get(file).exports
  const loadedModule = { exports: {} }
  cache.set(file, loadedModule)
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const localRequire = name => {
    if (name in overrides) return overrides[name]
    if (name.startsWith('@/')) {
      const local = name.slice(2)
      return load(path.extname(local) ? local : local + '.ts', overrides, cache)
    }
    return require(name)
  }
  new Function('require', 'module', 'exports', source)(localRequire, loadedModule, loadedModule.exports)
  return loadedModule.exports
}

// Ten years of weekdays ending yesterday, with long swings so that a short window gives a visibly different EMA200.
const DAY = 24 * 60 * 60 * 1000
const history = []
for (let time = Date.now() - 3650 * DAY, index = 0; time < Date.now() - DAY; time += DAY) {
  const date = new Date(time)
  if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue
  const close = 200 + 60 * Math.sin(index / 170) + 5 * Math.sin(index / 9)
  history.push({ date, close, high: close + 2, low: close - 2, volume: 1000 + (index % 7) * 10 })
  index++
}

const settledEma = period => EMA.calculate({ period, values: history.map(bar => bar.close) }).at(-1)
const offPct = (value, settled) => Math.abs((value - settled) / settled) * 100
const year = history.slice(-252)
const expectedWeek52 = {
  high: Math.round(Math.max(...year.map(bar => bar.high)) * 100) / 100,
  low: Math.round(Math.min(...year.map(bar => bar.low)) * 100) / 100,
}

function loadIndicators(yahooRows) {
  return load('lib/indicators.ts', {
    'yahoo-finance2': class {
      async chart(_symbol, { period1, interval }) {
        const rows = yahooRows.filter(bar => bar.date >= period1)
        return { quotes: interval === '1wk' ? rows.filter((_, index) => index % 5 === 0) : rows }
      }
    },
  })
}

test('the guard series really separates a one-year EMA200 from the settled one', () => {
  const short = EMA.calculate({ period: 200, values: year.map(bar => bar.close) }).at(-1)
  assert(offPct(short, settledEma(200)) > 1, 'otherwise the tests below prove nothing')
})

test('EMA200 from Yahoo history is within 0.1% of the settled value', async () => {
  const result = await loadIndicators(history).getTechnicalIndicators('SYNTH')
  assert.equal(result.dataSource, 'Yahoo Finance')
  assert(offPct(result.ema200, settledEma(200)) < 0.1, `ema200 ${result.ema200} vs settled ${settledEma(200).toFixed(2)}`)
  assert(offPct(result.ema100, settledEma(100)) < 0.1)
})

test('the 52-week range still covers only the last 252 daily bars', async () => {
  const result = await loadIndicators(history).getTechnicalIndicators('SYNTH')
  assert.equal(result.week52High, expectedWeek52.high)
  assert.equal(result.week52Low, expectedWeek52.low)
})

test('the Stooq fallback keeps the same amount of history', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response('Date,Open,High,Low,Close,Volume\n' + history
    .map(bar => [bar.date.toISOString().slice(0, 10), bar.close, bar.high, bar.low, bar.close, bar.volume].join(','))
    .join('\n'))
  try {
    const result = await loadIndicators([]).getTechnicalIndicators('SYNTH')
    assert.equal(result.dataSource, 'Stooq')
    assert(offPct(result.ema200, settledEma(200)) < 0.1, `ema200 ${result.ema200} vs settled ${settledEma(200).toFixed(2)}`)
    assert.equal(result.week52High, expectedWeek52.high)
  } finally {
    globalThis.fetch = original
  }
})

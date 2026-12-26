// v1.46.2: which company headlines reach the AI. All headlines here are made up; nothing is requested from a provider.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const source = ts.transpileModule(fs.readFileSync('lib/news-relevance.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText
const { isNewsRelevantToTarget: relevant, selectRelevantNews: select } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)

// --- 1. company names of the four stocks that used to let every headline through ---
for (const [symbol, byName, byTicker] of [
  ['EOSE', 'Eos Energy expands battery production', 'Why EOSE moved today'],
  ['RKLB', "Rocket Lab's next launch gets a date", 'RKLB: what to watch'],
  ['VRT', 'Vertiv opens a cooling plant', 'Analyst note on VRT'],
  ['WDC', 'Western Digital reports results', 'WDC and storage demand'],
]) {
  assert.equal(relevant(byName, symbol), true, `${symbol} by company name`)
  assert.equal(relevant(byTicker, symbol), true, `${symbol} by ticker`)
  assert.equal(relevant('Five stocks to watch this week', symbol), false, `${symbol}: a headline about something else`)
}
assert.equal(relevant('Vertical farming startup raises money', 'VRT'), false, 'part of another word is not a match')
assert.equal(relevant('A newly listed company reports earnings', 'NEWX'), true, 'a stock without a known name still accepts every headline')

// --- 2. all headlines are read, newest first, at most two ---
const item = (headline, datetime, more = {}) => ({ headline, datetime, source: 'S', url: 'https://example.com/' + datetime, ...more })
const titles = list => list.map(news => news.headline)
const filler = Array.from({ length: 30 }, (_, index) => item(`Five stocks to watch, part ${index}`, 5000 + index))
assert.deepEqual(titles(select([...filler, item('Vertiv old', 100), item('Vertiv new', 300), item('Vertiv middle', 200)], 'VRT')), ['Vertiv new', 'Vertiv middle'], 'relevant headlines after the first 8 are found and the newest come first')
assert.deepEqual(select([item('Vertiv only', 7)], 'VRT'), [{ symbol: 'VRT', headline: 'Vertiv only', source: 'S', datetime: 7, url: 'https://example.com/7' }])

// --- 3. the same headline counts once, and the newest copy is kept ---
const copies = [item('Vertiv Wins Order', 100, { source: 'A' }), item('Vertiv wins order!', 300, { source: 'B' }), item('  vertiv  wins order', 200, { source: 'C' }), item('Vertiv names a new CFO', 50)]
assert.deepEqual(select(copies, 'VRT').map(news => [news.source, news.datetime]), [['B', 300], ['S', 50]], 'copies do not take the second place')
assert.deepEqual(titles(select([item('Vertiv sales up 5%', 2), item('Vertiv sales up 6%', 1)], 'VRT')), ['Vertiv sales up 5%', 'Vertiv sales up 6%'], 'different numbers are different news')
assert.deepEqual(titles(select([item('บริษัทประกาศงบ', 2), item('บริษัทเปลี่ยนผู้บริหาร', 1)], 'NEWX')), ['บริษัทประกาศงบ', 'บริษัทเปลี่ยนผู้บริหาร'], 'headlines in other scripts are compared too')

// --- 4. bad provider data ---
for (const bad of [null, undefined, {}, { error: 'limit' }, 'text', []]) assert.deepEqual(select(bad, 'VRT'), [])
assert.deepEqual(
  select([null, 'Vertiv', { datetime: 9 }, item('   ', 9), item(12, 9), { headline: 'Vertiv without a time' }, item('Vertiv dated', 1)], 'VRT'),
  [item('Vertiv dated', 1), { headline: 'Vertiv without a time', datetime: 0, source: '', url: '' }].map(news => ({ symbol: 'VRT', ...news })),
  'broken rows are skipped and a headline without a time comes last',
)
const input = [item('Vertiv a', 1), item('Vertiv b', 2)]
select(input, 'VRT')
assert.deepEqual(titles(input), ['Vertiv a', 'Vertiv b'], 'the provider list is not reordered')

console.log('✓ News selection tests passed')

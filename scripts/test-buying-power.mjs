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

console.log('PASS buying power uses only the DIME cash in every stock analysis path')

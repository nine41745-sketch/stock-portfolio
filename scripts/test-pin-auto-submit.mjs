// v1.43.1: หน้าใส่ PIN ส่งตรวจเองเมื่อพิมพ์ครบ 6 หลัก โดยไม่ลด gate ฝั่งเซิร์ฟเวอร์
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PIN_LENGTH, shouldAutoSubmitPin } from '../lib/pin-auto-submit.ts'

assert.equal(PIN_LENGTH, 6)
assert.equal(shouldAutoSubmitPin('123456', false), true, 'a full 6-digit PIN is sent at once')
assert.equal(shouldAutoSubmitPin('123456', true), false, 'never sent again while a check is in flight')
for (const pin of ['', '1', '12345', '1234567', '12345a', '١٢٣٤٥٦', ' 12345']) {
  assert.equal(shouldAutoSubmitPin(pin, false), false, `"${pin}" is not sent`)
}
assert.equal(shouldAutoSubmitPin(undefined, false), false)

// server format and lockout stay as they were
const pinLib = fs.readFileSync('lib/pin.ts', 'utf8')
assert.ok(pinLib.includes("/^\\d{6}$/.test(pin)"), 'server still validates a 6-digit PIN')
const verify = fs.readFileSync('app/api/pin/verify/route.ts', 'utf8')
assert.match(verify, /record_pin_attempt/, 'verify still records attempts atomically')
assert.match(verify, /429/, 'verify still answers 429 when locked')

const gate = fs.readFileSync('components/auth/PinGate.tsx', 'utf8').replace(/\r\n/g, '\n')
const enterForm = gate.slice(gate.indexOf('function EnterPinForm'))
assert.ok(enterForm.includes('function handlePinChange(value: string)'), 'typing goes through handlePinChange')
assert.ok(enterForm.includes('if (shouldAutoSubmitPin(value, submittingRef.current)) void submitPin(value)'), 'auto-submit checks the in-flight guard')
assert.ok(enterForm.includes('<PinInput value={pin} onChange={handlePinChange} autoFocus readOnly={loading} />'), 'the PIN box is read-only while checking')
assert.ok(enterForm.includes('void submitPin(pin)'), 'the unlock button still submits')
assert.ok(enterForm.includes('if (submittingRef.current) return\n    submittingRef.current = true'), 'double-submit guard is kept')
assert.ok(enterForm.includes("setError(data.error ?? 'PIN ไม่ถูกต้อง')\n        setPin('')"), 'a wrong PIN keeps the same error and clears the box')
assert.ok(enterForm.includes('if (res.status === 429 && data.lockedUntil)'), 'server lockout still switches to the locked screen')
assert.ok(!/useEffect\([^)]*submitPin/s.test(enterForm), 'auto-submit is not driven by an effect (no repeat on re-render)')
// the set-PIN form must not auto-submit
const setForm = gate.slice(gate.indexOf('function SetPinForm'), gate.indexOf('function EnterPinForm'))
assert.ok(!setForm.includes('shouldAutoSubmitPin'), 'setting a new PIN still needs the button')

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
assert.match(pkg.scripts['test:critical'], /test-pin-auto-submit\.mjs/)
console.log('PASS PIN auto-submit')

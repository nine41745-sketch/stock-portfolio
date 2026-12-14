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
assert.ok(enterForm.includes('<PinInput value={pin} onChange={handlePinChange} autoFocus readOnly={loading} invalid={invalid} shakeKey={shakeKey} />'), 'the PIN box is read-only while checking')
assert.ok(enterForm.includes('void submitPin(pin)'), 'pressing Enter still submits the form')
assert.ok(enterForm.includes('if (submittingRef.current) return\n    submittingRef.current = true'), 'double-submit guard is kept')
assert.ok(enterForm.includes("setError(data.error ?? 'PIN ไม่ถูกต้อง')\n        setPin('')"), 'a wrong PIN keeps the same error and clears the box')
assert.ok(enterForm.includes('if (res.status === 429 && data.lockedUntil)'), 'server lockout still switches to the locked screen')
assert.ok(!/useEffect\([^)]*submitPin/s.test(enterForm), 'auto-submit is not driven by an effect (no repeat on re-render)')
// the set-PIN form must not auto-submit
const setForm = gate.slice(gate.indexOf('function SetPinForm'), gate.indexOf('function EnterPinForm'))
assert.ok(!setForm.includes('shouldAutoSubmitPin'), 'setting a new PIN still needs the button')

// v1.43.5: 6 separate boxes drawn over ONE real input, so typing, Backspace and pasting stay native
const pinInput = gate.slice(gate.indexOf('function PinInput'), gate.indexOf('function SetPinForm'))
assert.equal((pinInput.match(/<input\b/g) ?? []).length, 1, 'the boxes are drawn over a single real input')
assert.ok(pinInput.includes('inputMode="numeric"') && pinInput.includes('maxLength={PIN_LENGTH}'), 'numeric keypad and 6-digit cap are kept')
assert.ok(pinInput.includes("onChange(e.target.value.replace(/\\D/g, '').slice(0, 6))"), 'pasted or typed text is still reduced to 6 digits')
assert.ok(pinInput.includes('Array.from({ length: PIN_LENGTH }') && pinInput.includes('data-testid="pin-boxes"'), 'six boxes are shown')
assert.ok(pinInput.includes("if (readOnly) inputRef.current?.blur()") && pinInput.includes('else if (autoFocus) inputRef.current?.focus()'), 'the box is blurred while checking and refocused after a wrong PIN')
assert.ok(pinInput.includes("invalid ? 'pin-shake' : ''") && pinInput.includes('key={shakeKey}'), 'a wrong PIN turns the boxes red and shakes them each time')
assert.ok(!/<button[^>]*type="submit"/.test(enterForm), 'the enter form has no big submit button any more')
assert.ok(enterForm.includes('data-testid="pin-checking"') && enterForm.includes('กำลังตรวจสอบ...'), 'a small checking status replaces the button')
assert.ok(enterForm.includes("setPin('')\n        setShakeKey(k => k + 1)"), 'a wrong PIN clears the boxes and replays the shake')
assert.ok(setForm.includes('type="submit"'), 'setting a new PIN still has its button')
assert.ok(gate.includes('data-testid="pin-card-footer"') && gate.includes('data-testid="pin-account-email"'), 'email and logout sit in the card footer')
const css = fs.readFileSync('app/globals.css', 'utf8')
assert.ok(css.includes('@keyframes pin-shake') && /prefers-reduced-motion: reduce\) \{ \.pin-shake \{ animation: none; \} \}/.test(css), 'the shake respects reduced motion')
const pinPage = fs.readFileSync('app/pin/page.tsx', 'utf8')
assert.ok(!pinPage.includes('📈') && pinPage.includes('data-testid="pin-brand-icon"') && pinPage.includes('<svg'), 'the header uses a vector icon, not an emoji')
// the PIN screen stays dark in the light theme: no classes that globals.css remaps for light mode
for (const file of [gate.slice(gate.indexOf('export function PinCard')), pinPage]) {
  assert.ok(!/\b(text-white|text-gray-\d+|bg-gray-\d+|border-gray-\d+|text-red-400|text-blue-400)\b/.test(file), 'PIN screen uses slate colours the light theme does not remap')
}

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
assert.match(pkg.scripts['test:critical'], /test-pin-auto-submit\.mjs/)
console.log('PASS PIN auto-submit')

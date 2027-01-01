// v1.47.7: each PIN try is counted before the PIN is checked, so requests sent together cannot check more than 5 PINs.
// Runs the real routes and the real lib/pin.ts. The database is a model of record_pin_attempt (migration_pin_security.sql),
// which locks the row, so calls for one user run one after another.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
process.env.PIN_PEPPER = 'ci-placeholder-pin-pepper-at-least-32-characters'
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const inMinutes = minutes => new Date(Date.now() + minutes * 60_000).toISOString()

function load(file, mocks = {}) {
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', js)(name => {
    if (mocks[name]) return mocks[name]
    if (name.startsWith('@/')) return load(path.resolve(`${name.slice(2)}.ts`), mocks)
    return require(name)
  }, loaded, loaded.exports)
  return loaded.exports
}
const pinLib = load('lib/pin.ts')
const RIGHT = '424242'
const credential = await pinLib.hashPin(RIGHT)

async function send(route, pins, { failed = 0, lockedUntil = null, rpc } = {}) {
  const row = { pin_hash: credential.hash, pin_salt: credential.salt, failed_attempts: failed, locked_until: lockedUntil }
  let checked = 0, unlocked = 0
  const record = success => {
    const before = row.locked_until && Date.parse(row.locked_until) <= Date.now() ? 0 : row.failed_attempts
    row.failed_attempts = success ? 0 : before + 1
    row.locked_until = row.failed_attempts >= 5 ? inMinutes(5) : null
    return { data: [{ failed_attempts: row.failed_attempts, locked_until: row.locked_until }], error: null }
  }
  const query = {
    select: () => query, eq: () => query,
    maybeSingle: async () => { await wait(3); return { data: { ...row }, error: null } },
    update: values => ({ eq: async () => { Object.assign(row, values); return { error: null } } }),
  }
  const service = {
    from: () => query,
    rpc: async (name, args) => {
      assert.deepEqual([name, args.p_user_id], ['record_pin_attempt', 'u1'])
      await wait(1)
      return rpc?.(args.p_success) ?? record(args.p_success)
    },
  }
  const { POST } = load(`app/api/pin/${route}/route.ts`, {
    '@/lib/supabase/server': {
      createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }), getSession: async () => ({ data: { session: null } }) } }),
      createServiceClient: async () => service,
    },
    '@/lib/pin': { ...pinLib, verifyPin: (...args) => { checked++; return pinLib.verifyPin(...args) } },
    '@/lib/pin-session': { setPinUnlockCookies: async () => { unlocked++ }, getSupabaseSessionId: () => null },
  })
  const body = pin => (route === 'verify' ? { pin } : { currentPin: pin, newPin: '111111', confirmNewPin: '111111' })
  const responses = await Promise.all(pins.map(pin => POST({ json: async () => body(pin) })))
  const statuses = responses.map(response => response.status)
  return { row, checked, unlocked, statuses, count: status => statuses.filter(item => item === status).length, bodies: await Promise.all(responses.map(response => response.json())) }
}
const wrongPins = count => Array.from({ length: count }, (_, i) => String(100000 + i))

for (const route of ['verify', 'change']) {
  const changed = result => result.row.pin_hash !== credential.hash
  const accepted = result => (route === 'verify' ? result.unlocked : Number(changed(result)))

  // --- sent together ---
  const burst = await send(route, wrongPins(30))
  assert.equal(burst.checked, 5, `${route}: 30 tries at once check 5 PINs`)
  assert.deepEqual([burst.count(401), burst.count(429)], [4, 26])
  assert.ok(Date.parse(burst.row.locked_until) > Date.now(), `${route}: locked afterwards`)
  const hidden = await send(route, [...wrongPins(29), RIGHT])
  assert.deepEqual([hidden.checked, hidden.count(200), accepted(hidden)], [5, 0, 0], `${route}: the right PIN as try 30 is not accepted`)
  assert.ok(Date.parse(hidden.row.locked_until) > Date.now(), `${route}: and does not clear the lock`)
  const nearLimit = await send(route, wrongPins(10), { failed: 3 })
  assert.equal(nearLimit.checked, 2, `${route}: earlier wrong tries count`)

  // --- one at a time: as before ---
  const right = await send(route, [RIGHT], { failed: 4 })
  assert.deepEqual([right.statuses, right.row.failed_attempts, right.row.locked_until, accepted(right)], [[200], 0, null, 1], `${route}: right on the fifth try`)
  const first = await send(route, ['000000'])
  assert.deepEqual([first.statuses, first.row.failed_attempts, first.row.locked_until], [[401], 1, null])
  const fifth = await send(route, ['000000'], { failed: 4 })
  assert.deepEqual([fifth.statuses, fifth.row.failed_attempts], [[429], 5])
  const afterLock = await send(route, ['000000'], { failed: 5, lockedUntil: inMinutes(-1) })
  assert.deepEqual([afterLock.statuses, afterLock.row.failed_attempts], [[401], 1], `${route}: counting starts again after the lock ends`)
  const whileLocked = await send(route, [RIGHT], { failed: 5, lockedUntil: inMinutes(1) })
  assert.deepEqual([whileLocked.statuses, whileLocked.checked, whileLocked.row.failed_attempts], [[429], 0, 5], `${route}: nothing is checked or counted while locked`)

  // --- when the count is not known, nothing is checked ---
  for (const [name, answer] of [['error', { data: null, error: { message: 'x' } }], ['no row', { data: [], error: null }], ['no count', { data: [{ failed_attempts: null, locked_until: null }], error: null }]]) {
    const unknown = await send(route, [RIGHT], { rpc: () => answer })
    assert.deepEqual([unknown.statuses, unknown.checked, accepted(unknown)], [[500], 0, 0], `${route}: ${name}`)
  }
  const notCleared = await send(route, [RIGHT], { rpc: success => (success ? { data: null, error: { message: 'x' } } : undefined) })
  assert.deepEqual([notCleared.statuses, accepted(notCleared)], [[500], 0], `${route}: not accepted when the count cannot be cleared`)
}

// the screen still gets the end of the lock to count down to
const locked = await send('verify', wrongPins(8))
for (const [i, status] of locked.statuses.entries()) if (status === 429) assert.ok(Date.parse(locked.bodies[i].lockedUntil) > Date.now() && locked.bodies[i].error.includes('ผิดครบ 5 ครั้ง'))

// the limit in the code must match the limit in the database function
const sql = fs.readFileSync('supabase/migration_pin_security.sql', 'utf8')
assert.ok(sql.includes(`WHEN v_new_failed >= ${load('lib/pin-attempt.ts').MAX_PIN_ATTEMPTS} THEN NOW() + INTERVAL '5 minutes'`))
assert.match(JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts['test:critical'], /test-pin-attempts\.mjs/)
console.log('PASS PIN attempts')

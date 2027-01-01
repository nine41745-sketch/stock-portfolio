// v1.46.1: ถาม PIN ใหม่เมื่อไม่ใช้งาน 15 นาที (เซิร์ฟเวอร์บังคับ) หรือปิดแท็บของแอปครบทุกแท็บ (หน้าจอตรวจตอนเปิดใหม่)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const { NextRequest, NextResponse } = require('next/server')
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

function load(file, mocks = {}, globals = {}) {
  const js = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const mod = { exports: {} }
  const need = name => {
    if (name in mocks) return mocks[name]
    if (name === 'next/server') return { NextRequest, NextResponse }
    if (name === 'crypto') return require('node:crypto')
    throw new Error(`${file}: unmocked import ${name}`)
  }
  new Function('require', 'module', 'exports', ...Object.keys(globals), js)(need, mod, mod.exports, ...Object.values(globals))
  return mod.exports
}

process.env.PIN_SESSION_SECRET = 'ci-placeholder-pin-session-secret-at-least-32-bytes'
delete process.env.PIN_SESSION_MAX_AGE_SEC

let clock = Date.UTC(2026, 11, 26, 3, 0, 0)
const realNow = Date.now
Date.now = () => clock
const minutes = n => { clock += n * 60_000 }
const seconds = n => { clock += n * 1000 }

const constants = load('lib/constants.ts')
const pinSession = load('lib/pin-session.ts', { '@/lib/constants': constants })
assert.equal(constants.AUTO_PIN_LOCK_MS, 15 * 60_000, 'idle lock is 15 minutes')
assert.equal(constants.AUTO_PIN_LOCK_WARN_MS, 14 * 60_000, 'the warning comes one minute before')
assert.equal(pinSession.PIN_IDLE_TIMEOUT_SEC, 15 * 60, 'the server uses the same idle limit as the screen')

// --- 1. signed cookies: unlock AND recent activity are both needed ---
function jar(initial = {}) {
  const store = new Map(Object.entries(initial))
  return {
    store,
    set(name, value, options) { if (options?.maxAge === 0) store.delete(name); else store.set(name, value); this.options = { ...this.options, [name]: options } },
    read: name => store.get(name),
  }
}
const SESSION = pinSession.PIN_SESSION_COOKIE_NAME, ACTIVITY = pinSession.PIN_ACTIVITY_COOKIE_NAME
const unlocked = (j, uid = 'u1', sid = 's1') => pinSession.verifyPinUnlock(j.read, uid, sid)
assert.equal(pinSession.verifyPinSessionValue, undefined, 'no caller can check the unlock without the idle limit')

{
  const j = jar()
  await pinSession.setPinUnlockCookies(j, 'u1', 's1')
  assert.deepEqual([...j.store.keys()].sort(), [ACTIVITY, SESSION].sort())
  for (const name of [SESSION, ACTIVITY]) {
    const options = j.options[name]
    assert.equal(options.httpOnly, true)
    assert.equal(options.sameSite, 'lax')
    assert.equal(options.maxAge, undefined, 'browser-session cookie')
    assert.equal(options.expires, undefined, 'browser-session cookie')
  }
  assert.equal(await unlocked(j), true)
  assert.equal(await unlocked(j, 'u2'), false, 'other user')
  assert.equal(await unlocked(j, 'u1', 's2'), false, 'other login session')
  assert.equal(await unlocked(jar({ [SESSION]: j.read(SESSION) })), false, 'unlock cookie alone (every cookie from before this release)')
  assert.equal(await unlocked(jar({ [ACTIVITY]: j.read(ACTIVITY) })), false, 'activity cookie alone never unlocks')
  assert.equal(await unlocked(jar({ [SESSION]: j.read(ACTIVITY), [ACTIVITY]: j.read(ACTIVITY) })), false, 'activity value is not an unlock value')
  assert.equal(await unlocked(jar({ [SESSION]: j.read(SESSION), [ACTIVITY]: j.read(SESSION) })), false, 'unlock value is not an activity value')
  const [payload, signature] = j.read(ACTIVITY).split('.')
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), seen: Math.floor(clock / 1000) + 3600 })).toString('base64url')
  assert.equal(await unlocked(jar({ [SESSION]: j.read(SESSION), [ACTIVITY]: `${forged}.${signature}` })), false, 'edited activity time')

  minutes(15)
  assert.equal(await unlocked(j), true, 'exactly 15 minutes is still allowed')
  seconds(1)
  assert.equal(await unlocked(j), false, 'idle for more than 15 minutes')
}
{
  const j = jar()
  await pinSession.setPinUnlockCookies(j, 'u1', 's1')
  const unlockValue = j.read(SESSION)
  for (let i = 0; i < 23; i++) { minutes(10); await pinSession.setPinActivityCookie(j, 'u1', 's1') }
  assert.equal(await unlocked(j), true, 'activity keeps it open')
  assert.equal(j.read(SESSION), unlockValue, 'activity never re-issues the unlock cookie')
  minutes(11); await pinSession.setPinActivityCookie(j, 'u1', 's1')
  assert.equal(await unlocked(j), false, 'the 4-hour ceiling still wins over activity')

  pinSession.clearPinCookies(j)
  assert.equal(j.store.size, 0, 'lock removes both cookies')
  await pinSession.setPinActivityCookie(j, 'u1', 's1')
  assert.equal(await unlocked(j), false, 'a late activity reply cannot undo a lock')
}

// --- 2. real routes and the real proxy ---
const jwt = `x.${Buffer.from(JSON.stringify({ session_id: 's1' })).toString('base64url')}.y`
const auth = user => ({ getUser: async () => ({ data: { user } }), getSession: async () => ({ data: { session: { access_token: jwt } } }) })
const user = { id: 'u1' }
const request = (url, cookies = {}, method = 'POST') => new NextRequest(`http://localhost${url}`, {
  method, headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') },
})
const freshCookies = async () => { const j = jar(); await pinSession.setPinUnlockCookies(j, 'u1', 's1'); return Object.fromEntries(j.store) }
const activityRoute = signedIn => load('app/api/pin/activity/route.ts', {
  '@/lib/supabase/server': { createClient: async () => ({ auth: auth(signedIn ? user : null) }) },
  '@/lib/pin-session': pinSession,
})
{
  const cookies = await freshCookies()
  minutes(10)
  const ok = await activityRoute(true).POST(request('/api/pin/activity', cookies))
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('cache-control'), 'no-store')
  assert.ok(ok.cookies.get(ACTIVITY)?.value, 'activity time is renewed')
  assert.equal(ok.cookies.get(SESSION), undefined, 'the unlock cookie is left alone')

  minutes(16)
  const late = await activityRoute(true).POST(request('/api/pin/activity', cookies))
  assert.equal(late.status, 401, 'an idle session cannot revive itself')
  assert.equal(late.cookies.get(ACTIVITY), undefined)
  assert.equal((await activityRoute(true).POST(request('/api/pin/activity'))).status, 401)
  assert.equal((await activityRoute(false).POST(request('/api/pin/activity', await freshCookies()))).status, 401)
}
{
  const lock = load('app/api/pin/lock/route.ts', {
    '@/lib/supabase/server': { createClient: async () => ({ auth: auth(user) }) },
    '@/lib/pin-session': pinSession,
  })
  const res = await lock.POST()
  for (const name of [SESSION, ACTIVITY]) assert.equal(res.cookies.get(name)?.maxAge, 0, `lock expires ${name}`)
}
{
  let attempts = []
  const verify = load('app/api/pin/verify/route.ts', {
    '@/lib/supabase/server': {
      createClient: async () => ({ auth: auth(user) }),
      createServiceClient: async () => ({
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { pin_hash: 'h', pin_salt: 's', locked_until: null }, error: null }) }) }) }),
        rpc: async (name, args) => { attempts.push([name, args.p_success]); return { data: [{ failed_attempts: 1, locked_until: null }], error: null } },
      }),
    },
    '@/lib/pin': { isValidPinFormat: pin => /^\d{6}$/.test(pin), verifyPin: async pin => { attempts.push(['check', pin]); return pin === '111111' } },
    '@/lib/pin-attempt': load('lib/pin-attempt.ts'),
    '@/lib/pin-session': pinSession,
  })
  const send = pin => verify.POST(new NextRequest('http://localhost/api/pin/verify', { method: 'POST', body: JSON.stringify({ pin }) }))
  const wrong = await send('222222')
  assert.equal(wrong.status, 401)
  assert.equal(wrong.cookies.get(SESSION), undefined)
  assert.equal(wrong.cookies.get(ACTIVITY), undefined)
  const right = await send('111111')
  assert.equal(right.status, 200)
  assert.ok(right.cookies.get(SESSION)?.value && right.cookies.get(ACTIVITY)?.value, 'a right PIN issues both cookies')
  assert.deepEqual(attempts, [
    ['record_pin_attempt', false], ['check', '222222'],
    ['record_pin_attempt', false], ['check', '111111'], ['record_pin_attempt', true],
  ], 'v1.47.7: every try is counted before the PIN is checked, and a right PIN clears the count')
  const setup = load('app/api/pin/setup/route.ts', {
    '@/lib/supabase/server': {
      createClient: async () => ({ auth: auth(user) }),
      createServiceClient: async () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }), insert: async () => ({ error: null }) }) }),
    },
    '@/lib/pin': { isValidPinFormat: pin => /^\d{6}$/.test(pin), hashPin: async () => ({ hash: 'h', salt: 's' }) },
    '@/lib/pin-session': pinSession,
  })
  const created = await setup.POST(new NextRequest('http://localhost/api/pin/setup', { method: 'POST', body: JSON.stringify({ pin: '111111', confirmPin: '111111' }) }))
  assert.equal(created.status, 200)
  assert.ok(created.cookies.get(SESSION)?.value && created.cookies.get(ACTIVITY)?.value, 'first-time setup issues both cookies too')
}
{
  const { proxy } = load('proxy.ts', {
    '@supabase/ssr': { createServerClient: () => ({ auth: auth(user) }) },
    '@/lib/pin-session': pinSession,
    '@/lib/supabase/runtime-safety.mjs': { assertSupabaseTargetIsSafeForServer: async () => {} },
  })
  const cookies = await freshCookies()
  minutes(14)
  assert.equal((await proxy(request('/api/holdings', cookies, 'GET'))).status, 200)
  assert.equal((await proxy(request('/dashboard', cookies, 'GET'))).status, 200)
  minutes(2)
  const api = await proxy(request('/api/holdings', cookies, 'GET'))
  assert.equal(api.status, 401)
  assert.deepEqual(await api.json(), { error: 'PIN required' })
  assert.equal((await proxy(request('/api/pin/activity', cookies))).status, 401, 'the activity route stays behind the PIN gate')
  const page = await proxy(request('/dashboard', cookies, 'GET'))
  assert.equal(new URL(page.headers.get('location')).pathname, '/pin')
}
assert.match(read('lib/phase-a-context.ts'), /verifyPinUnlock\(/, 'the second server gate applies the idle limit')

// --- 3. closing the tabs: pure rules ---
const presence = load('lib/pin-presence.ts', { '@/lib/constants': constants })
const base = { otherTabOpen: false, discarded: false, hasMarker: true, leftAt: 1000, now: 3000, navigationType: 'reload' }
const resume = change => presence.canResumeUnlock({ ...base, ...change })
assert.equal(resume({}), true, 'refresh')
assert.equal(resume({ navigationType: 'navigate' }), true, 'full page load in the same tab')
assert.equal(resume({ hasMarker: false, leftAt: null }), false, 'new tab after all tabs were closed')
assert.equal(resume({ hasMarker: false, otherTabOpen: true }), true, 'another app tab is still open')
assert.equal(resume({ navigationType: 'back_forward' }), false, 'reopened closed tab / restored session')
assert.equal(resume({ navigationType: 'back_forward', otherTabOpen: true }), true)
assert.equal(resume({ leftAt: null }), false, 'no record of leaving')
assert.equal(resume({ now: 1000 + presence.RESUME_WINDOW_MS + 1 }), false, 'left too long ago')
assert.equal(resume({ now: 999 }), false, 'clock moved backwards')
assert.equal(resume({ discarded: true, leftAt: null, navigationType: 'back_forward' }), true, 'tab dropped by the browser itself was not closed')
assert.equal(resume({ discarded: true, hasMarker: false }), false)

assert.equal(presence.idlePhase(0, 14 * 60_000 - 1), 'active')
assert.equal(presence.idlePhase(0, 14 * 60_000), 'warn')
assert.equal(presence.idlePhase(0, 15 * 60_000), 'expired')

// --- 4. closing the tabs: browser glue, with two tabs sharing storage and Web Locks ---
function storage(map = new Map()) {
  return { map, getItem: k => map.has(k) ? map.get(k) : null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) }
}
const held = []
const local = storage()
function tab({ session = storage(), navigationType = 'navigate', locks = true } = {}) {
  const listeners = {}
  const mine = []
  const navigator = locks ? {
    locks: {
      query: async () => ({ held: held.map(name => ({ name })) }),
      request: async (name, _options, callback) => {
        held.push(name); mine.push(name)
        await callback()
        held.splice(held.indexOf(name), 1); mine.splice(mine.indexOf(name), 1)
      },
    },
  } : {}
  const client = load('lib/pin-presence-client.ts', { '@/lib/pin-presence': presence }, {
    window: { addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn) } },
    document: {}, navigator, sessionStorage: session, localStorage: local,
    performance: { getEntriesByType: () => [{ type: navigationType }] },
  })
  const fire = async (type, event = {}) => { for (const fn of listeners[type] ?? []) fn(event); await new Promise(r => setImmediate(r)) }
  return { client, session, fire, close: () => fire('pagehide'), mine }
}
const settle = () => new Promise(r => setImmediate(r))
{
  const first = tab()
  assert.equal(first.client.isTabUnlocked(), false)
  assert.equal(await first.client.resumeTabUnlock(), false, 'nothing unlocked this tab')
  first.client.markTabUnlocked()
  await settle()
  assert.equal(first.client.isTabUnlocked(), true)
  assert.equal(await first.client.resumeTabUnlock(), true, 'moving between app pages')

  const second = tab()
  assert.equal(await second.client.resumeTabUnlock(), true, 'a second tab while the first is open')
  await settle()

  await first.close(); await second.close()
  assert.equal(held.length, 0, 'closed tabs hold nothing')
  seconds(1)
  assert.equal(await tab().client.resumeTabUnlock(), false, 'all closed → PIN, even right away')

  assert.equal(await tab({ session: first.session, navigationType: 'back_forward' }).client.resumeTabUnlock(), false, 'reopen closed tab')
  assert.equal(await tab({ session: first.session, navigationType: 'reload' }).client.resumeTabUnlock(), true, 'refresh')
}
{
  held.length = 0
  const restoredSession = storage()
  const before = tab({ session: restoredSession })
  before.client.markTabUnlocked(); await settle(); await before.close()
  minutes(5)
  const a = tab({ session: restoredSession, navigationType: 'reload' }), b = tab()
  const [ra, rb] = await Promise.all([a.client.resumeTabUnlock(), b.client.resumeTabUnlock()])
  assert.deepEqual([ra, rb], [false, false], 'two restored tabs cannot vouch for each other')
  assert.equal(held.length, 0)
}
{
  held.length = 0
  const t = tab()
  t.client.markTabUnlocked(); await settle()
  await t.close()
  assert.equal(held.length, 0, 'a page kept for the Back button does not count as open')
  await t.fire('pageshow', { persisted: true })
  assert.equal(held.length, 1, 'shown again → counts again')
  t.client.forgetTabUnlock(); await settle()
  assert.equal(t.client.isTabUnlocked(), false)
  assert.equal(held.length, 0, 'a locked tab does not vouch for others')
}
{
  held.length = 0
  const session = storage()
  const first = tab({ session })
  first.client.markTabUnlocked(); await settle(); await first.close()
  const reopened = tab({ session, navigationType: 'back_forward' })
  assert.equal(await reopened.client.resumeTabUnlock(), false)
  reopened.client.forgetTabUnlock()
  await reopened.close()
  assert.equal(await tab({ session, navigationType: 'reload' }).client.resumeTabUnlock(), false, 'refresh while the lock request is pending or failing')
}
{
  held.length = 0
  const old = tab({ locks: false })
  old.client.markTabUnlocked(); await settle()
  assert.equal(await tab({ locks: false }).client.resumeTabUnlock(), false, 'no Web Locks → ask for the PIN')
}
{
  // activity is shared by every tab, so an idle tab does not lock the one in use
  const a = tab(), b = tab()
  a.client.markTabUnlocked()
  minutes(10); b.client.recordActivity()
  minutes(10)
  assert.equal(presence.idlePhase(a.client.lastActivity(), Date.now()), 'active')
  minutes(5)
  assert.equal(presence.idlePhase(a.client.lastActivity(), Date.now()), 'expired')
}

// --- 5. the lock component: what it really does ---
async function mount({ resumed = true, idleMinutes = 0, lockStatus = 200, activityStatus = 200 } = {}) {
  const calls = [], answersRead = [], routes = [], listeners = {}, timers = []
  let activity = clock - idleMinutes * 60_000, recorded = 0, forgotten = 0, unlockedTab = false, effect, tick
  const state = [] // [verified, warn] in the order the component declares them
  const target = { addEventListener: (type, fn) => { listeners[type] = fn }, removeEventListener: type => { delete listeners[type] } }
  const component = load('components/auth/InactivityPinLock.tsx', {
    react: {
      useState: initial => {
        const i = state.push(typeof initial === 'function' ? initial() : initial) - 1
        return [state[i], value => { state[i] = value }]
      },
      useEffect: fn => { effect = fn },
    },
    'react/jsx-runtime': { jsx: () => null, jsxs: () => null },
    'next/navigation': { useRouter: () => ({ replace: url => routes.push(url), refresh: () => {} }) },
    '@/lib/pin-presence': presence,
    '@/lib/pin-presence-client': {
      isTabUnlocked: () => unlockedTab, lastActivity: () => activity, forgetTabUnlock: () => { forgotten++; unlockedTab = false },
      recordActivity: () => { recorded++; activity = clock }, resumeTabUnlock: async () => (unlockedTab = resumed),
    },
  }, {
    window: target, document: target, console: { error: () => {} },
    fetch: async url => { calls.push(url); const status = url === '/api/pin/lock' ? lockStatus : activityStatus; return { status, ok: status < 300, text: async () => { answersRead.push(url); return '' } } },
    setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: () => {}, setInterval: fn => { tick = fn; return 1 }, clearInterval: () => { tick = undefined },
  })
  component.default()
  const unmount = effect()
  await settle()
  return {
    calls, answersRead, routes, listeners, timers, unmount, tick: () => tick?.(), covered: () => state[0] === false, warned: () => state[1] === true,
    recorded: () => recorded, forgotten: () => forgotten, idle: m => { activity = clock - m * 60_000 },
    signOut: () => { unlockedTab = false },
  }
}
{
  const reopened = await mount({ resumed: false })
  assert.deepEqual(reopened.calls, ['/api/pin/lock'], 'a reopened app tells the server to lock')
  assert.deepEqual(reopened.routes, ['/pin'])
  assert.equal(reopened.forgotten(), 1)
  assert.equal(reopened.listeners.keydown, undefined, 'no activity is counted on a tab that is locking')
  assert.equal(reopened.covered(), true, 'nothing is shown to a reopened app')

  const stale = await mount({ idleMinutes: 16 })
  assert.deepEqual(stale.calls, ['/api/pin/lock'], 'already idle too long when the page starts')

  const back = await mount()
  assert.deepEqual(back.calls, [])
  assert.equal(back.covered(), false, 'an accepted tab is uncovered')
  back.idle(14)
  back.tick()
  assert.equal(back.warned(), true, 'the periodic check warns at 14 minutes')
  back.idle(16)
  back.listeners.touchstart()
  await settle()
  assert.equal(back.covered(), true, 'covered as soon as it locks')
  assert.deepEqual(back.calls, ['/api/pin/lock'], 'the first touch after a long pause locks instead of renewing')
  assert.equal(back.recorded(), 0)
  assert.equal(back.timers.length, 0)

  // a tab left alone, and a phone coming back, lock without any touch
  for (const [name, fire] of [['periodic check', t => t.tick()], ['return to the tab', t => t.listeners.visibilitychange()]]) {
    const idle = await mount()
    idle.idle(16)
    fire(idle)
    await settle()
    assert.deepEqual(idle.calls, ['/api/pin/lock'], name)
  }

  const left = await mount()
  left.unmount()
  assert.deepEqual(Object.keys(left.listeners), [], 'leaving the page removes every listener')

  const active = await mount()
  active.listeners.keydown()
  assert.equal(active.recorded(), 1)
  active.timers[0].fn()
  await settle()
  assert.deepEqual(active.calls, ['/api/pin/activity'], 'real use renews the server time')
  // v1.47.1: Chrome keeps a no-store request open until its answer is read
  assert.deepEqual(active.answersRead, ['/api/pin/activity'], 'the answer is read, so the request is not left open')
  assert.deepEqual(active.routes, [])

  const refused = await mount({ activityStatus: 401 })
  refused.listeners.keydown()
  refused.timers[0].fn()
  await settle()
  assert.deepEqual(refused.calls, ['/api/pin/activity', '/api/pin/lock'], 'the server says locked → the screen follows')

  const moving = await mount()
  moving.listeners.keydown()
  moving.unmount()
  await settle()
  assert.deepEqual(moving.calls, ['/api/pin/activity'], 'the last use before changing page still reaches the server')

  // v1.47.2: log out and the lock button mark the tab locked, so nothing is sent afterwards
  const leaving = await mount()
  leaving.listeners.mousedown()
  leaving.signOut()
  leaving.unmount()
  await settle()
  assert.deepEqual(leaving.calls, [], 'a pending activity request is dropped once the tab is locked')
  leaving.timers[0].fn()
  await settle()
  assert.deepEqual(leaving.calls, [], 'a timer that fires during sign out sends nothing')

  const offline = await mount({ resumed: false, lockStatus: 500 })
  assert.deepEqual(offline.routes, [])
  assert.equal(offline.covered(), true, 'stays covered while the lock request fails')
  assert.equal(offline.timers[0].ms, 5000, 'and tries again')
}

// --- 6. wiring ---
const OPEN_PAGES = new Set(['app/page.tsx', 'app/login/page.tsx', 'app/pin/page.tsx', 'app/imports/page.tsx'])
const pages = fs.readdirSync('app', { recursive: true }).map(file => path.posix.join('app', String(file).replace(/\\/g, '/'))).filter(file => file.endsWith('/page.tsx'))
assert.ok(pages.length >= 16)
for (const file of pages) {
  if (!OPEN_PAGES.has(file)) assert.ok(read(file).includes('<InactivityPinLock />'), `${file} is behind the PIN lock`)
}
const lockComponent = read('components/auth/InactivityPinLock.tsx')
for (const call of ['resumeTabUnlock()', 'idlePhase(', "'/api/pin/activity'", "'/api/pin/lock'", 'visibilitychange', 'data-testid="pin-resume-check"']) {
  assert.ok(lockComponent.includes(call), `lock component uses ${call}`)
}
assert.ok(read('components/auth/PinGate.tsx').includes('markTabUnlocked()'), 'typing the PIN marks this tab unlocked')
// v1.47.2: every way out from a page that holds the PIN lock marks the tab locked before leaving
const between = (file, start, end) => { const text = read(file); const a = text.indexOf(start); assert.ok(a >= 0, `${file}: ${start}`); return text.slice(a, text.indexOf(end, a)) }
for (const [file, start, end] of [
  ['components/portfolio/PortfolioDashboard.tsx', "fetch('/api/pin/lock'", 'auth.signOut()'],
]) assert.ok(between(file, start, end).includes('forgetTabUnlock()'), `${file}: ${start} marks the tab locked`)
for (const file of ['components/portfolio/PortfolioDashboard.tsx', 'components/portfolio/DailyActionsWorkspace.tsx']) {
  assert.ok(!/<a href="\/(daily-actions|performance|dashboard|transactions)"/.test(read(file)), `${file}: in-app links must not reload the whole page`)
}

// --- 7. v1.47.2: press the real log out and lock buttons of the top bar ---
async function topBar({ lockStatus = 200, signOut = async () => ({ error: null }) } = {}) {
  const events = [], buttons = {}
  let firstState = true
  const element = (type, props) => {
    if (type === 'button' && typeof props.children === 'string') buttons[props.children.trim()] = props.onClick
    return null
  }
  const component = load('components/navigation/AppTabs.tsx', {
    react: {
      // the first state is "account menu open", so the menu is rendered
      useState: initial => { const value = firstState ? true : initial; firstState = false; return [value, () => {}] },
      useSyncExternalStore: () => 'dark',
    },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'fragment' },
    'next/link': { default: () => null },
    'next/navigation': { usePathname: () => '/dashboard', useRouter: () => ({ push: url => events.push(`push ${url}`), replace: url => events.push(`replace ${url}`), refresh: () => {} }) },
    '@/lib/supabase/client': { createClient: () => ({ auth: { signOut: async () => { events.push('signOut'); return signOut() } } }) },
    '@/lib/pin-presence-client': { forgetTabUnlock: () => { events.push('tab locked') } },
    '@/components/navigation/QuickNotesDrawer': { default: () => null },
    '@/components/navigation/PortfolioSwitcher': { default: () => null },
    '@/components/portfolio/InvestingSinceBadge': { default: () => null },
    '@/components/navigation/HeaderParts': { CurrencyToggle: () => null, HEADER_ACTIONS_ID: 'x', MarketStatusBadge: () => null, VersionBadge: () => null },
  }, {
    window: { location: { replace: url => events.push(`load ${url}`) } },
    fetch: async url => { events.push(url); return { ok: lockStatus < 300, status: lockStatus, clone() { return this }, json: async () => ({}) } },
  })
  component.default()
  const press = async name => { assert.ok(buttons[name], `button ${name}`); buttons[name](); await settle(); await settle(); return events }
  return { press }
}
{
  assert.deepEqual(await (await topBar()).press('ออกจากระบบ'),
    ['/api/pin/lock', 'tab locked', 'signOut', 'push /login'], 'log out marks the tab locked before signing out')
  for (const [name, signOut] of [['answers with an error', async () => ({ error: new Error('x') })], ['throws', async () => { throw new Error('offline') }]]) {
    assert.deepEqual(await (await topBar({ signOut })).press('ออกจากระบบ'),
      ['/api/pin/lock', 'tab locked', 'signOut', 'load /pin?logout=failed'], `sign out ${name}: the portfolio page is left, not kept open`)
  }
  assert.deepEqual(await (await topBar()).press('🔒 ล็อก'), ['/api/pin/lock', 'tab locked', 'push /pin'])
  assert.deepEqual(await (await topBar({ lockStatus: 500 })).press('🔒 ล็อก'), ['/api/pin/lock'], 'a failed lock leaves the tab as it was')
}
assert.match(read('app/pin/page.tsx'), /<PinGate [^>]*logoutFailed=\{logout === 'failed'\}/, 'the PIN page is told that log out failed; test-failure-messages.mjs checks that it says so')

Date.now = realNow
console.log('PASS pin relock: 15-minute server idle limit, lock after all tabs close')

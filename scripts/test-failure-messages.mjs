// v1.47.6: a failed earnings lookup, a failed log out on the PIN page and a failed re-analysis each say so.
// Runs the real components with a small hook runtime: no browser, no network, no database.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)) }

function mount(file, props, { stubs = {}, globals = {} } = {}) {
  const slots = new Map()
  let cursor, effects, dirty, tree
  const slot = create => {
    const list = slots.get(cursor.path) ?? slots.set(cursor.path, []).get(cursor.path)
    if (!(cursor.index in list)) list[cursor.index] = create()
    return list[cursor.index++]
  }
  const same = (a, b) => a && b && a.length === b.length && a.every((item, i) => Object.is(item, b[i]))
  const memo = (create, deps) => {
    const entry = slot(() => ({}))
    if (!same(entry.deps, deps)) { entry.value = create(); entry.deps = deps }
    return entry.value
  }
  const react = {
    useState: initial => {
      const entry = slot(() => ({ value: typeof initial === 'function' ? initial() : initial }))
      entry.set ??= next => {
        const value = typeof next === 'function' ? next(entry.value) : next
        if (!Object.is(value, entry.value)) { entry.value = value; dirty = true }
      }
      return [entry.value, entry.set]
    },
    useRef: value => slot(() => ({ current: value })),
    useMemo: memo,
    useCallback: (callback, deps) => memo(() => callback, deps),
    useEffect: (run, deps) => {
      const entry = slot(() => ({}))
      if (!deps || !same(entry.deps, deps)) effects.push(() => { entry.cleanup?.(); entry.cleanup = run() })
      entry.deps = deps
    },
  }
  const jsx = (type, elementProps, key) => ({ type, props: elementProps, key })
  const provided = {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
    'next/link': { default: 'a' },
    'next/navigation': { useRouter: () => ({ push() {}, refresh() {} }) },
    ...stubs,
  }
  const cache = new Map()
  const load = name => {
    const full = path.resolve(name)
    if (cache.has(full)) return cache.get(full).exports
    const loaded = { exports: {} }
    cache.set(full, loaded)
    const source = ts.transpileModule(fs.readFileSync(full, 'utf8'), { compilerOptions: { esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    new Function('require', 'module', 'exports', ...Object.keys(globals), source)(request => {
      if (provided[request]) return { __esModule: true, ...provided[request] }
      const base = request.startsWith('@/') ? path.resolve(request.slice(2)) : request.startsWith('.') ? path.join(path.dirname(full), request) : null
      if (base === null) return require(request)
      return load([`${base}.ts`, `${base}.tsx`, base].find(item => fs.existsSync(item)))
    }, loaded, loaded.exports, ...Object.values(globals))
    return loaded.exports
  }
  const expand = (node, at) => {
    if (node === null || node === undefined || typeof node === 'boolean') return []
    if (Array.isArray(node)) return node.flatMap((item, i) => expand(item, `${at}/${item?.key ?? i}`))
    if (typeof node !== 'object') return [String(node)]
    if (typeof node.type === 'function') {
      const outer = cursor
      cursor = { path: `${at}<${node.type.name}>`, index: 0 }
      const output = node.type(node.props)
      const inner = cursor.path
      cursor = outer
      return expand(output, inner)
    }
    return [{ type: node.type, props: node.props, children: expand(node.props.children, `${at}<${node.type}>`) }]
  }
  const Component = load(file).default
  const render = () => {
    for (let turn = 0; turn < 50; turn++) {
      dirty = false
      effects = []
      tree = expand(jsx(Component, props), '')
      effects.forEach(run => run())
      if (!dirty) return
    }
    throw new Error(`${file} never stops rendering`)
  }
  const refresh = async () => { do { render(); await settle() } while (dirty) }
  const text = nodes => nodes.map(node => (typeof node === 'string' ? node : text(node.children))).join('')
  const all = (nodes = tree) => nodes.flatMap(node => (typeof node === 'string' ? [] : [node, ...all(node.children)]))
  const find = test => all().filter(test)
  return {
    refresh, find,
    text: () => text(tree),
    textOf: node => text([node]),
    byId: id => find(node => node.props['data-testid'] === id),
    press: async label => {
      const [button] = find(node => node.type === 'button' && text([node]).includes(label))
      assert.ok(button && !button.props.disabled, `button ${label}`)
      button.props.onClick()
      await refresh()
    },
  }
}
const reply = (body, status = 200) => {
  const response = { ok: status < 300, status, json: async () => { if (typeof body === 'string') throw new SyntaxError('not JSON'); return body } }
  return { ...response, clone: () => response }
}

// --- 1. Stock Check: "could not load" is not "no earnings in 60 days" ---
async function earningsCard(extra) {
  const result = {
    symbol: 'AAA', checkedAt: '2027-01-04T03:00:00Z', quoteTimestamp: null, price: 100, priceSource: 'finnhub', dayChangePct: 1, score: 60, label: 'เฝ้าดู', setup: 'WAIT',
    scannerReasons: [], trend: 'UPTREND', ema50: 90, ema200: 80, atr14: 3, rsi14: 50, weeklyRsi14: 50, macdHistogram: 1, volumeRatio: 1, support: 95, resistance: 110,
    week52High: 120, week52Low: 70, return20dPct: 1, return60dPct: 2, relativeStrength20: 1, relativeStrength60: 2, pe: 20,
    plan: { decision: 'WATCH', decisionLabel: 'เฝ้าดู', buyMode: null, summary: 'รอ', entryZone: null, stopLoss: null, target1: null, target2: null, target2Basis: null, breakoutTrigger: null, riskRewardAtEntry: null, riskRewardNow: null, reasons: [], warnings: [] },
    ...extra,
  }
  const page = mount('components/portfolio/StockCheckPanel.tsx', { heldSymbols: [] }, {
    stubs: { './StockCommandCenter': { default: () => null } },
    globals: { fetch: async () => reply(result) },
  })
  await page.refresh()
  page.find(node => node.type === 'input')[0].props.onChange({ target: { value: 'AAA' } })
  await page.refresh()
  page.find(node => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
  await page.refresh()
  const [title] = page.find(node => node.type === 'p' && page.textOf(node) === 'ความเสี่ยงงบ')
  assert.ok(title, 'the earnings card is shown')
  return page.textOf(page.find(node => node.children.includes(title))[0])
}
assert.equal(await earningsCard({ earnings: { date: '2027-01-08', daysUntil: 4, hour: null }, earningsStatus: 'found' }), 'ความเสี่ยงงบ4 วัน2027-01-08')
assert.equal(await earningsCard({ earnings: null, earningsStatus: 'none' }), 'ความเสี่ยงงบไม่พบใน 60 วัน—')
for (const earningsStatus of ['unknown', undefined]) {
  const card = await earningsCard({ earnings: null, earningsStatus })
  assert.ok(card.includes('โหลดไม่สำเร็จ') && card.includes('อาจมีงบใกล้ประกาศ') && !card.includes('ไม่พบใน 60 วัน'), `${earningsStatus}: ${card}`)
}

// --- 2. PIN page: a failed log out is told on the same page ---
const LOGOUT_FAILED = 'ออกจากระบบไม่สำเร็จ'
async function pinPage(status, { signOut, props = {} }) {
  const events = []
  const auth = { signOut: async () => { events.push('signOut'); return signOut() } }
  const page = mount('components/auth/PinGate.tsx', { userEmail: 'synthetic@example.test', ...props }, {
    stubs: {
      '@/lib/supabase/client': { createClient: () => ({ auth }) },
      '@/lib/pin-presence-client': { markTabUnlocked() {} },
      'next/navigation': { useRouter: () => page.router },
    },
    globals: { fetch: async url => { events.push(url); return reply(url === '/api/pin/status' ? status : {}) }, setInterval: () => 0, clearInterval() {} },
  })
  page.router = { push: url => events.push(`push ${url}`), refresh() {} }
  await page.refresh()
  const alerts = () => page.find(node => node.props.role === 'alert').map(page.textOf).filter(text => text.includes(LOGOUT_FAILED))
  return { ...page, events, alerts }
}
const ok = async () => ({ error: null })
const offline = async () => { throw new Error('offline') }
const SCREENS = { enter: { hasPin: true }, setup: { hasPin: false }, locked: { hasPin: true, isLocked: true, lockedUntil: new Date(Date.now() + 240000).toISOString() } }
for (const [screen, status] of Object.entries(SCREENS)) {
  for (const [name, signOut] of [['answers with an error', async () => ({ error: new Error('x') })], ['throws', offline]]) {
    const page = await pinPage(status, { signOut })
    assert.deepEqual(page.alerts(), [], 'nothing to tell before the button is pressed')
    await page.press('ออกจากระบบ')
    assert.equal(page.alerts().length, 1, `${screen}: log out ${name}`)
    assert.deepEqual(page.events, ['/api/pin/status', '/api/pin/lock', 'signOut'], `${screen}: stays on the page`)
  }
}
{
  const page = await pinPage(SCREENS.enter, { signOut: ok })
  await page.press('ออกจากระบบ')
  assert.deepEqual([page.events.at(-1), page.alerts()], ['push /login', []])
}
{
  // sent here by a failed log out on another page: told once, and cleared when the next try works
  let signOut = offline
  const page = await pinPage(SCREENS.enter, { signOut: () => signOut(), props: { logoutFailed: true } })
  assert.equal(page.alerts().length, 1)
  await page.press('ออกจากระบบ')
  assert.equal(page.alerts().length, 1, 'never shown twice')
  signOut = ok
  await page.press('ออกจากระบบ')
  assert.deepEqual([page.events.at(-1), page.alerts()], ['push /login', []])
}

// --- 3. daily actions: the re-analyse button tells why a stock failed ---
async function reanalyse(answers) {
  const asked = []
  const heldSymbols = Object.keys(answers)
  const page = mount('components/portfolio/DailyActionsWorkspace.tsx', {}, {
    stubs: {
      './StockSplitNotice': { default: () => null },
      './FundamentalFlags': { FundamentalFlagBadges: () => null, FundamentalFlagNote: () => null },
      './useRecordedSplits': { fetchSplitState: async () => null, NO_SPLIT_STATE: { recorded: [], pending: [] } },
      '@/components/magicui/CircularProgress': { default: () => null },
      '@/lib/currency-store': { useMoneyFormatter: format => format },
      '@/lib/stock-splits': { withoutPausedAnalyses: (analyses, analysisDates) => ({ analyses, analysisDates, heldSymbols, splitPauses: {} }) },
    },
    globals: {
      fetch: async (url, init) => {
        if (url !== '/api/analyze') return reply(url === '/api/daily-analyses/today' ? { analyses: {}, heldSymbols } : {})
        const { symbol } = JSON.parse(init.body)
        asked.push(symbol)
        const answer = answers[symbol]
        if (answer instanceof Error) throw answer
        return answer
      },
    },
  })
  await page.refresh()
  await page.press('🔄 วิเคราะห์ใหม่')
  await page.press('ยืนยัน วิเคราะห์ใหม่')
  const [message] = page.byId('daily-actions-run-message')
  assert.ok(message, 'the run ends with a message')
  return { asked, message: page.textOf(message), reasons: page.byId('daily-actions-run-failure').map(page.textOf) }
}
const done = () => reply({ summary: 'ผลใหม่' })
{
  const run = await reanalyse({
    AAA: done(),
    BBB: reply({ error: 'BBB แตกพาร์แล้วแต่ยังไม่ได้ยืนยัน' }, 409),
    CCC: reply({ error: 'โหลดข้อมูลพอร์ตไม่สำเร็จ' }, 500),
    DDD: reply('<html>timeout</html>', 504),
    EEE: reply({ error: 'FAILED', summary: 'AI วิเคราะห์ไม่สมบูรณ์' }),
    FFF: new TypeError('Failed to fetch'),
  })
  assert.deepEqual(run.asked, ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'], 'one failure does not stop the others')
  assert.ok(run.message.includes('วิเคราะห์ไม่สำเร็จ 5 ตัว'), run.message)
  assert.deepEqual(run.reasons.slice(0, 2), ['BBB: แตกพาร์แล้วแต่ยังไม่ได้ยืนยัน', 'CCC: โหลดข้อมูลพอร์ตไม่สำเร็จ'])
  assert.ok(run.reasons[2].startsWith('DDD: ') && run.reasons[2].includes('504'), run.reasons[2])
  assert.equal(run.reasons[3], 'EEE: AI วิเคราะห์ไม่สมบูรณ์')
  assert.ok(run.reasons[4].startsWith('FFF: ') && !run.reasons[4].includes('Failed to fetch'), 'no raw browser error')
}
{
  const run = await reanalyse({ AAA: reply({ error: 'โหลดข้อมูลพอร์ตไม่สำเร็จ' }, 500), BBB: reply({ error: 'RATE_LIMIT', summary: 'รอสัก 1 นาทีแล้วลองใหม่ได้เลย' }), CCC: done() })
  assert.deepEqual(run.asked, ['AAA', 'BBB'], 'a full quota still stops the run')
  assert.ok(run.message.includes('โควตา AI เต็ม') && run.message.includes('รอสัก 1 นาทีแล้วลองใหม่ได้เลย'), run.message)
  assert.deepEqual(run.reasons, ['AAA: โหลดข้อมูลพอร์ตไม่สำเร็จ'], 'earlier failures are still listed')
}
{
  const run = await reanalyse({ AAA: reply({ error: 'PIN_LOCKED' }, 403), BBB: done() })
  assert.deepEqual([run.asked, run.reasons], [['AAA'], []], 'an expired session still stops the run')
  assert.ok(run.message.includes('เซสชันหมดอายุ'))
}
assert.deepEqual((await reanalyse({ AAA: done() })), { asked: ['AAA'], message: 'วิเคราะห์ใหม่เสร็จแล้ว', reasons: [] })

assert.match(JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts['test:critical'], /test-failure-messages\.mjs/)
console.log('PASS failure messages')

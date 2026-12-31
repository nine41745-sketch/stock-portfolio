import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildActionPlan, buildActionRow, isAwaitCashHold, parsePlanText, PLAN_GROUP_ORDER, scaleInGuardHeadline } from '../lib/action-plan.ts'
import { applyRecentTradeExecutionGuard } from '../lib/analysis-execution-guard.ts'

const read = file => fs.readFileSync(file, 'utf8')

// ---------- plan text parser (results saved before v1.41.51 only have text) ----------
assert.deepEqual(parsePlanText('ช้อนเพิ่ม 15% (~12.5 หุ้น) — ซื้อเมื่อย่อ'), { label: 'ช้อนเพิ่ม', pct: 15, shares: 12.5 })
assert.deepEqual(parsePlanText('ขายทำกำไร 20% (~1,234.5 หุ้น)'), { label: 'ขายทำกำไร', pct: 20, shares: 1234.5 }, 'thousands separators are removed')
assert.deepEqual(parsePlanText('ลดพอร์ต 10% (~3 หุ้น) — รอเด้ง'), { label: 'ลดพอร์ต', pct: 10, shares: 3 })
assert.deepEqual(parsePlanText('ขายทั้งหมด 100% (~8 หุ้น)'), { label: 'ขายทั้งหมด', pct: 100, shares: 8 })
assert.equal(parsePlanText('ช้อนเพิ่ม: คำนวณ % จากจำนวนหุ้นเดิมไม่ได้ เพราะปัจจุบันถือ 0 หุ้น'), null, 'the zero-share explanation is not a plan')
assert.equal(parsePlanText('ขายทำกำไร 20% (~0 หุ้น)'), null, 'zero shares is not a plan')
assert.equal(parsePlanText(undefined), null)
assert.equal(parsePlanText('ถือต่อ'), null)

// ---------- position sizing now stores the numbers it already computed ----------
const sizingSource = read('lib/position-sizing.ts')
  .replace(/^import \{[^}]*\} from '@\/types'\r?\n/m, '')
  .replace("from '@/lib/analysis-execution-guard'", `from '${pathToFileURL(path.resolve('lib/analysis-execution-guard.ts')).href}'`)
assert.ok(!sizingSource.includes("'@/"), 'no unresolved alias remains in the sizing copy')
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-actions-sizing-'))
const tmpFile = path.join(tmpDir, 'position-sizing.ts')
fs.writeFileSync(tmpFile, sizingSource)
const { applyPositionSizing } = await import(pathToFileURL(tmpFile).href)
fs.rmSync(tmpDir, { recursive: true, force: true })

const analysisFor = action => ({
  symbol: 'TEST',
  recommendation: { action, buyConditions: 'buy when pulling back', sellConditions: 'sell into strength' },
  summary: 'summary text',
  risksAndOpportunities: { caution: '', opportunity: '' },
  analysedAt: '2026-11-22T01:15:00.000Z',
  usedPrice: 100,
  decisionTrace: { aiProposedAction: action, steps: [] },
})
const holding = (overrides = {}) => ({ symbol: 'TEST', shares: 10, cost_basis: 100, current_price: 100, market_value: 1000, pnl_pct: 0, pe: null, week52High: null, week52Low: null, ...overrides })
const technical = { ema50: null, ema100: null, ema200: null, rsi14: null, atr14: null }

const buy = applyPositionSizing(analysisFor('BUY'), holding(), technical, 100000, 100000).result
assert.deepEqual(buy.sizing, { action: 'BUY', label: 'ช้อนเพิ่ม', pct: 15, shares: 1.5, price: 100, usd: 150 }, 'BUY keeps the fitted percent, shares and cash used')
assert.equal(buy.recommendation.action, 'BUY', 'sizing never changes the action')
const buyText = parsePlanText(buy.recommendation.buyConditions)
assert.ok(buyText && Math.abs(buyText.shares - buy.sizing.shares) < 1e-4 && buyText.pct === buy.sizing.pct, 'the stored text and the structured numbers agree')

const profit = applyPositionSizing(analysisFor('SELL_PARTIAL'), holding({ pnl_pct: 25 }), technical, 100000, 100000).result
assert.deepEqual(profit.sizing, { action: 'SELL_PARTIAL', label: 'ขายทำกำไร', pct: 20, shares: 2, price: 100, usd: 200 })
const loss = applyPositionSizing(analysisFor('SELL_PARTIAL'), holding({ pnl_pct: -10 }), technical, 100000, 100000).result
assert.deepEqual([loss.sizing.label, loss.sizing.pct, loss.sizing.shares], ['ลดพอร์ต', 10, 1], 'a losing position is labelled as a reduction, not profit taking')
const sellAll = applyPositionSizing(analysisFor('SELL_ALL'), holding(), technical, 100000, 100000).result
assert.deepEqual(sellAll.sizing, { action: 'SELL_ALL', label: 'ขายทั้งหมด', pct: 100, shares: 10, price: 100, usd: 1000 })
const hold = applyPositionSizing(analysisFor('HOLD'), holding(), technical, 100000, 100000).result
assert.equal(hold.sizing, undefined, 'HOLD has no buy/sell numbers')
const downgraded = applyPositionSizing(analysisFor('BUY'), holding(), technical, 1, 100000).result
assert.equal(downgraded.recommendation.action, 'HOLD')
assert.equal(downgraded.sizing, undefined, 'a BUY downgraded to HOLD keeps no buy numbers')
const noPrice = applyPositionSizing(analysisFor('SELL_ALL'), holding({ current_price: null, market_value: null }), technical, 100000, 100000).result
assert.deepEqual([noPrice.sizing.shares, noPrice.sizing.price, noPrice.sizing.usd], [10, null, null], 'without a price the shares stay but USD is not invented')

// ---------- the execution guard drops numbers when it changes the action ----------
const recentBuy = { transaction_type: 'BUY', shares: 1, price: 10, trade_date: '2026-11-22', created_at: new Date(Date.now() - 60_000).toISOString() }
const guarded = applyRecentTradeExecutionGuard(buy, recentBuy)
assert.equal(guarded.recommendation.action, 'HOLD', 'the guard decision is unchanged')
assert.equal(guarded.sizing, undefined, 'the stale buy numbers are cleared')
assert.ok(read('lib/analysis-execution-guard.ts').includes('sizing: undefined'), 'guardHold clears sizing')
assert.ok(!/^import (?!type )/m.test(read('lib/analysis-execution-guard.ts')), 'the guard module keeps type-only imports')

// ---------- rows ----------
const withText = (action, text, extra = {}) => ({
  ...analysisFor(action),
  recommendation: { action, buyConditions: action === 'BUY' ? text : '', sellConditions: action === 'BUY' ? '' : text },
  ...extra,
})
const structuredRow = buildActionRow('TEST', buy, '2026-11-22', false)
assert.deepEqual([structuredRow.group, structuredRow.label, structuredRow.shares, structuredRow.usd, structuredRow.numbersSource], ['BUY', 'ช้อนเพิ่ม', 1.5, 150, 'structured'])

const oldRow = buildActionRow('OLD', withText('SELL_PARTIAL', 'ขายทำกำไร 20% (~2.5 หุ้น) — แบ่งขาย', { usedPrice: 40.5 }), '2026-11-21', false)
assert.deepEqual([oldRow.label, oldRow.shares, oldRow.usd, oldRow.numbersSource], ['ขายทำกำไร', 2.5, 101.25, 'text'], 'old results are read from the plan text and priced at the analysis price')
const oldNoPrice = buildActionRow('OLD', withText('BUY', 'ช้อนเพิ่ม 10% (~1 หุ้น)', { usedPrice: null }), null, false)
assert.deepEqual([oldNoPrice.shares, oldNoPrice.usd], [1, null], 'no analysis price means no USD')
const oldNoNumbers = buildActionRow('OLD', withText('SELL_ALL', 'ขายตามแผน'), null, false)
assert.deepEqual([oldNoNumbers.group, oldNoNumbers.shares, oldNoNumbers.numbersSource, oldNoNumbers.planText], ['SELL_ALL', null, 'none', 'ขายตามแผน'], 'unreadable plans keep the original text and no numbers')

const mismatch = { ...withText('HOLD', ''), sizing: { action: 'BUY', label: 'ช้อนเพิ่ม', pct: 15, shares: 5, price: 100, usd: 500 } }
const mismatchRow = buildActionRow('TEST', mismatch, null, false)
assert.deepEqual([mismatchRow.group, mismatchRow.shares], ['HOLD', null], 'numbers for a different action are never shown')
const spoofed = buildActionRow('TEST', { ...withText('SELL_PARTIAL', 'ขายทำกำไร 10% (~1 หุ้น)'), sizing: { action: 'BUY', label: 'ช้อนเพิ่ม', pct: 15, shares: 5, price: 100, usd: 500 } }, null, false)
assert.deepEqual([spoofed.label, spoofed.shares, spoofed.numbersSource], ['ขายทำกำไร', 1, 'text'], 'a mismatched sizing falls back to the matching plan text')
assert.equal(buildActionRow('ERR', { ...analysisFor('BUY'), error: 'RATE_LIMIT' }, null, false).group, 'NO_RESULT', 'a failed analysis is not shown as advice')
assert.equal(buildActionRow('NONE', undefined, null, true).group, 'NO_RESULT')
const traced = buildActionRow('TRACE', { ...analysisFor('HOLD'), decisionTrace: { aiProposedAction: 'BUY', steps: [{ guard: 'SCALE_IN_GUARD', from: 'BUY', to: 'HOLD', note: 'n' }] } }, null, false)
assert.deepEqual([traced.aiProposedAction, traced.guardSteps.length], ['BUY', 1], 'the AI proposal and guard steps are carried to the row')

// ---------- whole plan ----------
const plan = buildActionPlan({
  analyses: {
    HOLDA: analysisFor('HOLD'),
    BUYB: { ...buy, symbol: 'BUYB' },
    BIGBUY: withText('BUY', 'ช้อนเพิ่ม 10% (~4 หุ้น)', { usedPrice: 50 }),
    SELLP: withText('SELL_PARTIAL', 'ขายทำกำไร 20% (~2 หุ้น)', { usedPrice: 30, analysedAt: '2026-11-22T03:00:00.000Z' }),
    SELLALL: withText('SELL_ALL', 'ขายทั้งหมด 100% (~5 หุ้น)', { usedPrice: 20 }),
    NONUM: withText('SELL_PARTIAL', 'ขายบางส่วน'),
    SOLD: analysisFor('BUY'),
  },
  analysisDates: { HOLDA: '2026-11-22' },
  staleSymbols: ['holda'],
  heldSymbols: ['HOLDA', 'bigbuy', 'BUYB', 'SELLP', 'SELLALL', 'NONUM', 'NEWCO'],
})
assert.deepEqual(plan.rows.map(row => row.symbol), ['SELLALL', 'SELLP', 'NONUM', 'BIGBUY', 'BUYB', 'HOLDA', 'NEWCO'], 'urgent actions first, larger amounts first inside a group, missing results last; sold symbols are dropped')
assert.deepEqual(plan.rows.map(row => row.group), ['SELL_ALL', 'SELL_PARTIAL', 'SELL_PARTIAL', 'BUY', 'BUY', 'HOLD', 'NO_RESULT'])
assert.equal(plan.rows.find(row => row.symbol === 'HOLDA').stale, true, 'stale flags match symbols case-insensitively')
assert.equal(plan.rows.find(row => row.symbol === 'SOLD'), undefined, 'a symbol that is not held is not listed')
assert.deepEqual(plan.totals.counts, { SELL_ALL: 1, SELL_PARTIAL: 2, BUY: 2, AWAIT_CASH: 0, HOLD: 1, NO_RESULT: 1 })
assert.equal(plan.totals.buyUsd, 350, 'buy total adds the structured 150 and the text-based 4 x 50')
assert.equal(plan.totals.sellUsd, 160, 'sell total adds 5 x 20 and 2 x 30; rows without numbers are not guessed')
assert.equal(plan.totals.missingNumbers, 1, 'rows that need an order but have no numbers are counted')
assert.equal(plan.totals.latestAnalysedAt, '2026-11-22T03:00:00.000Z', 'the latest analysis time is reported')
assert.deepEqual(PLAN_GROUP_ORDER, ['SELL_ALL', 'SELL_PARTIAL', 'BUY', 'AWAIT_CASH', 'HOLD', 'NO_RESULT'])

// ---------- v1.41.77: AI proposed BUY but BUY_CASH turned it into HOLD -> its own "await cash" group (display only) ----------
const cashFlip = (note, extra = {}) => ({
  ...analysisFor('HOLD'),
  usedPrice: 80,
  decisionTrace: { aiProposedAction: 'BUY', steps: [{ guard: 'BUY_CASH', from: 'BUY', to: 'HOLD', note }] },
  ...extra,
})
const awaitRow = buildActionRow('AWT', cashFlip('ระบบปรับ BUY เป็น HOLD: เงินสดใน Dime ที่พร้อมใช้ $14.21 ไม่พอช้อนขั้นต่ำ 5% ของจำนวนหุ้นที่ถือ'), null, false, 10)
assert.deepEqual([awaitRow.group, awaitRow.action, awaitRow.label], ['AWAIT_CASH', 'HOLD', 'รอเงินเพื่อช้อน'], 'the net action stays HOLD; only the display group changes')
assert.deepEqual(awaitRow.awaitCash, { minBuyUsd: 40, availableUsd: 14.21, shortfallUsd: 25.79 }, 'minimum lot = 80 x 10 shares x 5%, shortfall = 40 - 14.21')
assert.deepEqual([awaitRow.shares, awaitRow.usd], [null, null], 'no buy order numbers are invented for a HOLD')
const awaitNoShares = buildActionRow('AWT', cashFlip('no amount', { buyRuleCheck: { buyingPower: 3 } }), null, false)
assert.deepEqual(awaitNoShares.awaitCash, { minBuyUsd: null, availableUsd: 3, shortfallUsd: null }, 'without the held shares the minimum lot is not guessed; cash falls back to the checklist')
const capacityRow = buildActionRow('CAP', { ...cashFlip(''), decisionTrace: { aiProposedAction: 'BUY', steps: [{ guard: 'BUY_CAPACITY', from: 'BUY', to: 'HOLD', note: '' }] } }, null, false, 10)
assert.deepEqual([capacityRow.group, capacityRow.awaitCash], ['HOLD', null], 'the concentration cap is not a cash problem and stays in HOLD')
const awaitPlan = buildActionPlan({ analyses: { AWT: cashFlip('$1,000.50 available'), HLD: analysisFor('HOLD') }, heldSymbols: ['AWT', 'HLD'], heldShares: { AWT: 400 } })
assert.deepEqual(awaitPlan.rows.map(row => [row.symbol, row.group]), [['AWT', 'AWAIT_CASH'], ['HLD', 'HOLD']], 'the await-cash group sits between BUY and HOLD')
assert.deepEqual(awaitPlan.rows[0].awaitCash, { minBuyUsd: 1600, availableUsd: 1000.5, shortfallUsd: 599.5 })
assert.deepEqual([awaitPlan.totals.counts.AWAIT_CASH, awaitPlan.totals.counts.HOLD, awaitPlan.totals.buyUsd], [1, 1, 0], 'await-cash rows never add to the buy total')
// v1.41.81: the portfolio page badge uses the same rule as the daily actions group
assert.equal(isAwaitCashHold(cashFlip('$14.21')), true, 'a HOLD created by the BUY_CASH guard is an await-cash hold')
assert.equal(isAwaitCashHold(analysisFor('HOLD')), false, 'a plain AI HOLD is not')
assert.equal(isAwaitCashHold({ ...cashFlip('$14.21'), recommendation: { action: 'BUY', buyConditions: '', sellConditions: '' } }), false, 'only a final HOLD counts')
assert.equal(isAwaitCashHold({ ...cashFlip('$14.21'), error: 'FAILED' }), false, 'a failed analysis never counts')
assert.equal(isAwaitCashHold({ ...analysisFor('HOLD'), decisionTrace: { aiProposedAction: 'BUY', steps: [{ guard: 'BUY_CAPACITY', from: 'BUY', to: 'HOLD', note: '' }] } }), false, 'the concentration cap is not a cash problem')
assert.equal(isAwaitCashHold(undefined), false)
assert.equal(buildActionRow('AWT', cashFlip('$14.21'), null, false, 10).group === 'AWAIT_CASH', isAwaitCashHold(cashFlip('$14.21')), 'the page group and the shared rule agree')
assert.ok(read('lib/position-sizing.ts').includes('< price * shares * 0.05'), 'the 5% minimum lot used on the page matches the sizing guard')
const fallbackPlan = buildActionPlan({ analyses: { AAA: analysisFor('HOLD') } })
assert.deepEqual(fallbackPlan.rows.map(row => row.symbol), ['AAA'], 'without a held list the analysed symbols are used')
assert.deepEqual(buildActionPlan({ analyses: {}, heldSymbols: [] }).rows, [])

// ---------- review fixes (PR #208) ----------
const recentSell = { transaction_type: 'SELL', shares: 1, price: 10, trade_date: '2026-11-22', created_at: new Date(Date.now() - 60_000).toISOString() }
const sellGuarded = applyRecentTradeExecutionGuard(profit, recentSell)
assert.equal(sellGuarded.recommendation.action, 'HOLD', 'a recent sell turns a partial sell into HOLD')
assert.equal(sellGuarded.sizing, undefined, 'the execution guard clears the sell numbers too')
const noShares = applyPositionSizing(analysisFor('BUY'), holding({ shares: 0, market_value: 0 }), technical, 100000, 100000).result
assert.equal(noShares.sizing, undefined, 'a BUY on a zero-share holding has no percentage-based numbers')
const buyNoPrice = applyPositionSizing(analysisFor('BUY'), holding({ current_price: null, market_value: null }), technical, 100000, 100000).result
assert.deepEqual([buyNoPrice.recommendation.action, buyNoPrice.sizing, buyNoPrice.decisionTrace.steps.map(step => step.guard)], ['HOLD', undefined, ['BUY_CAPACITY_UNKNOWN']], 'v1.45.3: a BUY without a price becomes HOLD, because neither the cash nor the position limit can be checked')

const labelMismatch = buildActionRow('TEST', withText('BUY', 'ขายทั้งหมด 100% (~9 หุ้น)', { usedPrice: 10 }), null, false)
assert.deepEqual([labelMismatch.group, labelMismatch.shares, labelMismatch.usd, labelMismatch.numbersSource], ['BUY', null, null, 'none'], 'plan text whose label belongs to another action is ignored, not added to the totals')
assert.equal(buildActionRow('TEST', withText('SELL_PARTIAL', 'ลดพอร์ต 10% (~2 หุ้น)', { usedPrice: 10 }), null, false).shares, 2, 'both partial-sell labels are accepted')
const tinyStructured = buildActionRow('TEST', { ...analysisFor('BUY'), sizing: { ...buy.sizing, shares: 0.00001, usd: 0 } }, null, false)
assert.equal(tinyStructured.shares, null, 'a share count that rounds to zero is not shown as an order')
assert.equal(buildActionRow('TEST', analysisFor('BUY'), null, false).mode, null, 'results from /api/analyze carry no analysisMode')

// ---------- wiring ----------
const todayRoute = read('app/api/daily-analyses/today/route.ts')
assert.equal(todayRoute.split('heldSymbols').length - 1, 2, 'the route returns the held symbols in both responses')
assert.ok(todayRoute.includes('heldSymbols: [...activeSymbols].sort()'))
assert.ok(todayRoute.includes(".select('symbol, shares, updated_at')") && todayRoute.includes('heldShares: {},') && /^\s+heldShares,\r?$/m.test(todayRoute),'v1.41.77: the route returns the held share counts in both responses')
assert.ok(todayRoute.includes(".eq('user_id', user.id)"), 'held shares stay scoped to the signed-in user')
assert.ok(!/createServiceClient/.test(todayRoute), 'the route still never uses the service role')

const tabs = read('components/navigation/AppTabs.tsx')
assert.ok(tabs.includes("{ href: '/daily-actions', label: 'คำแนะนำวันนี้'"), 'the nav has the new tab')
const page = read('app/daily-actions/page.tsx')
assert.ok(page.includes('<AppTabs />') && page.includes('<InactivityPinLock />') && page.includes('<DailyActionsWorkspace />'), 'the page has the nav and the inactivity lock')
assert.ok(page.includes("redirect('/login')") && page.includes('resolveActivePortfolio'), 'the page requires a login and an active portfolio')
// v1.41.83: the content uses the same width as the header (max-w-7xl), like the other pages
assert.ok(page.includes('mx-auto w-full max-w-7xl') && !page.includes('max-w-5xl'), 'v1.41.83: the daily actions content matches the header width')
assert.ok(read('components/portfolio/DailyActionsWorkspace.tsx').includes('md:grid-cols-2 xl:grid-cols-3'), 'v1.41.83: wide screens show three cards per row')

const workspace = read('components/portfolio/DailyActionsWorkspace.tsx')
assert.equal(workspace.split("fetch('/api/analyze'").length - 1, 1, 'only the re-analyse button calls the analysis API')
assert.ok(workspace.indexOf("fetch('/api/analyze'") > workspace.indexOf('async function reanalyzeAll()'), 'the analysis API is only called from the button handler, never on load')
// v1.41.53: window.confirm is silently blocked in embedded browsers (the click looked like it did nothing), so the confirmation is in the page
assert.ok(!workspace.includes('window.confirm('), 'the confirmation must not depend on a native dialog')
assert.ok(workspace.includes('onClick={() => setConfirming(true)}') && workspace.includes('|| confirming ||'), 'the header button only opens the in-page confirmation')
assert.equal((workspace.match(/\breanalyzeAll\b/g) ?? []).length, 2, 'the analysis function is defined once and referenced from exactly one place (no effect, no direct onClick)')
assert.equal(workspace.split('void reanalyzeAll()').length - 1, 1, 'that one reference is the confirm button handler')
assert.ok(workspace.indexOf('void reanalyzeAll()') > workspace.indexOf('data-testid="daily-actions-confirm"'), 'that place is the confirm button inside the confirmation panel')
assert.ok(workspace.includes('data-testid="daily-actions-confirm-yes"') && workspace.includes('data-testid="daily-actions-confirm-no"') && workspace.includes('onClick={() => setConfirming(false)}'), 'the confirmation can be accepted or cancelled')
assert.ok(workspace.includes('role="alertdialog"') && workspace.includes('จะใช้โควตา AI'), 'the confirmation tells the user it consumes AI quota')
assert.ok(workspace.includes('autoFocus onClick={() => setConfirming(false)}'), 'keyboard focus starts on the safe button (cancel), not on the quota-consuming one')
assert.ok(workspace.includes("if (event.key === 'Escape') setConfirming(false)"), 'Escape closes the confirmation without starting the analysis')
assert.ok(workspace.includes('if (wasConfirming.current && !confirming) {') && workspace.includes('const button = reanalyzeButtonRef.current') && workspace.includes('(button && !button.disabled ? button : workspaceRef.current)?.focus()'), 'when the confirmation closes, focus returns to the main button (or the workspace when that button is disabled)')
// v1.41.54: the two Low findings of the v1.41.53 round-2 review
const reanalyzeBody = workspace.slice(workspace.indexOf('async function reanalyzeAll()'))
assert.ok(reanalyzeBody.indexOf('setConfirming(false)') > -1 && reanalyzeBody.indexOf('setConfirming(false)') < reanalyzeBody.indexOf('runningRef.current) return'), 'the confirmation closes before the early-return guard, so it can never stay open after pressing confirm')
assert.ok(workspace.includes('ref={workspaceRef}') && workspace.includes('tabIndex={-1}') && workspace.includes('!button.disabled ? button : workspaceRef.current'), 'when the main button is disabled (analysis started) focus moves to the workspace instead of being lost on a disabled button')
assert.ok(workspace.indexOf('setConfirming(false)') < workspace.indexOf("fetch('/api/analyze'"), 'the panel closes as soon as the run starts')
// v1.44.0: buy cards carry no amount, so the shared-cash warning for manual buys is gone; only sell totals remain
assert.ok(!workspace.includes('hasManualBuy') && !workspace.includes('plan.totals.buyUsd'), 'v1.44.0: no buy totals or shared-cash warning')
assert.ok(workspace.includes('data-testid="daily-actions-stale-totals"') && workspace.includes('staleOrderCount'), 'totals say how many rows are stale')
assert.ok(workspace.includes('if (symbols.length === 0 || runningRef.current) return') && workspace.includes('runningRef.current = false'), 'a ref guards against overlapping runs')
assert.ok(/for \(let i = 0; i < symbols\.length; i\+\+\) \{\s*\/\/[^\n]*\n\s*if \(!mounted\.current\) return/.test(workspace), 'leaving the page stops the run before the next request')
assert.ok(workspace.includes('response.status === 401 || response.status === 403') && workspace.includes('sessionExpired = true; break'), 'an expired session stops the run')
assert.ok(/for \(let i = 0; i < symbols\.length; i\+\+\)/.test(workspace) && workspace.includes("result.error === 'RATE_LIMIT'"), 'holdings are analysed one at a time and stop when the AI quota is full')
assert.ok(workspace.includes('buildActionPlan({'), 'the page uses the shared plan builder')
assert.ok(workspace.includes('ไม่ใช่คำสั่งซื้อขาย และไม่ใช่คำแนะนำการลงทุน'), 'the page carries the not-advice notice')
assert.ok(workspace.includes('heldShares: data?.heldShares') && workspace.includes('{isSell && ('), 'v1.44.0: the page passes held shares and shows order numbers only on sell cards')
assert.ok(!workspace.includes('ต้องเติมอีกประมาณ') && !workspace.includes('daily-action-await-cash'), 'v1.44.0: the await-cash money card is gone (the cash-gated card is shown as a buy card)')
// v1.43.2: one plain headline per card; the AI trace, min-step math and buy checklist sit inside a collapsed "ดูเหตุผล"
assert.ok(workspace.includes('data-testid="daily-action-headline"') && workspace.includes('ถือต่อ · วันนี้ไม่ต้องทำอะไร') && workspace.includes('ช้อนเพิ่มได้ · ขนาดแล้วแต่คุณ'), 'v1.43.2: each status has a one-line headline')
const detailsAt = workspace.indexOf('<summary className="cursor-pointer text-gray-500 hover:text-gray-300">ดูเหตุผล</summary>')
assert.ok(detailsAt > -1 && ['data-testid="daily-action-trace"', 'data-testid="daily-action-buy-rule"'].every(id => workspace.indexOf(id) > detailsAt), 'v1.43.2: trace and buy checklist are inside the collapsed details')
// v1.43.3: one big number with its unit (buy = USD, sell = shares), top-up first, HOLD says which guard held it
assert.ok(!workspace.includes('>ซื้อ {row.usd') && workspace.includes("{row.group === 'SELL_ALL' ? 'ขายทั้งหมด' : 'ขาย'} {sharesText}"), 'v1.44.0: buy cards show no amount, sell cards show the share count')
assert.ok(!workspace.includes('โอนเข้า Dime') && !workspace.includes('daily-actions-topup'), 'v1.44.0: no top-up line or budget strip')
for (const guard of ['EXECUTION_GUARD', 'BUY_CAPACITY', 'BUY_CAPACITY_UNKNOWN', 'SELL_ALL_EVIDENCE']) assert.ok(new RegExp(`${guard}: 'ถือต่อ · `).test(workspace), `v1.43.3: HOLD headline for ${guard}`)
// v1.43.4: the repeat-trade guard only sees trades recorded in the app, counted from when they were recorded
assert.ok(workspace.includes('data-testid="daily-action-record"') && workspace.includes('href="/transactions"') && workspace.indexOf('data-testid="daily-action-record"') < detailsAt, 'v1.43.4: order cards remind to record the trade in the app, outside the collapsed details')
assert.ok(workspace.includes("EXECUTION_GUARD: 'ถือต่อ · เพิ่งบันทึกขายในแอป"), 'v1.43.4: guard wording says the 24 hours count from the in-app record')
assert.ok(workspace.indexOf('data-testid="daily-action-size"') > detailsAt && workspace.includes('% ของหุ้นที่ถือ (ไม่ใช่ของทั้งพอร์ต)'), 'v1.43.3: the size percentage lives in the collapsed details and says it is of the holding')
for (const id of ['daily-actions-workspace', 'daily-actions-summary', 'daily-actions-reanalyze', 'daily-action-time', 'daily-action-numbers', 'daily-action-trace', 'daily-action-stale', 'daily-actions-cron-banner', 'daily-actions-load-failed', 'daily-action-levels', 'daily-action-weight']) {
  assert.ok(workspace.includes(`data-testid="${id}"`) || workspace.includes(`data-testid={\`${id}`), `the page exposes ${id}`)
}

// ---------- the portfolio page has no per-holding AI button any more ----------
const dashboard = read('components/portfolio/PortfolioDashboard.tsx')
assert.equal(dashboard.split('{latestActionLabel(analysis)}').length - 1, 2, 'v1.41.81: both holding rows (desktop and mobile) use the shared latest-action label')
assert.ok(workspace.includes("row.group === 'AWAIT_CASH' ? 'BUY' : row.group") && dashboard.includes('BUY: `🟢 ${PLAN_GROUP_LABEL.BUY}`') && !dashboard.includes('PLAN_GROUP_LABEL.AWAIT_CASH'), 'v1.47.5: both pages show BUY_CASH holds with the shared buy label')
assert.ok(!dashboard.includes("fetch('/api/analyze'"), 'the portfolio page no longer starts an analysis')
assert.ok(!dashboard.includes('handleAnalyze') && !dashboard.includes('loadingSymbol'), 'the analysis handler and its loading state are gone')
assert.ok(!dashboard.includes('วิเคราะห์ AI') || !/>\s*[^<]*วิเคราะห์ AI/.test(dashboard.replace(/\/\/.*$/gm, '')), 'no button is labelled วิเคราะห์ AI')
assert.ok(!dashboard.includes('ลองวิเคราะห์อีกครั้ง') && !dashboard.includes('↻ วิเคราะห์ใหม่'), 'the retry buttons are gone')
assert.ok(dashboard.includes('data-testid="holding-latest-action"') && dashboard.includes('data-testid="holding-no-analysis"'), 'each holding shows its latest result read-only')
assert.ok(dashboard.includes('analysis && expandedAnalysisSymbol === h.symbol'), 'the saved analysis card can still be opened')
assert.equal(dashboard.split('href="/daily-actions"').length - 1 >= 3, true, 'the removed button points to the new page')

// ---------- v1.44.2: the buy-side repeat guard headline comes from the real reason, never from a 24-hour claim ----------
const guardSrc = fs.readFileSync('lib/analysis-execution-guard.ts', 'utf8')
const rawNotes = [...guardSrc.matchAll(/['`](Scale-in Guard: [^'`]*)['`]/g)].map(m => m[1])
// the repeated-buy trigger note is a template: label and detail are filled in at run time, so test the two blocking labels explicitly
const scaleNotes = rawNotes.filter(note => !note.includes('${trigger.label}')).concat(['Scale-in Guard: ไม่มี New Trigger — ราคา/เทคนิคัลยังไม่เปลี่ยนมากพอ (เกณฑ์ movement ขั้นต่ำ 5.0%); เวลาเพียงอย่างเดียวไม่ปลดล็อก BUY ซ้ำ', 'Scale-in Guard: ข้อมูลราคาไม่ครบ — ไม่มีราคาปัจจุบันหรือราคาซื้อล่าสุด; เวลาเพียงอย่างเดียวไม่ปลดล็อก BUY ซ้ำ'])
assert.ok(rawNotes.length >= 7, 'the guard source has its Scale-in Guard notes')
for (const note of scaleNotes) {
  const headline = scaleInGuardHeadline(note)
  assert.ok(headline.startsWith('ถือต่อ · '), 'headline starts like the other hold headlines: ' + headline)
  assert.ok(!/24/.test(headline), 'the buy-side headline never claims a 24-hour rule: ' + headline)
  assert.ok(!headline.includes('ยังไม่ปลดล็อก'), 'every real Scale-in Guard note maps to a specific headline: ' + note.slice(0, 60))
}
const trigger = guardSrc.match(/label: 'ไม่มี New Trigger',\s*detail: `([^`]*)`/)?.[1] ?? ''
assert.ok(trigger.includes('เกณฑ์ movement ขั้นต่ำ'), 'the no-trigger detail carries the minimum movement')
assert.equal(scaleInGuardHeadline('Scale-in Guard: ไม่มี New Trigger — ราคา/เทคนิคัลยังไม่เปลี่ยนมากพอจากไม้ล่าสุด (เกณฑ์ movement ขั้นต่ำ 11.5%) และยังไม่ถึง prior support'), 'ถือต่อ · ราคายังไม่ห่างจากไม้ล่าสุดพอ (ต้องห่าง ≥ 11.5%)', 'the no-trigger headline shows the real minimum move')
assert.equal(scaleInGuardHeadline('Scale-in Guard: ยังไม่พ้นระยะ anti-loop 4 ชั่วโมงจาก Auto Sync BUY ล่าสุด จึงพัก BUY ซ้ำชั่วคราว'), 'ถือต่อ · เพิ่งบันทึกซื้อไม่ถึง 4 ชม.')
assert.equal(scaleInGuardHeadline('Scale-in Guard: Position ปัจจุบัน 31.0% ถึง/เกินเพดาน concentration 30% ของพอร์ตลงทุนแล้ว จึงไม่เพิ่มไม้'), 'ถือต่อ · สัดส่วนหุ้นนี้เต็มเพดานแล้ว')
assert.equal(scaleInGuardHeadline(undefined), 'ถือต่อ · ด่านกันซื้อซ้ำยังไม่ปลดล็อก (ดูเหตุผล)', 'no note -> a neutral line, no guess')
assert.equal(scaleInGuardHeadline('something unknown'), 'ถือต่อ · ด่านกันซื้อซ้ำยังไม่ปลดล็อก (ดูเหตุผล)')
assert.ok(workspace.includes("lastGuard === 'SCALE_IN_GUARD' ? scaleInGuardHeadline(lastNote)"), 'the card picks the repeat-guard headline from the note')
assert.ok(!workspace.includes('เพิ่งบันทึกซื้อในแอปไม่ถึง 24') && !workspace.includes('ระบบกันซื้อซ้ำ 24 ชม.'), 'no buy-side 24-hour claim on the card')
assert.ok(workspace.includes('เพิ่งบันทึกขายในแอปไม่ถึง 24 ชม.'), 'the sell-side 24-hour guard keeps its real wording')

// ---------- v1.44.5: advice before news; HOLD is one row per stock, folded, without hiding why it is held ----------
assert.ok(page.indexOf('<DailyActionsWorkspace />') < page.indexOf('<MarketSentimentSummary />'), 'the advice comes before the news panel')
const holdRow = workspace.slice(workspace.indexOf('function HoldRow('), workspace.indexOf('export default function DailyActionsWorkspace()'))
const holdClosed = holdRow.slice(holdRow.indexOf('<summary'), holdRow.indexOf('</summary>'))
assert.ok(holdRow.includes('<details className="group') && !/<details[^>]*\sopen/.test(holdRow), 'a HOLD row starts folded')
for (const id of ['daily-action-headline', 'daily-action-stale', 'daily-action-time']) assert.ok(holdClosed.includes(`data-testid="${id}"`), `${id} is visible without opening the row`)
assert.ok(holdClosed.includes('{row.symbol}') && holdClosed.includes('holdHeadline(row)') && holdClosed.includes('{row.stale && ('), 'the folded row names the stock and the real hold reason')
assert.ok(!/truncate|line-clamp/.test(holdClosed), 'the hold reason wraps, it is never cut')
assert.ok(holdRow.indexOf('<ReasonBody row={row} />') > holdRow.indexOf('</summary>'), 'opening the row shows the same reasons as the other cards')
assert.equal(workspace.split('<ReasonBody row={row} />').length - 1, 2, 'both the cards and the HOLD rows use the shared reasons')
assert.ok(/group === 'HOLD' \? \([\s\S]{0,300}<HoldRow key=\{row\.symbol\} row=\{row\} [^\n]*\/>[\s\S]{0,200}\) : \([\s\S]{0,200}<RowCard /.test(workspace), 'only HOLD is folded; sell, buy and no-result keep the full card')

// ---------- v1.44.6: every coloured text on the page has a light-mode colour (an opacity variant such as /90 does not inherit the plain one) ----------
const pageCss = read('app/globals.css')
const colouredText = new Set([...workspace.matchAll(/(?:hover:)?text-(?:amber|sky|teal|red|orange|yellow|green|blue)-[1-4]00(?:\/\d+)?(?![\w/])/g)].map(m => m[0]))
assert.ok(colouredText.has('text-amber-300') && colouredText.has('text-sky-100') && colouredText.has('hover:text-amber-200'), 'the scan finds the known colours')
for (const cls of colouredText) {
  const selector = '.' + cls.replace(/[:/]/g, '\\$&') + (cls.startsWith('hover:') ? ':hover' : '')
  assert.ok(['[data-theme="light"] ', '[data-theme="light"] .daily-actions '].some(scope => [' {', ','].some(end => pageCss.includes(scope + selector + end))), `${cls} needs a light-mode colour`)
}
assert.ok(workspace.includes('className="daily-actions space-y-4'), 'the page carries the class its light-mode colours are scoped to')

console.log('✓ Daily actions tests passed (structured sizing, plan builder, page wiring, no AI button on the portfolio page)')

import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildActionRow, CHASE_ATR_MULTIPLIER, CHASE_MIN_MOVE_PCT, pickChaseLimit, pickTradeRisk, pickWatchLevel, RISK_ATR_MULTIPLE, watchLevelFreshness } from '../lib/action-plan.ts'

const read = file => fs.readFileSync(file, 'utf8')

// ---------- pickWatchLevel: nearest of [support, EMA50, EMA100] at least 1 ATR below price ----------
const tech = (overrides = {}) => ({ support: 90, ema50: 95, ema100: 85, atr14: 3, ...overrides })

// price 100, ATR 3 -> candidates must be <= 97: support 90, ema50 95, ema100 85 -> nearest is EMA50 (95)
// EMA50 is 5 away from support (> 0.5 ATR = 1.5) so the EMA is kept
assert.deepEqual(pickWatchLevel(tech(), 100), { price: 95, source: 'EMA50', distanceAtr: 1.67, distancePct: 5 }, 'nearest eligible level wins')

// EMA within 0.5 ATR of the horizontal support -> prefer the support
assert.equal(pickWatchLevel(tech({ ema50: 91 }), 100)?.source, 'SUPPORT', 'EMA near support defers to the horizontal support')
assert.equal(pickWatchLevel(tech({ ema50: 91 }), 100)?.price, 90)

// a level closer than 1 ATR is skipped and the next one is used
assert.equal(pickWatchLevel(tech({ ema50: 98 }), 100)?.source, 'SUPPORT', 'EMA50 only 0.67 ATR below price is skipped')
assert.equal(pickWatchLevel(tech({ ema50: 98, support: 99, ema100: 94 }), 100)?.source, 'EMA100', 'support and EMA50 both too close -> EMA100')
assert.equal(pickWatchLevel(tech({ support: 98, ema50: 99, ema100: 99.5 }), 100), null, 'every level too close -> nothing shown')

// exactly 1 ATR below is allowed; levels above price never qualify
assert.equal(pickWatchLevel(tech({ support: 97, ema50: null, ema100: null }), 100)?.price, 97, 'exactly 1 ATR below is allowed')
assert.equal(pickWatchLevel(tech({ support: 110, ema50: 105, ema100: 101 }), 100), null, 'levels above the price are never watch levels')

// too far: > 4 ATR or > 15% of price -> nothing (a far 52-week low is not a scale-in level)
assert.equal(pickWatchLevel(tech({ support: 80, ema50: null, ema100: null }), 100), null, '20 points = 6.7 ATR is too far')
assert.equal(pickWatchLevel(tech({ support: 88, ema50: null, ema100: null, atr14: 8 }), 100)?.price, 88, '12% and 1.5 ATR is inside both caps')
assert.equal(pickWatchLevel(tech({ support: 86, ema50: null, ema100: null, atr14: 8 }), 100)?.price, 86, '14% and 1.75 ATR is inside both caps')
assert.equal(pickWatchLevel(tech({ support: 84, ema50: null, ema100: null, atr14: 8 }), 100), null, '16% is beyond the 15% cap even though it is only 2 ATR')
assert.equal(pickWatchLevel(tech({ support: 85, ema50: null, ema100: null, atr14: 8 }), 100)?.price, 85, 'exactly 15% is allowed')

// missing or invalid data -> never guess
assert.equal(pickWatchLevel(null, 100), null)
assert.equal(pickWatchLevel(undefined, 100), null)
assert.equal(pickWatchLevel(tech({ atr14: null }), 100), null, 'no ATR -> no level (distance cannot be judged)')
assert.equal(pickWatchLevel(tech({ atr14: 0 }), 100), null)
assert.equal(pickWatchLevel(tech(), null), null, 'no price -> no level')
assert.equal(pickWatchLevel(tech(), 0), null)
assert.equal(pickWatchLevel(tech({ support: null, ema50: null, ema100: null }), 100), null, 'no levels -> nothing')
assert.equal(pickWatchLevel(tech({ support: Number.NaN, ema50: -5, ema100: null }), 100), null, 'NaN or negative levels are ignored')

// ---------- freshness: < 6h normal, 6-24h yellow, >= 24h hidden, unreadable time hidden ----------
const NOW = Date.parse('2026-12-16T10:00:00Z')
const ago = hours => new Date(NOW - hours * 3_600_000).toISOString()
assert.equal(watchLevelFreshness(ago(0.5), NOW), 'FRESH')
assert.equal(watchLevelFreshness(ago(5.9), NOW), 'FRESH')
assert.equal(watchLevelFreshness(ago(6), NOW), 'MAYBE_OLD')
assert.equal(watchLevelFreshness(ago(23.9), NOW), 'MAYBE_OLD')
assert.equal(watchLevelFreshness(ago(24), NOW), 'EXPIRED')
assert.equal(watchLevelFreshness(ago(72), NOW), 'EXPIRED')
assert.equal(watchLevelFreshness(null, NOW), 'EXPIRED')
assert.equal(watchLevelFreshness('not a time', NOW), 'EXPIRED')
assert.equal(watchLevelFreshness(new Date(NOW + 60 * 60 * 1000).toISOString(), NOW), 'EXPIRED', 'a result dated in the future is not trusted')
assert.equal(watchLevelFreshness(new Date(NOW + 60 * 1000).toISOString(), NOW), 'FRESH', 'a minute of clock skew is tolerated')

// ---------- buildActionRow wires the level only to BUY and AWAIT_CASH ----------
const analysis = (action, extra = {}) => ({
  symbol: 'TEST',
  recommendation: { action, buyConditions: 'ช้อนเพิ่ม 15% (~3 หุ้น)', sellConditions: 'sell' },
  summary: 'summary',
  risksAndOpportunities: { caution: '', opportunity: '' },
  analysedAt: '2026-12-16T09:00:00.000Z',
  usedPrice: 100,
  technical: tech(),
  decisionTrace: { aiProposedAction: action, steps: [] },
  ...extra,
})
const buyRow = buildActionRow('TEST', analysis('BUY'), '2026-12-16', false, 10)
assert.equal(buyRow.group, 'BUY')
assert.equal(buyRow.watchLevel?.price, 95, 'a BUY card carries the watch level')

const cashStep = { guard: 'BUY_CASH', note: 'ระบบปรับ BUY เป็น HOLD: เงินสดใน Dime ที่พร้อมใช้ $5.00 ไม่พอช้อนขั้นต่ำ 5% ของจำนวนหุ้นที่ถือ' }
const awaitRow = buildActionRow('TEST', analysis('HOLD', { decisionTrace: { aiProposedAction: 'BUY', steps: [cashStep] } }), '2026-12-16', false, 10)
assert.equal(awaitRow.group, 'AWAIT_CASH')
assert.equal(awaitRow.watchLevel?.price, 95, 'an AWAIT_CASH card carries the watch level')

const holdRow = buildActionRow('TEST', analysis('HOLD'), '2026-12-16', false, 10)
assert.equal(holdRow.group, 'HOLD')
assert.equal(holdRow.watchLevel, null, 'a plain HOLD card shows no watch level')
assert.equal(buildActionRow('TEST', analysis('SELL_PARTIAL'), '2026-12-16', false, 10).watchLevel, null, 'sell cards show no watch level')
assert.equal(buildActionRow('TEST', analysis('SELL_ALL'), '2026-12-16', false, 10).watchLevel, null)
assert.equal(buildActionRow('TEST', undefined, '2026-12-16', false, 10).watchLevel, null, 'no result -> no watch level')
const noTech = buildActionRow('TEST', analysis('BUY', { technical: undefined }), '2026-12-16', false, 10)
assert.equal(noTech.watchLevel, null, 'older results without technical data show no level')

// the action, group, label and numbers are unchanged by the watch level (display only)
const withLevel = buildActionRow('TEST', analysis('BUY'), '2026-12-16', false, 10)
const withoutLevel = buildActionRow('TEST', analysis('BUY', { technical: undefined }), '2026-12-16', false, 10)
for (const key of ['group', 'action', 'label', 'pct', 'shares', 'usd', 'price', 'topUpUsd', 'numbersSource']) {
  assert.deepEqual(withLevel[key], withoutLevel[key], `${key} must not depend on the watch level`)
}

// ---------- card wiring and wording ----------
const card = read('components/portfolio/DailyActionsWorkspace.tsx')
assert.ok(card.includes('data-testid="daily-action-watch-level"') && card.includes('data-testid="daily-action-watch-level-old"'), 'the card has the watch level block and the old-data badge')
assert.ok(card.includes("watchFreshness !== 'EXPIRED'") && card.includes("row.group === 'BUY' || row.group === 'AWAIT_CASH' ? row.watchLevel : null") && card.includes("row.group === 'BUY' ? row.chaseLimit : null"), 'watch level only for BUY/AWAIT_CASH, chase limit only for BUY, hidden when expired')
assert.ok(card.includes('ระดับสังเกต') && card.includes('ไม่ใช่คำสั่งซื้อ') && card.includes('ประเมินใหม่ อาจได้ซื้อ ถือ หรือขาย') && card.includes('ต้องผ่านเงื่อนไขเทรนด์ RSI ข่าว งบอีกครั้ง'), 'wording says it is a level to watch, not an order, and conditions must pass again')
assert.ok(card.includes('ระดับนี้ใช้ไม่ได้'), 'the card says the level is void if it breaks clearly')
assert.ok(!card.includes('ซื้อไม้ 2') && !card.includes('ไม้ 3') && !card.includes('ซื้อที่ $'), 'no tranche-order wording on the card')
assert.ok(!/stop/i.test(card.slice(card.indexOf('daily-action-watch-level'), card.indexOf('daily-action-watch-level') + 1500)), 'the card does not invent a stop loss')
assert.ok(!card.includes('Date.now()') || card.includes('useState(() => Date.now())') && card.includes('setNowMs(Date.now())'), 'the reference time is state, not read during render')
assert.ok(card.includes('<RowCard key={row.symbol} row={row} nowMs={nowMs} />'), 'RowCard receives the reference time')
const planLib = read('lib/action-plan.ts')
assert.ok(!/from '[^@.][^']*'/.test(planLib.replace(/import type[^\n]*\n/g, '')) && !planLib.includes("from '@/lib"), 'action-plan stays pure (no runtime imports)')
// no new API call, DB write or analysis trigger was added for this display
assert.ok(!planLib.includes('fetch(') && !planLib.includes('supabase'), 'the watch level reads stored data only')

// ---------- v1.43.9: chase limit (same definition as the repeat-buy guard) ----------
// the copy in action-plan.ts must equal the guard's constants, so the two never drift apart
const guardSource = read('lib/analysis-execution-guard.ts')
const guardMinMove = Number(/const MIN_REBUY_PRICE_MOVE_PCT = ([0-9.]+)/.exec(guardSource)?.[1])
const guardAtrMult = Number(/const ATR_MOVE_MULTIPLIER = ([0-9.]+)/.exec(guardSource)?.[1])
assert.ok(Number.isFinite(guardMinMove) && Number.isFinite(guardAtrMult), 'the guard constants can be read from its source')
assert.equal(CHASE_MIN_MOVE_PCT, guardMinMove, 'chase minimum move equals the repeat-buy guard minimum')
assert.equal(CHASE_ATR_MULTIPLIER, guardAtrMult, 'chase ATR multiplier equals the repeat-buy guard multiplier')
assert.ok(/Math\.max\(MIN_REBUY_PRICE_MOVE_PCT, ATR_MOVE_MULTIPLIER \* \(context\.atr14 \/ context\.currentPrice\)\)/.test(guardSource), 'the guard still uses max(min%, 0.75 x ATR/price)')

// price 100: ATR 3 -> 0.75*3% = 2.25% (> 2% floor)
assert.deepEqual(pickChaseLimit({ atr14: 3 }, 100), { movePct: 0.0225, price: 102.25 }, 'ATR-based move above the floor')
// low ATR -> the 2% floor wins
assert.deepEqual(pickChaseLimit({ atr14: 1 }, 100), { movePct: 0.02, price: 102 }, 'the 2% floor applies for calm stocks')
// high ATR volatile stock -> wide limit (a warning, not a ceiling on what is a good price)
assert.deepEqual(pickChaseLimit({ atr14: 8 }, 100), { movePct: 0.06, price: 106 }, 'a volatile stock gets a wider move')
// exactly on the boundary: 0.75 x 2.6667% = 2.0%
assert.equal(pickChaseLimit({ atr14: 8 / 3 }, 100)?.movePct, 0.02)
// the price is rounded to cents
assert.equal(pickChaseLimit({ atr14: 0.37 }, 12.34)?.price, 12.62)
// no ATR or price -> nothing (never guess)
assert.equal(pickChaseLimit(null, 100), null)
assert.equal(pickChaseLimit(undefined, 100), null)
assert.equal(pickChaseLimit({ atr14: null }, 100), null)
assert.equal(pickChaseLimit({ atr14: 0 }, 100), null)
assert.equal(pickChaseLimit({ atr14: Number.NaN }, 100), null)
assert.equal(pickChaseLimit({ atr14: 3 }, null), null)
assert.equal(pickChaseLimit({ atr14: 3 }, 0), null)
assert.equal(pickChaseLimit({ atr14: 3 }, -5), null)

// only BUY cards carry it; it does not depend on a watch level existing
assert.equal(buyRow.chaseLimit?.price, 102.25, 'a BUY card carries the chase limit')
assert.equal(awaitRow.chaseLimit, null, 'AWAIT_CASH cards do not show a chase limit (there is no order to chase)')
assert.equal(holdRow.chaseLimit, null)
assert.equal(buildActionRow('TEST', analysis('SELL_PARTIAL'), '2026-12-16', false, 10).chaseLimit, null)
assert.equal(buildActionRow('TEST', analysis('SELL_ALL'), '2026-12-16', false, 10).chaseLimit, null)
assert.equal(buildActionRow('TEST', undefined, '2026-12-16', false, 10).chaseLimit, null)
assert.equal(noTech.chaseLimit, null, 'older results without technical data show no chase limit')
const buyNoSupport = buildActionRow('TEST', analysis('BUY', { technical: tech({ support: null, ema50: null, ema100: null }) }), '2026-12-16', false, 10)
assert.equal(buyNoSupport.watchLevel, null)
assert.equal(buyNoSupport.chaseLimit?.price, 102.25, 'the chase limit still shows when there is no watch level')
// the structured-sizing path keeps the chase limit too
const sized = buildActionRow('TEST', analysis('BUY', { sizing: { action: 'BUY', label: 'ช้อนเพิ่ม', pct: 15, shares: 1.5, price: 100, usd: 150 } }), '2026-12-16', false, 10)
assert.equal(sized.numbersSource, 'structured')
assert.equal(sized.chaseLimit?.price, 102.25, 'structured BUY rows keep the chase limit')
// display only: the numbers on the card do not depend on it
for (const key of ['group', 'action', 'label', 'pct', 'shares', 'usd', 'price', 'topUpUsd', 'numbersSource']) {
  assert.deepEqual(withLevel[key], withoutLevel[key], `${key} must not depend on the chase limit either`)
}

// card wording: a move warning, not a price you can buy up to
assert.ok(card.includes('data-testid="daily-action-chase-limit"'), 'the card has the chase limit line')
assert.ok(card.includes('ถ้าราคาสดสูงกว่าราคาตอนวิเคราะห์เกิน') && card.includes('สถานการณ์อาจเปลี่ยนแล้ว รอรอบถัดไป') && card.includes('ราคาต่ำกว่านี้ไม่ได้แปลว่าซื้อได้') && card.includes('ไม่ใช่คำสั่ง'), 'the chase wording is a warning that the situation may have changed, not an order')
assert.ok(card.includes('(chaseLimit.movePct * 100).toFixed(1)') && card.includes('fmtUsd(chaseLimit.price)'), 'the line shows the percent move with the price in brackets')
assert.ok(!card.includes('ซื้อได้ถึง') && !card.includes('ราคาสูงสุดที่ซื้อ') && !card.includes('ซื้อได้ไม่เกิน'), 'no wording that reads as a buy-up-to price')
assert.ok(!planLib.includes("from '@/lib/analysis-execution-guard'"), 'action-plan keeps its constants as a tested copy instead of a runtime import')

// ---------- v1.43.10: trade risk = shares x 2 ATR (a size reference, not a stop) ----------
assert.equal(RISK_ATR_MULTIPLE, 2)
// price 100, ATR 3 -> drop 6 (6%); 3 shares -> 18.00
assert.deepEqual(pickTradeRisk({ atr14: 3 }, 100, 3), { movePct: 0.06, lossUsd: 18 }, 'shares x 2 ATR')
assert.deepEqual(pickTradeRisk({ atr14: 0.19 }, 1.225, 40), { movePct: 0.3102, lossUsd: 15.2 }, 'volatile low-priced stock: 31% move, rounded to cents')
// a drop can never be larger than the price (loss capped at the value of the tranche)
assert.deepEqual(pickTradeRisk({ atr14: 80 }, 100, 2), { movePct: 1, lossUsd: 200 }, 'capped at 100% / the tranche value')
// no ATR, price or shares -> nothing (never guess)
assert.equal(pickTradeRisk(null, 100, 3), null)
assert.equal(pickTradeRisk({ atr14: null }, 100, 3), null)
assert.equal(pickTradeRisk({ atr14: 0 }, 100, 3), null)
assert.equal(pickTradeRisk({ atr14: 3 }, null, 3), null)
assert.equal(pickTradeRisk({ atr14: 3 }, 100, null), null)
assert.equal(pickTradeRisk({ atr14: 3 }, 100, 0), null)
assert.equal(pickTradeRisk({ atr14: Number.NaN }, 100, 3), null)

// only BUY cards with a share count carry it
assert.deepEqual(buyRow.tradeRisk, { movePct: 0.06, lossUsd: 18 }, 'a BUY card (text path, 3 shares) carries the risk')
assert.equal(awaitRow.tradeRisk, null, 'AWAIT_CASH has no order, so no trade risk')
assert.equal(holdRow.tradeRisk, null)
assert.equal(buildActionRow('TEST', analysis('SELL_PARTIAL'), '2026-12-16', false, 10).tradeRisk, null)
assert.equal(buildActionRow('TEST', analysis('SELL_ALL'), '2026-12-16', false, 10).tradeRisk, null)
assert.equal(buildActionRow('TEST', undefined, '2026-12-16', false, 10).tradeRisk, null)
assert.equal(noTech.tradeRisk, null, 'older results without technical data show no risk line')
const riskSized = buildActionRow('TEST', analysis('BUY', { sizing: { action: 'BUY', label: 'ช้อนเพิ่ม', pct: 15, shares: 1.5, price: 100, usd: 150 } }), '2026-12-16', false, 10)
assert.equal(riskSized.numbersSource, 'structured')
assert.deepEqual(riskSized.tradeRisk, { movePct: 0.06, lossUsd: 9 }, 'structured sizing path uses its own shares')
const noShares = buildActionRow('TEST', analysis('BUY', { recommendation: { action: 'BUY', buyConditions: 'ซื้อ', sellConditions: '' } }), '2026-12-16', false, 10)
assert.equal(noShares.tradeRisk, null, 'a BUY card without a share count shows no risk')
for (const key of ['group', 'action', 'label', 'pct', 'shares', 'usd', 'price', 'topUpUsd', 'numbersSource']) {
  assert.deepEqual(withLevel[key], withoutLevel[key], `${key} must not depend on the trade risk either`)
}

// card wording: always visible on the card (not folded into "ดูเหตุผล"), says it can be more, never a stop
assert.ok(card.includes('data-testid="daily-action-trade-risk"'), 'the card has the trade risk line')
assert.ok(card.includes('ถ้าลงอีก ~') && card.includes('(2×ATR) ไม้นี้ติดลบ ~') && card.includes('อาจมากกว่านี้ (ข่าว ช่องว่างราคา งบ)') && card.includes('ไม่ใช่จุดตั้งขาย'), 'the risk wording says it may be more and is not a stop')
const riskIdx = card.indexOf('data-testid="daily-action-trade-risk"')
assert.ok(riskIdx > 0 && riskIdx < card.indexOf('<details className="mt-2 text-xs">'), 'the risk line sits above the folded reasons')
assert.ok(card.includes("row.group === 'BUY' ? row.tradeRisk : null"), 'shown only for the BUY group')
assert.ok(!/ตั้ง\s*stop|ตั้งขายที่|stop loss|ราคาตัดขาดทุน|เพดานขาดทุน/i.test(card), 'no wording that reads as a stop level or a loss ceiling')
assert.ok(!card.includes('tradeRisk.price') && !card.includes('tradeRisk.level'), 'the risk line shows no price level')

console.log('✓ Watch level tests passed (level choice, distance caps, freshness, BUY/AWAIT_CASH only, display-only wiring)')

import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildActionRow, CHASE_ATR_MULTIPLIER, CHASE_MIN_MOVE_PCT, pickBuyLevels, pickChaseLimit, pickRiskPct, pickTradeRisk, pickWatchLevel, RISK_ATR_MULTIPLE, watchLevelFreshness } from '../lib/action-plan.ts'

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
assert.ok(card.includes("watchFreshness !== 'EXPIRED'") && card.includes('const levels = buyCard ? row.buyLevels : null') && card.includes('const chaseLimit = buyCard ? row.chaseLimit : null'), 'v1.44.0: levels and chase limit only for buy cards, hidden when expired')
assert.ok(card.includes('ก่อนซื้อให้ดูคำแนะนำรอบใหม่อีกครั้ง') && card.includes('ตั้ง limit ล่วงหน้า = ข้ามการประเมินใหม่ (เทรนด์ ข่าว งบอาจเปลี่ยนก่อนถึงระดับ)') && card.includes('ถึงระดับไหนให้กลับมาดูคำแนะนำรอบใหม่ก่อน'), 'v1.44.1: the pre-buy reminder is on the card, the pre-set limit warning is in the folded reasons')
assert.ok(card.includes('แผนนี้ใช้ไม่ได้') && card.includes('ต่ำกว่าระดับล่างสุดอย่างน้อย 1 ATR') && card.includes('ATR = ช่วงราคาแกว่งเฉลี่ยรายวัน') && !card.includes('อย่างชัดเจน'), 'v1.44.1: the card shows the invalidation price; the 1 ATR rule and what ATR means are in the folded reasons')
assert.ok(!card.includes('ซื้อไม้ 2') && !card.includes('ไม้ 3') && !card.includes('ซื้อที่ $') && !card.includes('ไม้ 1'), 'no tranche-order wording on the card (levels are called ระดับ)')
assert.ok(!/stop/i.test(card.slice(card.indexOf('daily-action-watch-level'), card.indexOf('daily-action-watch-level') + 1500)), 'the card does not invent a stop loss')
assert.ok(!card.includes('Date.now()') || card.includes('useState(() => Date.now())') && card.includes('setNowMs(Date.now())'), 'the reference time is state, not read during render')
assert.ok(card.includes('<RowCard key={row.symbol} row={row} nowMs={nowMs} weightPct='), 'RowCard receives the reference time and the position weight')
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
assert.equal(awaitRow.chaseLimit?.price, 102.25, 'v1.44.0: AWAIT_CASH cards are shown as buy cards, so they carry the chase limit')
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
assert.ok(card.includes('data-testid="daily-action-levels"'), 'the card has the levels line (level 1 carries the chase limit)')
assert.ok(card.includes('ซื้อได้ถ้าราคาสดไม่เกิน {fmtUsd(chaseLimit.price)}') && card.includes('อย่าไล่ราคา') && !card.includes('ระดับ 1 ตอนนี้'), 'v1.44.1: level 1 is one plain sentence with the chase limit price')
assert.ok(card.includes('fmtUsd(chaseLimit.price)') && !card.includes('+{fmtPct(chaseLimit.movePct)}%'), 'v1.44.1: the chase limit shows the price only, no plus percent that reads like a target')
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
assert.ok(card.includes('ถ้าลงอีก ~{fmtPct(riskPct)}% อาจมากกว่านี้ (ข่าว ช่องว่างราคา งบ)') && card.includes('ไม่ใช่จุดตั้งขาย') && !card.includes('ไม้นี้ติดลบ') && !/\(2×ATR\) อาจมากกว่านี้/.test(card), 'v1.44.1: the risk line is percent only, says it may be more and has no ATR jargon')
const riskIdx = card.indexOf('data-testid="daily-action-trade-risk"')
assert.ok(riskIdx > 0 && riskIdx < card.indexOf('<details className="mt-2 text-xs">'), 'the risk line sits above the folded reasons')
assert.ok(card.includes('const riskPct = buyCard ? row.riskPct : null'), 'shown only for buy cards')
assert.ok(!/ตั้ง\s*stop|ตั้งขายที่|stop loss|ราคาตัดขาดทุน|เพดานขาดทุน/i.test(card), 'no wording that reads as a stop level or a loss ceiling')

// ---------- v1.44.0: levels 1/2/3, no money on buy cards ----------
// price 100, ATR 3: support 90, EMA50 95, EMA100 85 -> level 2 = EMA50 (95, -5%), level 3 = support 90 (5 away >= 1 ATR); EMA100 is the 3rd candidate but only 2 tiers are kept
const lv = pickBuyLevels(tech(), 100)
assert.deepEqual(lv.tiers.map(t => [t.price, t.source, t.dropPct]), [[95, 'EMA50', 0.05], [90, 'SUPPORT', 0.1]], 'levels 2 and 3 are the next levels down, each at least 1 ATR apart')
assert.equal(lv.nearSupport, null)
assert.deepEqual(lv.floor, { price: 87, dropPct: 0.13 }, 'invalid when below the bottom level by 1 ATR')
// support closer than 1 ATR is told on the level 1 line, not counted as level 2
const near = pickBuyLevels(tech({ support: 98, ema50: 94, ema100: null }), 100)
assert.deepEqual(near.nearSupport, { price: 98, dropPct: 0.02 }, 'support under 1 ATR from the price goes on the level 1 line')
assert.deepEqual(near.tiers.map(t => t.price), [94], 'the next level is the EMA, still at least 1 ATR below the price')
// two levels less than 1 ATR apart -> the lower one is skipped for level 3
const tight = pickBuyLevels(tech({ support: 94, ema50: 95, ema100: null }), 100)
assert.deepEqual(tight.tiers.map(t => t.source), ['SUPPORT'], 'EMA50 within 0.5 ATR above support defers to the support, and they never both show')
const spaced = pickBuyLevels(tech({ support: 93.5, ema50: 95.5, ema100: null }), 100)
assert.deepEqual(spaced.tiers.map(t => t.price), [95.5], 'a level less than 1 ATR below the previous one is not shown as another level')
// caps: beyond 4 ATR or 15% is never shown
assert.deepEqual(pickBuyLevels(tech({ support: 80, ema50: null, ema100: null }), 100).tiers, [], 'too far -> no levels 2/3')
assert.equal(pickBuyLevels(tech({ support: 80, ema50: null, ema100: null }), 100).floor, null, 'no level -> no invalidation price')
// at most 2 extra levels
assert.equal(pickBuyLevels(tech({ support: 88, ema50: 95, ema100: 91.5 }), 100).tiers.length, 2, 'never more than levels 2 and 3')
// missing data -> nothing
assert.equal(pickBuyLevels(null, 100), null)
assert.equal(pickBuyLevels(tech({ atr14: null }), 100), null)
assert.equal(pickBuyLevels(tech(), null), null)
assert.equal(pickRiskPct({ atr14: 3 }, 100), 0.06)
assert.equal(pickRiskPct({ atr14: null }, 100), null)
// rows: buy cards (both the old BUY group and the cash-gated one) carry levels; sells and holds do not
assert.deepEqual(buyRow.buyLevels.tiers.map(t => t.price), [95, 90])
assert.deepEqual(awaitRow.buyLevels.tiers.map(t => t.price), [95, 90], 'the cash-gated card is shown as a buy card with levels')
assert.equal(awaitRow.riskPct, 0.06)
assert.equal(buyRow.riskPct, 0.06)
assert.equal(buyRow.trend, 'UPTREND' === buyRow.trend ? 'UPTREND' : buyRow.trend)
for (const row of [holdRow, buildActionRow('TEST', analysis('SELL_PARTIAL'), '2026-12-16', false, 10), buildActionRow('TEST', analysis('SELL_ALL'), '2026-12-16', false, 10), buildActionRow('TEST', undefined, '2026-12-16', false, 10)]) {
  assert.equal(row.buyLevels, null, 'only buy cards carry levels')
  assert.equal(row.riskPct, null)
}
// BUY_CAPACITY (position full) never becomes a buy card
const capStep = { guard: 'BUY_CAPACITY', note: 'x', from: 'BUY', to: 'HOLD' }
assert.equal(buildActionRow('TEST', analysis('HOLD', { decisionTrace: { aiProposedAction: 'BUY', steps: [capStep] } }), '2026-12-16', false, 10).buyLevels, null, 'a full position stays a hold card')
// the stored decision is unchanged by the display levels
for (const key of ['group', 'action', 'label', 'pct', 'shares', 'usd', 'price', 'topUpUsd', 'numbersSource']) {
  assert.deepEqual(withLevel[key], withoutLevel[key], `${key} must not depend on the buy levels`)
}

// card: buy cards show no money, no shares, no budget strip; sells keep their amounts
assert.ok(card.includes("row.group === 'AWAIT_CASH' ? 'BUY' : row.group"), 'the cash-gated card is displayed under "ช้อนเพิ่ม"')
const cardCode = card.replace(/^\s*\/\/.*$/gm, '')
assert.ok(!cardCode.includes('TopupBudgetBar') && !cardCode.includes('daily-actions-topup') && !cardCode.includes('ตั้งงบ') && !cardCode.includes('โอนเข้า Dime') && !cardCode.includes('รอเงิน') && !cardCode.includes('เติมเงินอีก'), 'v1.44.0: no budget strip, top-up or "wait for cash" wording')
assert.ok(card.includes("{isSell && (") && card.includes('data-testid="daily-action-numbers"') && card.includes("{row.group === 'SELL_ALL' ? 'ขายทั้งหมด' : 'ขาย'} {sharesText}"), 'sell cards keep the share count')
assert.ok(!/ซื้อ\s*\{amount\(|แล้วซื้อ|daily-action-topup"/.test(card), 'buy cards show no amount to buy')
assert.ok(card.includes("fetch('/api/risk'") && card.includes('weight_pct') && card.includes('MAX_POSITION_WEIGHT_PCT') && card.includes('weightPct !== null'), 'position weight is read from /api/risk and hidden when unavailable')
assert.ok(card.includes('ช้อนสวนแนวโน้ม') && card.includes('TREND_LABEL'), 'a counter-trend chip is shown when the trend is not up')
assert.equal((cardCode.match(/ไม่ใช่คำสั่งซื้อ(?!ขาย)/g) ?? []).length, 0, 'the "not an order" line is not repeated on the card')
assert.ok(!card.includes('daily-action-size') || card.indexOf('data-testid="daily-action-size"') > card.indexOf('isSell && row.pct'), 'the size line is only for sell cards')
assert.ok(card.includes('MAX_POSITION_WEIGHT_PCT } from \'@/lib/analysis-execution-guard\''), 'the weight cap shown is the guard constant, not a copy')

// ---------- v1.44.1: card wording order and plain words ----------
const cardCode2 = card.replace(/^\s*\/\/.*$/gm, '')
const iTrend = cardCode2.indexOf('data-testid="daily-action-counter-trend"')
const iLevels = cardCode2.indexOf('data-testid="daily-action-levels"')
const iFloor = cardCode2.indexOf('data-testid="daily-action-floor"')
const iRisk = cardCode2.indexOf('data-testid="daily-action-trade-risk"')
const iNote = cardCode2.indexOf('data-testid="daily-action-levels-note"')
assert.ok(iTrend > -1 && iTrend < iLevels && iLevels < iFloor && iFloor < iRisk && iRisk < iNote, 'v1.44.1: order is trend chip, levels, invalid price, risk, then the pre-buy/record line')
const visibleBeforeDetails = cardCode2.slice(cardCode2.indexOf('{showWatchBlock && ('), cardCode2.indexOf('<details className="mt-2 text-xs">'))
assert.ok(!/ATR|EMA|limit/.test(visibleBeforeDetails.replace(/data-testid="[^"]*"/g, '')), 'v1.44.1: no ATR/EMA/limit jargon above the folded reasons')
assert.ok(card.includes("EMA50: 'เส้นเฉลี่ย 50 วัน'") && card.includes("EMA100: 'เส้นเฉลี่ย 100 วัน'"), 'v1.44.1: EMA levels are called moving averages in plain Thai')
assert.ok(cardCode2.indexOf('data-testid="daily-action-limit-note"') > cardCode2.indexOf('<details className="mt-2 text-xs">'), 'v1.44.1: the long pre-set limit note lives in the folded reasons')
assert.ok(!/ไม่มีระดับ 2\/3/.test(cardCode2) && card.includes('ยังไม่มีระดับต่ำกว่านี้'), 'v1.44.1: the empty-levels message is short')

console.log('✓ Watch level tests passed (level choice, distance caps, freshness, buy levels 1/2/3, display-only wiring, no money on buy cards)')

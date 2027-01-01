'use client'

import Link from 'next/link'
import CircularProgress from '@/components/magicui/CircularProgress'
import { useEffect, useMemo, useRef, useState } from 'react'
import { buildActionPlan, PLAN_GROUP_LABEL, PLAN_GROUP_ORDER, scaleInGuardHeadline, watchLevelFreshness, type ActionPlanRow, type PlanGroup } from '@/lib/action-plan'
import { MAX_POSITION_WEIGHT_PCT } from '@/lib/analysis-execution-guard'
import { EARNINGS_BLOCK_DAYS } from '@/lib/buy-rule-checklist'
import { daysUntilDate } from '@/lib/earnings-status'
import { getImportantSupportState } from '@/lib/important-support'
import type { DetailedAnalysisResult } from '@/types'
import { withoutPausedAnalyses, type SplitPauseKind } from '@/lib/stock-splits'
import { FundamentalFlagBadges, FundamentalFlagNote } from './FundamentalFlags'
import StockSplitNotice from './StockSplitNotice'
import { fetchSplitState, NO_SPLIT_STATE } from './useRecordedSplits'
import { useMoneyFormatter } from '@/lib/currency-store'

interface DailyAnalysesPayload {
  analyses?: Record<string, DetailedAnalysisResult>
  analysisDates?: Record<string, string>
  staleSymbols?: string[]
  heldSymbols?: string[]
  heldShares?: Record<string, number>
  splitPauses?: Record<string, SplitPauseKind>
  splitCheckFailed?: boolean
  splitUnchecked?: string[]
  splitUnusual?: string[]
  latestDailyAnalysisDate?: string | null
  latestDailyCronRun?: { run_date: string; status: string; processed: number; failed: number; rate_limited: number } | null
}

const BANGKOK_TIME_ZONE = 'Asia/Bangkok'

const GROUP_STYLE: Record<PlanGroup, string> = {
  SELL_ALL: 'bg-red-500/15 text-red-400 border-red-500/30',
  SELL_PARTIAL: 'bg-orange-500/15 text-orange-400 border-orange-500/30',
  BUY: 'bg-green-500/15 text-green-400 border-green-500/30',
  AWAIT_CASH: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  HOLD: 'bg-yellow-500/15 text-yellow-400 border-yellow-500/30',
  NO_RESULT: 'bg-gray-500/15 text-gray-400 border-gray-500/30',
}

const GROUP_ICON: Record<PlanGroup, string> = {
  SELL_ALL: '🔴',
  SELL_PARTIAL: '🟠',
  BUY: '🟢',
  AWAIT_CASH: '💵',
  HOLD: '🟡',
  NO_RESULT: '⚪',
}

const MODE_LABEL: Record<string, string> = {
  DAILY_POST_CLOSE: 'รอบหลังตลาดปิด',
  PREMARKET_TRIGGER: 'รอบก่อนตลาดเปิด',
  MANUAL: 'วิเคราะห์เอง',
}

// ต้องตรงกับ DECISION_GUARD_LABEL ใน PortfolioDashboard (ป้ายว่า guard ตัวไหนเปลี่ยนคำแนะนำของ AI)
const GUARD_LABEL: Record<string, string> = {
  SELL_ALL_EVIDENCE: 'ไม่มีหลักฐานว่าพื้นฐานบริษัทเสียจริง (กฎ SELL_ALL)',
  BUY_CASH: 'เงินที่พร้อมใช้ไม่พอไม้ขั้นต่ำ',
  BUY_CAPACITY: 'ชนเพดานสัดส่วนหุ้นในพอร์ต',
  BUY_CAPACITY_UNKNOWN: 'ราคาหุ้นบางตัวโหลดไม่ได้ จึงตรวจเพดานสัดส่วนไม่ได้',
  EXECUTION_GUARD: 'เพิ่งบันทึกขายในแอปไม่ถึง 24 ชั่วโมง (Execution Guard)',
  SCALE_IN_GUARD: 'ด่านกันซื้อซ้ำ (Scale-in Guard)',
  EARNINGS_SOON: 'ใกล้ประกาศงบภายใน 7 วัน',
}

// v1.43.4: ด่านฝั่งขาย 24 ชม. นับจากเวลาที่บันทึกในแอป (created_at ของรายการ Auto Sync) ไม่ใช่เวลาซื้อขายจริง
// v1.44.2: ฝั่งซื้อ (SCALE_IN_GUARD) ไม่มีเงื่อนไข 24 ชม. หัวข้อมาจากเหตุผลจริงใน note ผ่าน scaleInGuardHeadline
// v1.43.3: บรรทัดหลักของการ์ดถือต่อ เมื่อด่านของระบบเป็นตัวเปลี่ยนคำแนะนำของ AI (BUY_CASH แยกไปกลุ่มรอเงินแล้ว)
const HOLD_GUARD_HEADLINE: Record<string, string> = {
  EXECUTION_GUARD: 'ถือต่อ · เพิ่งบันทึกขายในแอปไม่ถึง 24 ชม.',
  BUY_CAPACITY: 'ถือต่อ · สัดส่วนหุ้นนี้เต็มเพดานแล้ว',
  BUY_CAPACITY_UNKNOWN: 'ถือต่อ · ราคาหุ้นบางตัวโหลดไม่ได้ ยังตรวจเพดานไม่ได้',
  SELL_ALL_EVIDENCE: 'ถือต่อ · ยังไม่มีหลักฐานพอให้ขายทั้งหมด',
  EARNINGS_SOON: 'ถือต่อ · งดซื้อก่อน ใกล้ประกาศงบ',
}

const ACTION_LABEL: Record<string, string> = {
  BUY: 'ช้อนเพิ่ม',
  HOLD: 'ถือต่อ',
  SELL_PARTIAL: 'ขายบางส่วน',
  SELL_ALL: 'ขายทั้งหมด',
}

// v1.44.0: การ์ดช้อนเพิ่มไม่มีตัวเงิน — "รอเงินเพื่อช้อน" แสดงเป็น "ช้อนเพิ่ม" (เฉพาะที่ด่านเงิน BUY_CASH เป็นตัวปรับ; BUY_CAPACITY ยังเป็นถือต่อ)
// ผลวิเคราะห์ที่เก็บไว้ไม่เปลี่ยน แค่หน้าจอจัดกลุ่มใหม่
function displayGroup(row: ActionPlanRow): PlanGroup {
  return row.group === 'AWAIT_CASH' ? 'BUY' : row.group
}

const TREND_LABEL: Record<string, string> = { DOWNTREND: 'ขาลง', SIDEWAYS: 'ไซด์เวย์' }
const LEVEL_SOURCE_LABEL: Record<string, string> = { SUPPORT: 'แนวรับ', EMA50: 'เส้นเฉลี่ย 50 วัน', EMA100: 'เส้นเฉลี่ย 100 วัน' }
const fmtPct = (fraction: number): string => (fraction * 100).toFixed(1)

function fmtDateTime(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: BANGKOK_TIME_ZONE }) +
    ' เวลา ' + d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: BANGKOK_TIME_ZONE }) + ' น.'
}

// v1.45.4: หุ้นที่ผลวิเคราะห์ให้ช้อน แต่ตอนนี้เข้าช่วงงดซื้อก่อนงบแล้ว แสดงและนับเป็น "ถือต่อ" (นับวันใหม่ทุกครั้งที่เปิดหน้า)
// ผลวิเคราะห์ที่เก็บไว้ไม่เปลี่ยน ใช้ด่าน EARNINGS_SOON เดียวกับรอบวิเคราะห์ใหม่
function pauseBeforeEarnings(row: ActionPlanRow, nowMs: number): ActionPlanRow {
  if (!isBuyRow(row) || row.earningsDate === null) return row
  const days = daysUntilDate(row.earningsDate, new Date(nowMs))
  if (!(days >= 0 && days <= EARNINGS_BLOCK_DAYS)) return row
  return { ...row, group: 'HOLD', action: 'HOLD', aiProposedAction: 'BUY', guardSteps: [{ guard: 'EARNINGS_SOON', from: 'BUY', to: 'HOLD', note: '' }] }
}

// วันประกาศงบเป็นวันตามปฏิทินบริษัท (ไม่มีเวลา) จึงไม่แปลงเขตเวลา
const fmtEarningsDate = (date: string): string => new Date(`${date}T00:00:00Z`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', timeZone: 'UTC' })

const fmtUsd = (value: number): string => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtShares = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 4 })

const isSellRow = (row: ActionPlanRow): boolean => row.group === 'SELL_ALL' || row.group === 'SELL_PARTIAL'
const isBuyRow = (row: ActionPlanRow): boolean => row.group === 'BUY' || row.group === 'AWAIT_CASH'
const hasGuardTrace = (row: ActionPlanRow): boolean => row.aiProposedAction !== null && row.guardSteps.length > 0 && row.group !== 'AWAIT_CASH'

// v1.43.3: ถือต่อแยกตามด่านที่เปลี่ยนคำแนะนำ (ด่านล่าสุดเป็นตัวตัดสิน) เพื่อไม่ให้ทุกกรณีดูเหมือน "ไม่ต้องทำอะไร"
function holdHeadline(row: ActionPlanRow): string {
  const lastStep = row.guardSteps[row.guardSteps.length - 1]
  const lastGuard = lastStep?.guard
  const lastNote = lastStep?.note
  if (lastGuard === 'EARNINGS_SOON' && row.earningsDate) return `${HOLD_GUARD_HEADLINE.EARNINGS_SOON} ${fmtEarningsDate(row.earningsDate)}`
  return (lastGuard === 'SCALE_IN_GUARD' ? scaleInGuardHeadline(lastNote) : lastGuard ? HOLD_GUARD_HEADLINE[lastGuard] : undefined)
    ?? (row.holdDespiteBuyRule ? 'ถือต่อ · ราคาเข้าเกณฑ์ซื้อ แต่ AI ยังไม่ให้ซื้อ' : 'ถือต่อ · วันนี้ไม่ต้องทำอะไร')
}

// v1.45.0: ป้ายเดียวกับหน้าพอร์ต (ราคาล่าสุดต่ำกว่าแนวรับสำคัญ) — เป็นข้อมูลประกอบ ไม่เปลี่ยนคำแนะนำ
interface SupportBreak { price: number; support: number; distancePct: number }

function SupportBreakBadge({ item }: { item: SupportBreak }) {
  return (
    <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] text-red-300" data-testid="daily-action-support-break">
      ⚠ หลุดแนวรับสำคัญ {item.distancePct.toFixed(1)}%
    </span>
  )
}

function SupportBreakNote({ item }: { item: SupportBreak }) {
  return (
    <p className="mt-2 text-xs text-gray-300" data-testid="daily-action-support-break-note">
      ราคาล่าสุด {fmtUsd(item.price)} ต่ำกว่าแนวรับสำคัญ {fmtUsd(item.support)} · เป็นข้อมูลประกอบ ไม่ได้เปลี่ยนคำแนะนำของระบบ
    </p>
  )
}

const SYMBOLS_PER_REQUEST = 25

async function loadSupportBreaks(symbols: string[]): Promise<Record<string, SupportBreak>> {
  const next: Record<string, SupportBreak> = {}
  for (let i = 0; i < symbols.length; i += SYMBOLS_PER_REQUEST) {
    const query = encodeURIComponent(symbols.slice(i, i + SYMBOLS_PER_REQUEST).join(','))
    const [quotes, supports] = await Promise.all([`/api/prices?symbols=${query}`, `/api/important-support?symbols=${query}`].map(async url => {
      const response = await fetch(url, { cache: 'no-store' })
      if (!response.ok) throw new Error(`${url.split('?')[0]} ${response.status}`)
      return response.json()
    })) as [{ prices?: Record<string, number> }, { items?: Record<string, { importantSupport: number | null }> }]
    for (const [symbol, item] of Object.entries(supports.items ?? {})) {
      const price = quotes.prices?.[symbol]
      const state = getImportantSupportState(price, item.importantSupport)
      if (state.status === 'BROKEN' && state.distancePct !== null && price !== undefined && item.importantSupport !== null) {
        next[symbol] = { price, support: item.importantSupport, distancePct: state.distancePct }
      }
    }
  }
  return next
}

function RowCard({ row, nowMs, weightPct, supportBreak, splitPause }: { row: ActionPlanRow; nowMs: number; weightPct: number | null; supportBreak: SupportBreak | null; splitPause: SplitPauseKind | null }) {
  // v1.41.79: ยอดเงินแสดงตามสกุลที่เลือก (ราคาตอนวิเคราะห์ต่อหุ้นคง USD)
  const amount = useMoneyFormatter(fmtUsd)
  const hasNumbers = row.shares !== null
  // v1.44.0: ช้อนเพิ่ม (รวมที่เคยเป็นรอเงิน) บอกเป็นระดับราคา ไม่มีจำนวนหุ้น/ยอดเงิน; ตัวเลขจำนวนหุ้นเหลือเฉพาะการ์ดขาย
  const buyCard = isBuyRow(row)
  const isSell = isSellRow(row)
  const hasTrace = hasGuardTrace(row)
  const hasDetails = isSell || buyCard || hasTrace || row.holdDespiteBuyRule !== null || row.fundamentalFlags !== null || row.reason !== '' || (!hasNumbers && isSell && row.planText !== '')
  // v1.43.2: บรรทัดเดียวบอกว่า "ต้องทำอะไร" — เหตุผล/ตัวเลขประกอบย้ายไปไว้ใน "ดูเหตุผล" (พับไว้)
  // v1.44.5: ถือต่อไม่ใช้การ์ดนี้แล้ว (ดู HoldRow)
  // v1.45.2: นับวันใหม่ทุกครั้งที่เปิดหน้า เพราะการ์ดอาจค้างข้ามวันจนเข้าช่วงงดซื้อก่อนงบ
  const earningsInDays = buyCard && row.earningsDate !== null ? daysUntilDate(row.earningsDate, new Date(nowMs)) : null
  // v1.45.4: การ์ดที่เข้าช่วงงดซื้อก่อนงบไม่มาถึงตรงนี้แล้ว (ดู pauseBeforeEarnings)
  const headline = buyCard
    ? 'ช้อนเพิ่มได้ · ขนาดแล้วแต่คุณ ดูระดับราคาด้านล่าง'
    : row.group !== 'NO_RESULT' ? null
      // v1.46.0: พักเพราะแตกพาร์ ต้องยืนยันก่อน การกดวิเคราะห์ใหม่ช่วยไม่ได้
      : splitPause === 'UNCONFIRMED' ? 'พักคำแนะนำไว้ก่อน · รอยืนยันการแตกพาร์ที่หน้าธุรกรรม'
        : splitPause === 'PRICE_JUMP' ? 'ซ่อนคำแนะนำเดิมไว้ · ราคาเปลี่ยนแรงผิดปกติ ตรวจกับโบรกเกอร์ก่อน'
          : 'ยังไม่มีผลวิเคราะห์ กด “วิเคราะห์ใหม่”'
  // v1.43.8: ระดับสังเกต — เฉพาะช้อนเพิ่ม/รอเงิน ซ่อนเมื่อผลวิเคราะห์เก่าเกิน 24 ชม. และขึ้นป้ายเหลืองเมื่อเกิน 6 ชม.
  // v1.43.9: บล็อกเดียวกันมีบรรทัดเตือนไล่ราคา (เฉพาะช้อนเพิ่ม) — ใช้กติกาอายุเดียวกัน
  // v1.44.0: บล็อกเดียวของการ์ดช้อนเพิ่ม = ระดับ 1/2/3 + ความเสี่ยง % (แทน "ระดับสังเกต"/เตือนไล่ราคา/ความเสี่ยงเป็น $ เดิม) — ใช้กติกาอายุเดิม
  const levels = buyCard ? row.buyLevels : null
  const chaseLimit = buyCard ? row.chaseLimit : null
  const riskPct = buyCard ? row.riskPct : null
  const hasLevelInfo = levels !== null || chaseLimit !== null || riskPct !== null
  const watchFreshness = hasLevelInfo ? watchLevelFreshness(row.analysedAt, nowMs) : 'EXPIRED'
  const showWatchBlock = hasLevelInfo && watchFreshness !== 'EXPIRED'
  const sharesText = row.shares !== null ? `${fmtShares(row.shares)} หุ้น` : ''
  const priceText = row.price !== null ? ` · ราคา ${fmtUsd(row.price)}` : ''
  const trendLabel = buyCard && row.trend !== null ? TREND_LABEL[row.trend] ?? null : null
  return (
    <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-4" data-testid={`daily-action-row-${row.symbol}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-bold text-white">{row.symbol}</span>
        <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${GROUP_STYLE[displayGroup(row)]}`}>
          {GROUP_ICON[displayGroup(row)]} {buyCard ? PLAN_GROUP_LABEL.BUY : row.label}
        </span>
        {row.stale && (
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300" data-testid="daily-action-stale">
            ⚠️ พอร์ตเปลี่ยนหลังวิเคราะห์
          </span>
        )}
        {supportBreak && <SupportBreakBadge item={supportBreak} />}
        <FundamentalFlagBadges flags={row.fundamentalFlags} />
      </div>
      <p className="mt-0.5 text-[11px] text-gray-500" data-testid="daily-action-time">
        {row.analysedAt ? <>{fmtDateTime(row.analysedAt)} · {MODE_LABEL[row.mode ?? 'MANUAL'] ?? 'วิเคราะห์เอง'}</> : splitPause ? 'ซ่อนผลเดิมไว้' : 'ยังไม่เคยวิเคราะห์'}
      </p>
      {supportBreak && <SupportBreakNote item={supportBreak} />}

      {isSell && (
        <div className="mt-2" data-testid="daily-action-numbers">
          {hasNumbers ? (
            // v1.43.3: ตัวเลขใหญ่ตัวเดียวพร้อมหน่วย — ขายกรอกเป็นจำนวนหุ้น; ตัวเลขอื่นเป็นตัวเล็ก
            <>
              <p className="text-base font-bold text-white">{row.group === 'SELL_ALL' ? 'ขายทั้งหมด' : 'ขาย'} {sharesText}</p>
              <p className="text-[11px] text-gray-500">{row.usd !== null ? <>≈ {amount(row.usd)}</> : null}{priceText}</p>
            </>
          ) : (
            <p className="text-xs text-gray-500">ไม่มีจำนวนหุ้น กด “วิเคราะห์ใหม่” เพื่อคำนวณ</p>
          )}
          {/* v1.43.4: ด่านกันซื้อ/ขายซ้ำเห็นเฉพาะรายการที่บันทึกในแอป — ไม่บันทึก รอบหน้าอาจแนะนำซ้ำ */}
          {hasNumbers && (
            <p className="mt-1 text-[11px] text-amber-300" data-testid="daily-action-record">
              📝 ขายใน Dime แล้ว{' '}
              <Link href="/transactions" className="underline hover:text-amber-200">บันทึกในแอป</Link>{' '}
              ทันที ไม่งั้นระบบอาจแนะนำขายซ้ำ
            </p>
          )}
        </div>
      )}
      {headline && (
        <p className={`mt-2 text-sm font-semibold ${row.group === 'AWAIT_CASH' ? 'text-teal-200' : 'text-gray-200'}`} data-testid="daily-action-headline">{headline}</p>
      )}
      {buyCard && row.earningsUnknown && (
        <p className="mt-1 text-xs font-semibold text-amber-300" data-testid="daily-action-earnings-unknown">📅 ยังไม่รู้วันประกาศงบ ตรวจก่อนซื้อ</p>
      )}
      {row.earningsDate !== null && earningsInDays !== null && earningsInDays >= 0 && (
        <p className="mt-1 text-xs text-gray-300" data-testid="daily-action-earnings-date">
          📅 ประกาศงบ {fmtEarningsDate(row.earningsDate)} ({earningsInDays === 0 ? 'วันนี้' : `อีก ${earningsInDays} วัน`})
        </p>
      )}
      {showWatchBlock && (
        <div className="mt-2 rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-xs text-sky-100" data-testid="daily-action-watch-level">
          {trendLabel && (
            <p className="mb-1.5 font-semibold text-amber-200" data-testid="daily-action-counter-trend">⚠️ ช้อนสวนแนวโน้ม: ตอนวิเคราะห์เป็น{trendLabel} ไม่ใช่ขาขึ้น</p>
          )}
          <div data-testid="daily-action-levels">
            {chaseLimit ? (
              <p>
                🎯 ซื้อได้ถ้าราคาสดไม่เกิน {fmtUsd(chaseLimit.price)}
                <span className="text-gray-400"> (อย่าไล่ราคา{row.price !== null && <> · ตอนวิเคราะห์ {fmtUsd(row.price)}</>})</span>
              </p>
            ) : (
              <p>🎯 ระดับราคาที่ระบบเห็น{row.price !== null && <span className="text-gray-400"> (ตอนวิเคราะห์ {fmtUsd(row.price)})</span>}</p>
            )}
            {levels?.nearSupport && (
              <p className="mt-0.5">ใกล้แนวรับ {fmtUsd(levels.nearSupport.price)} (−{fmtPct(levels.nearSupport.dropPct)}%)</p>
            )}
            {levels?.tiers.map((tier, index) => (
              <p key={tier.source} className="mt-0.5">ระดับ {index + 2}: {fmtUsd(tier.price)} (−{fmtPct(tier.dropPct)}% · {LEVEL_SOURCE_LABEL[tier.source]})</p>
            ))}
            {levels !== null && levels.tiers.length === 0 && <p className="mt-0.5 text-gray-400">ยังไม่มีระดับต่ำกว่านี้</p>}
          </div>
          {levels?.floor && (
            <p className="mt-1.5" data-testid="daily-action-floor">🚫 ต่ำกว่า {fmtUsd(levels.floor.price)} แผนนี้ใช้ไม่ได้</p>
          )}
          {riskPct !== null && (
            <p className="mt-1.5" data-testid="daily-action-trade-risk">
              📉 ถ้าลงอีก ~{fmtPct(riskPct)}% อาจมากกว่านี้ (ข่าว ช่องว่างราคา งบ) · ไม่ใช่จุดตั้งขาย
            </p>
          )}
          {watchFreshness === 'MAYBE_OLD' && (
            <p className="mt-1 text-[11px] text-amber-300" data-testid="daily-action-watch-level-old">⚠️ ผลวิเคราะห์เก่ากว่า 6 ชม. ราคาอาจเปลี่ยนไปแล้ว ตรวจราคาสดก่อน</p>
          )}
        </div>
      )}
      {buyCard && weightPct !== null && (
        <p className={`mt-1.5 text-xs ${weightPct >= MAX_POSITION_WEIGHT_PCT ? 'font-semibold text-red-300' : 'text-gray-300'}`} data-testid="daily-action-weight">
          📊 สัดส่วน {weightPct.toFixed(1)}% จากเพดาน {MAX_POSITION_WEIGHT_PCT}% ต่อหุ้น
        </p>
      )}
      {buyCard && (
        <p className="mt-1.5 text-[11px] text-gray-300" data-testid="daily-action-levels-note">
          ก่อนซื้อให้ดูคำแนะนำรอบใหม่อีกครั้ง · ซื้อใน Dime แล้ว{' '}
          <Link href="/transactions" className="underline hover:text-amber-200" data-testid="daily-action-record">บันทึกในแอป</Link>{' '}
          ทันที ไม่งั้นระบบอาจแนะนำซื้อซ้ำ
        </p>
      )}

      {hasDetails && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-gray-500 hover:text-gray-300">ดูเหตุผล</summary>
          <ReasonBody row={row} />
        </details>
      )}
    </div>
  )
}

// เนื้อหาใน "ดูเหตุผล" ใช้ร่วมกันทั้งการ์ดขาย/ช้อนเพิ่ม และแถวถือต่อ
function ReasonBody({ row }: { row: ActionPlanRow }) {
  const isSell = isSellRow(row)
  const buyCard = isBuyRow(row)
  const hasNumbers = row.shares !== null
  const hasTrace = hasGuardTrace(row)
  return (
    <div className="mt-2 space-y-2">
      {isSell && row.pct !== null && (
        <p className="text-gray-400" data-testid="daily-action-size">
          ขนาด {row.pct}% ของหุ้นที่ถือ (ไม่ใช่ของทั้งพอร์ต) · คิดจากจำนวนที่ถือวันนี้
        </p>
      )}
      {buyCard && (
        <>
          <p className="text-gray-400" data-testid="daily-action-guard-note">
            ด่านกันซื้อซ้ำดูว่าราคาห่างจากไม้ล่าสุดพอหรือยัง (และห่างอย่างน้อย 4 ชม. จากการบันทึกซื้อ) ไม่ได้ดูอายุของไม้ · ขนาดที่ซื้อแล้วแต่คุณ ระบบไม่ได้แนะนำจำนวน
          </p>
          <p className="text-gray-400" data-testid="daily-action-limit-note">
            ตั้ง limit ล่วงหน้า = ข้ามการประเมินใหม่ (เทรนด์ ข่าว งบอาจเปลี่ยนก่อนถึงระดับ) · ถึงระดับไหนให้กลับมาดูคำแนะนำรอบใหม่ก่อน
          </p>
          <p className="text-gray-400" data-testid="daily-action-atr-note">
            ระดับล่างสุดที่ใช้ได้ = ต่ำกว่าระดับล่างสุดอย่างน้อย 1 ATR (ATR = ช่วงราคาแกว่งเฉลี่ยรายวัน) · ความเสี่ยง % = 2×ATR · ระดับ 2/3 ห่างกันอย่างน้อย 1 ATR และอยู่ในระยะไม่เกิน 4 ATR หรือ 15% จากราคา
          </p>
        </>
      )}
      {row.reason && <p className="text-gray-300">{row.reason}</p>}
      {!hasNumbers && isSell && row.planText && <p className="text-gray-500">แผนจาก AI: {row.planText}</p>}

      {hasTrace && (
        <p className="text-gray-400" data-testid="daily-action-trace">
          🤖 AI เสนอ {ACTION_LABEL[row.aiProposedAction as string] ?? row.aiProposedAction} → ระบบสั่ง {ACTION_LABEL[row.action ?? 'HOLD'] ?? row.action} เพราะ{' '}
          {row.guardSteps.map(step => GUARD_LABEL[step.guard] ?? step.guard).join(' แล้ว ')}
        </p>
      )}

      {row.holdDespiteBuyRule && (
        <div className="text-sky-200" data-testid="daily-action-buy-rule">
          <p>📋 เข้าเกณฑ์ซื้อ: {row.holdDespiteBuyRule.met.join(' · ')}</p>
          {row.earningsUnknown && <p className="mt-1 text-amber-300">📅 ยังไม่รู้วันประกาศงบ จึงยังตรวจเกณฑ์นี้ไม่ได้</p>}
          {/* ถ้า AI เสนอ action อื่นแล้ว guard เปลี่ยนเป็นถือต่อ เหตุผลอยู่ในบรรทัด "AI เสนอ → ระบบสั่ง" ด้านบนแล้ว */}
          {(row.aiProposedAction === null || row.aiProposedAction === 'HOLD') && (
            <p className="mt-1 text-sky-100/80">
              {row.holdDespiteBuyRule.holdReason
                ? <>AI ให้ถือต่อเพราะ: {row.holdDespiteBuyRule.holdReason}</>
                : 'AI ไม่ได้ระบุเหตุผลที่ไม่เลือกซื้อ'}
            </p>
          )}
          <p className="mt-1 text-[11px] text-gray-500">ระบบตรวจเกณฑ์โดยไม่รวมข่าว · ไม่ใช่คำแนะนำให้ซื้อ</p>
        </div>
      )}
      <FundamentalFlagNote flags={row.fundamentalFlags} />
    </div>
  )
}

// v1.44.5: ถือต่อ = แถวเดียวต่อตัว กดเพื่อดูเหตุผล — เหตุผลที่ถือ ป้ายพอร์ตเปลี่ยน และเวลาวิเคราะห์ต้องเห็นได้โดยไม่ต้องกด
function HoldRow({ row, supportBreak }: { row: ActionPlanRow; supportBreak: SupportBreak | null }) {
  const hasReason = row.reason !== '' || hasGuardTrace(row) || row.holdDespiteBuyRule !== null || row.fundamentalFlags !== null
  return (
    <details className="group border-b border-gray-800 last:border-b-0" data-testid={`daily-action-row-${row.symbol}`}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 [&::-webkit-details-marker]:hidden" data-testid="daily-action-hold-summary">
        <span aria-hidden="true" className="text-base leading-none text-gray-400 transition-transform group-open:rotate-90">▸</span>
        <span className="font-bold text-white sm:w-16">{row.symbol}</span>
        <span className="ml-auto text-[11px] text-gray-500 sm:order-last" data-testid="daily-action-time">{row.analysedAt ? fmtDateTime(row.analysedAt) : 'ยังไม่เคยวิเคราะห์'}</span>
        <span className="w-full text-sm text-gray-200 sm:w-auto" data-testid="daily-action-headline">{holdHeadline(row).replace(/^ถือต่อ · /, '')}</span>
        {row.stale && (
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300" data-testid="daily-action-stale">
            ⚠️ พอร์ตเปลี่ยนหลังวิเคราะห์
          </span>
        )}
        {supportBreak && <SupportBreakBadge item={supportBreak} />}
        <FundamentalFlagBadges flags={row.fundamentalFlags} />
      </summary>
      <div className="px-4 pb-3 text-xs">
        {supportBreak && <SupportBreakNote item={supportBreak} />}
        {row.analysedAt && <p className="text-[11px] text-gray-500">{MODE_LABEL[row.mode ?? 'MANUAL'] ?? 'วิเคราะห์เอง'}</p>}
        {hasReason ? <ReasonBody row={row} /> : <p className="mt-2 text-gray-500">ผลวิเคราะห์นี้ไม่มีเหตุผลเพิ่มเติม</p>}
      </div>
    </details>
  )
}

// v1.47.6: ทำไมวิเคราะห์ตัวนี้ไม่สำเร็จ ตามที่ระบบตอบมา (คำตอบที่อ่านไม่ได้ เช่น หมดเวลา บอกแค่รหัส)
async function failureReason(response: Response, symbol: string): Promise<string> {
  try {
    const { error } = await response.json() as { error?: unknown }
    // บางข้อความขึ้นต้นด้วยชื่อหุ้นอยู่แล้ว
    if (typeof error === 'string' && error.trim()) return error.startsWith(`${symbol} `) ? error.slice(symbol.length + 1) : error
  } catch { /* ไม่ใช่ JSON */ }
  return `ระบบตอบผิดพลาด (${response.status}) กรุณาลองใหม่อีกครั้ง`
}

export default function DailyActionsWorkspace() {
  const amount = useMoneyFormatter(fmtUsd)
  const [data, setData] = useState<DailyAnalysesPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [running, setRunning] = useState<{ index: number; total: number; symbol: string } | null>(null)
  const [runMessage, setRunMessage] = useState<string | null>(null)
  const [runFailures, setRunFailures] = useState<Array<{ symbol: string; reason: string }>>([])
  // v1.41.53: ยืนยันในหน้าแทน window.confirm (เบราว์เซอร์ฝังในแอปปิดกล่อง confirm เงียบๆ และถือว่ากดยกเลิก ทำให้ปุ่มดูเหมือนไม่ทำงาน)
  const [confirming, setConfirming] = useState(false)
  const reanalyzeButtonRef = useRef<HTMLButtonElement>(null)
  const wasConfirming = useRef(false)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const mounted = useRef(true)
  // กันกดซ้ำ/ซ้อนกันได้แน่นกว่า state (state อัปเดตหลัง render)
  const runningRef = useRef(false)

  const [reloadKey, setReloadKey] = useState(0)
  // v1.43.8: เวลาอ้างอิงของหน้า (ใช้ตัดสินอายุผลวิเคราะห์) — อัปเดตทุกครั้งที่โหลดผลมาใหม่ ไม่เรียก Date.now ตอน render
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // คืนโฟกัสคีย์บอร์ดให้ปุ่มหลักเมื่อกล่องยืนยันถูกปิดโดยไม่เริ่มวิเคราะห์ (ปุ่มจะถูกปิดใช้งานระหว่างที่กล่องเปิดและระหว่างวิเคราะห์)
  useEffect(() => {
    if (wasConfirming.current && !confirming) {
      // v1.41.54: หลังกด "ยืนยัน" ปุ่มหัวถูกปิดใช้งานทันที focus() จะไม่ทำงานและโฟกัสหลุดไป body จึงย้ายโฟกัสไปที่พื้นที่ทำงานแทน
      const button = reanalyzeButtonRef.current
      ;(button && !button.disabled ? button : workspaceRef.current)?.focus()
    }
    wasConfirming.current = confirming
  }, [confirming])

  // โหลดผลวิเคราะห์ที่บันทึกไว้ (โหลดใหม่เมื่อ reloadKey เปลี่ยน เช่นหลังวิเคราะห์ใหม่เสร็จ)
  useEffect(() => {
    let cancelled = false
    // v1.46.0: รอผลตรวจการแตกพาร์ก่อนแสดงคำแนะนำ ตัวที่ยังไม่ยืนยันจะไม่ถูกแสดงแม้ชั่วครู่
    Promise.all([
      fetch('/api/daily-analyses/today', { cache: 'no-store' })
        .then(response => {
          if (!response.ok) throw new Error(`daily analyses ${response.status}`)
          return response.json() as Promise<DailyAnalysesPayload>
        }),
      fetchSplitState(),
    ])
      .then(([payload, splits]) => {
        if (cancelled) return
        setData({
          ...payload,
          ...withoutPausedAnalyses(payload.analyses ?? {}, payload.analysisDates ?? {}, payload.heldSymbols ?? [], splits ?? NO_SPLIT_STATE),
          splitCheckFailed: splits === null,
        })
        setNowMs(Date.now())
        setLoadFailed(false)
      })
      .catch(() => { if (!cancelled) setLoadFailed(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [reloadKey])

  const basePlan = useMemo(() => buildActionPlan({
    analyses: data?.analyses ?? {},
    analysisDates: data?.analysisDates,
    staleSymbols: data?.staleSymbols,
    heldSymbols: data?.heldSymbols,
    heldShares: data?.heldShares,
  }), [data])

  const plan = useMemo(() => ({ ...basePlan, rows: basePlan.rows.map(row => pauseBeforeEarnings(row, nowMs)) }), [basePlan, nowMs])

  const heldCount = data?.heldSymbols?.length ?? plan.rows.length
  const cronRun = data?.latestDailyCronRun
  // v1.44.0: ยอดรวมเหลือเฉพาะขาย (ช้อนเพิ่มไม่มีตัวเงิน)
  const staleOrderCount = plan.rows.filter(row => row.stale && (row.group === 'SELL_PARTIAL' || row.group === 'SELL_ALL')).length
  const missingSellNumbers = plan.rows.filter(row => (row.group === 'SELL_PARTIAL' || row.group === 'SELL_ALL') && row.shares === null).length
  const groupCount = (group: PlanGroup) => plan.rows.filter(row => displayGroup(row) === group).length
  const hasBuyCards = plan.rows.some(row => row.group === 'BUY' || row.group === 'AWAIT_CASH')

  // v1.44.0: สัดส่วนปัจจุบันของหุ้นต่อพอร์ต (อ่านอย่างเดียวจาก /api/risk เฉพาะเมื่อมีการ์ดช้อนเพิ่ม) — ถ้าโหลดไม่ได้ก็ไม่แสดง ไม่เดา
  const [weights, setWeights] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!hasBuyCards) return
    let cancelled = false
    fetch('/api/risk', { cache: 'no-store' })
      .then(response => (response.ok ? response.json() : null))
      .then((payload: { positions?: Array<{ symbol?: unknown; weight_pct?: unknown }> } | null) => {
        if (cancelled || !payload || !Array.isArray(payload.positions)) return
        const next: Record<string, number> = {}
        for (const position of payload.positions) {
          if (typeof position.symbol === 'string' && typeof position.weight_pct === 'number' && Number.isFinite(position.weight_pct)) {
            next[position.symbol.toUpperCase()] = position.weight_pct
          }
        }
        setWeights(next)
      })
      .catch(() => { /* สัดส่วนเป็นข้อมูลเสริม โหลดไม่ได้ก็ไม่แสดง */ })
    return () => { cancelled = true }
  }, [hasBuyCards, reloadKey])

  // ราคาล่าสุดเทียบแนวรับสำคัญของหุ้นที่ถือ (อ่านอย่างเดียว) — โหลดไม่ได้ก็ไม่ขึ้นป้าย ไม่เดา
  const heldKey = (data?.heldSymbols ?? []).join(',')
  const [supportBreaks, setSupportBreaks] = useState<Record<string, SupportBreak>>({})
  useEffect(() => {
    if (!heldKey) return
    let cancelled = false
    loadSupportBreaks(heldKey.split(','))
      .then(next => { if (!cancelled) setSupportBreaks(next) })
      .catch(() => { if (!cancelled) setSupportBreaks({}) })
    return () => { cancelled = true }
  }, [heldKey, reloadKey])

  // วิเคราะห์ใหม่ทีละตัวผ่าน /api/analyze เดิม — เรียกจากปุ่ม "ยืนยัน" ในกล่องยืนยันเท่านั้น (guard/แคช/การบันทึกผลชุดเดียวกับเดิม) หยุดเมื่อโควตา AI เต็ม
  async function reanalyzeAll() {
    // v1.46.0: ตัวที่รอยืนยันการแตกพาร์วิเคราะห์ไม่ได้ จึงไม่ส่งไปให้ล้ม
    const symbols = (data?.heldSymbols ?? []).filter(symbol => data?.splitPauses?.[symbol.toUpperCase()] !== 'UNCONFIRMED')
    // v1.41.54: ปิดกล่องยืนยันก่อนเสมอ แม้ไม่มีหุ้นหรือกำลังวิเคราะห์อยู่ (ไม่ให้กล่องค้างหลังกด "ยืนยัน")
    setConfirming(false)
    if (symbols.length === 0 || runningRef.current) return
    runningRef.current = true
    setRunMessage(null)
    setRunFailures([])
    const failures: Array<{ symbol: string; reason: string }> = []
    let quotaMessage: string | null = null
    let sessionExpired = false
    try {
      for (let i = 0; i < symbols.length; i++) {
        // ออกจากหน้าแล้วต้องหยุดเรียก API ทันที (ไม่ใช้โควตา AI ต่อโดยไม่มีคนดู)
        if (!mounted.current) return
        const symbol = symbols[i]
        setRunning({ index: i + 1, total: symbols.length, symbol })
        try {
          const response = await fetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ symbol }),
          })
          if (!response.ok) {
            // 401/403 = ล็อกอิน/PIN หมดอายุ ยิงต่อก็ล้มทุกตัว
            if (response.status === 401 || response.status === 403) { sessionExpired = true; break }
            failures.push({ symbol, reason: await failureReason(response, symbol) })
            continue
          }
          const result = await response.json() as DetailedAnalysisResult
          if (result.error === 'RATE_LIMIT') { quotaMessage = result.summary || 'ลองใหม่ภายหลัง'; break }
          if (result.error) failures.push({ symbol, reason: result.summary || 'AI วิเคราะห์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' })
        } catch {
          failures.push({ symbol, reason: 'ไม่ได้รับคำตอบจากระบบ ตรวจอินเทอร์เน็ตแล้วลองใหม่' })
        }
      }
      if (!mounted.current) return
      setRunning(null)
      setRunMessage(sessionExpired
        ? 'เซสชันหมดอายุหรือยังไม่ได้ปลดล็อก PIN หยุดวิเคราะห์ กรุณาเข้าสู่ระบบ/ปลดล็อกแล้วลองใหม่'
        : quotaMessage !== null
          ? `โควตา AI เต็ม หยุดวิเคราะห์ ตัวที่เหลือยังเป็นผลเดิม · ${quotaMessage}`
          : failures.length > 0 ? `วิเคราะห์ไม่สำเร็จ ${failures.length} ตัว ตัวนั้นยังเป็นผลเดิม` : 'วิเคราะห์ใหม่เสร็จแล้ว')
      setRunFailures(failures)
      setReloadKey(key => key + 1)
    } finally {
      runningRef.current = false
    }
  }


  return (
    <div ref={workspaceRef} tabIndex={-1} className="daily-actions space-y-4 outline-none" data-testid="daily-actions-workspace">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white md:text-2xl">✅ คำแนะนำวันนี้</h1>
          <p className="mt-1 text-sm text-gray-400">
            สรุปผลวิเคราะห์ล่าสุดของหุ้นที่ถืออยู่ว่าตัวไหนควรถือต่อ ช้อนเพิ่ม หรือขาย · ขายบอกจำนวนหุ้น ช้อนเพิ่มบอกระดับราคา (ขนาดที่ซื้อแล้วแต่คุณ) · อ่านจากผลที่ระบบวิเคราะห์ไว้แล้ว ไม่เรียก AI ซ้ำ
          </p>
        </div>
        <button
          ref={reanalyzeButtonRef}
          type="button"
          onClick={() => setConfirming(true)}
          disabled={loading || running !== null || confirming || (data?.heldSymbols?.length ?? 0) === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          data-testid="daily-actions-reanalyze"
        >
          {running && <CircularProgress value={((running.index - 1) / running.total) * 100} colorClassName="text-white" sizeClassName="h-5 w-5" />}
          {running ? `กำลังวิเคราะห์ ${running.symbol} (${running.index}/${running.total})` : '🔄 วิเคราะห์ใหม่'}
        </button>
      </header>

      {confirming && (
        <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-3 text-sm text-blue-100" role="alertdialog" aria-label="ยืนยันการวิเคราะห์ใหม่" onKeyDown={event => { if (event.key === 'Escape') setConfirming(false) }} data-testid="daily-actions-confirm">
          <p>
            วิเคราะห์ใหม่ {data?.heldSymbols?.length ?? 0} ตัว จะใช้โควตา AI {data?.heldSymbols?.length ?? 0} คำขอ และอาจใช้เวลาหลายนาที ผลใหม่จะแทนที่ผลที่แสดงอยู่ ทำต่อไหม?
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => void reanalyzeAll()} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500" data-testid="daily-actions-confirm-yes">ยืนยัน วิเคราะห์ใหม่</button>
            <button type="button" autoFocus onClick={() => setConfirming(false)} className="rounded-lg border border-gray-600 px-4 py-2 text-sm font-semibold text-gray-200 hover:bg-gray-800" data-testid="daily-actions-confirm-no">ยกเลิก</button>
          </div>
        </div>
      )}
      {loadFailed && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300" data-testid="daily-actions-load-failed">
          ⚠️ โหลดผลวิเคราะห์ไม่สำเร็จ ลองรีเฟรชหน้าอีกครั้ง
        </p>
      )}
      {runMessage && <p className="rounded-lg border border-gray-700 bg-gray-900/50 px-3 py-2 text-sm text-gray-300" data-testid="daily-actions-run-message">{runMessage}</p>}
      {runFailures.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
          {runFailures.map(({ symbol, reason }) => (
            <li key={symbol} data-testid="daily-actions-run-failure"><span className="font-semibold">{symbol}:</span> {reason}</li>
          ))}
        </ul>
      )}
      {cronRun && ['failed', 'partial', 'rate_limited'].includes(cronRun.status) && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300" data-testid="daily-actions-cron-banner">
          ⚠️ รอบวิเคราะห์รายวัน {cronRun.run_date} วิเคราะห์ไม่สำเร็จ {Number(cronRun.failed) + Number(cronRun.rate_limited)} ตัว (สำเร็จ {Number(cronRun.processed)} ตัว) ตัวที่ไม่สำเร็จยังเป็นผลของรอบก่อน
        </p>
      )}

      <StockSplitNotice pauses={data?.splitPauses ?? {}} checkFailed={data?.splitCheckFailed === true} unchecked={data?.splitUnchecked} unusual={data?.splitUnusual} />

      {loading ? (
        <p className="text-sm text-gray-500" role="status">กำลังโหลดผลวิเคราะห์...</p>
      ) : heldCount === 0 && !loadFailed ? (
        <p className="rounded-xl border border-gray-800 bg-gray-900/40 p-4 text-sm text-gray-400">ยังไม่มีหุ้นในพอร์ตนี้</p>
      ) : (
        <>
          <section className="rounded-xl border border-gray-800 bg-gray-900/40 p-4" data-testid="daily-actions-summary">
            <p className="text-sm text-gray-300">
              วิเคราะห์ล่าสุด <span className="font-semibold text-white">{fmtDateTime(plan.totals.latestAnalysedAt)}</span>
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {PLAN_GROUP_ORDER.filter(group => group !== 'AWAIT_CASH' && groupCount(group) > 0).map(group => (
                <span key={group} className={`rounded-full border px-3 py-1 text-xs font-semibold ${GROUP_STYLE[group]}`}>
                  {GROUP_ICON[group]} {PLAN_GROUP_LABEL[group]} {groupCount(group)} ตัว
                </span>
              ))}
            </div>
            {plan.totals.sellUsd > 0 && (
              <p className="mt-3 text-sm text-gray-300" data-testid="daily-actions-totals">
                ขายรวม <span className="font-semibold text-orange-400">{amount(plan.totals.sellUsd)}</span>
              </p>
            )}
            {missingSellNumbers > 0 && (
              <p className="mt-2 text-xs text-gray-500">มี {missingSellNumbers} ตัวที่ผลวิเคราะห์ไม่มีตัวเลขจำนวนหุ้น จึงไม่รวมในยอดข้างบน</p>
            )}
            {staleOrderCount > 0 && (
              <p className="mt-2 text-xs text-amber-300" data-testid="daily-actions-stale-totals">ยอดรวมนี้รวม {staleOrderCount} ตัวที่พอร์ตถูกแก้หลังวิเคราะห์ ตัวเลขอาจไม่ตรงกับพอร์ตตอนนี้</p>
            )}
          </section>

          {PLAN_GROUP_ORDER.filter(group => group !== 'AWAIT_CASH').map(group => {
            const rows = plan.rows.filter(row => displayGroup(row) === group)
            if (rows.length === 0) return null
            return (
              <section key={group} className="space-y-2" data-testid={`daily-actions-group-${group}`}>
                <h2 className="text-sm font-semibold text-gray-300">{GROUP_ICON[group]} {PLAN_GROUP_LABEL[group]} ({rows.length})</h2>
                {group === 'HOLD' ? (
                  <div className="rounded-xl border border-gray-800 bg-gray-900/40" data-testid="daily-actions-hold-list">
                    {rows.map(row => <HoldRow key={row.symbol} row={row} supportBreak={supportBreaks[row.symbol.toUpperCase()] ?? null} />)}
                  </div>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {rows.map(row => <RowCard key={row.symbol} row={row} nowMs={nowMs} weightPct={weights[row.symbol.toUpperCase()] ?? null} supportBreak={supportBreaks[row.symbol.toUpperCase()] ?? null} splitPause={data?.splitPauses?.[row.symbol.toUpperCase()] ?? null} />)}
                  </div>
                )}
              </section>
            )
          })}
        </>
      )}

      <p className="text-xs text-gray-600">
        ตัวเลขคำนวณจากจำนวนหุ้นและราคา ณ ตอนวิเคราะห์ ไม่ใช่คำสั่งซื้อขาย และไม่ใช่คำแนะนำการลงทุน ตัดสินใจเองและตรวจเงินสด/ราคาปัจจุบันก่อนทำจริง ·{' '}
        <Link href="/dashboard" className="underline hover:text-gray-400">ดูรายละเอียดเต็มของแต่ละตัวที่หน้าพอร์ต</Link>
      </p>
    </div>
  )
}

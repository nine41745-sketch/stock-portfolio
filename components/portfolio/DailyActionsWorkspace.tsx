'use client'

import Link from 'next/link'
import CircularProgress from '@/components/magicui/CircularProgress'
import { useEffect, useMemo, useRef, useState } from 'react'
import { buildActionPlan, MIN_BUY_STEP_PCT, PLAN_GROUP_LABEL, PLAN_GROUP_ORDER, watchLevelFreshness, type ActionPlanRow, type PlanGroup } from '@/lib/action-plan'
import type { DetailedAnalysisResult } from '@/types'
import { useMoneyFormatter } from '@/lib/currency-store'

interface DailyAnalysesPayload {
  analyses?: Record<string, DetailedAnalysisResult>
  analysisDates?: Record<string, string>
  staleSymbols?: string[]
  heldSymbols?: string[]
  heldShares?: Record<string, number>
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
  EXECUTION_GUARD: 'เพิ่งบันทึกขายในแอปไม่ถึง 24 ชั่วโมง (Execution Guard)',
  SCALE_IN_GUARD: 'ด่านกันซื้อซ้ำ (Scale-in Guard)',
}

// v1.43.4: ด่าน 24 ชม. นับจากเวลาที่บันทึกในแอป (created_at ของรายการ Auto Sync) ไม่ใช่เวลาซื้อขายจริง
// v1.43.3: บรรทัดหลักของการ์ดถือต่อ เมื่อด่านของระบบเป็นตัวเปลี่ยนคำแนะนำของ AI (BUY_CASH แยกไปกลุ่มรอเงินแล้ว)
const HOLD_GUARD_HEADLINE: Record<string, string> = {
  SCALE_IN_GUARD: 'ถือต่อ · เพิ่งบันทึกซื้อในแอปไม่ถึง 24 ชม. ยังไม่ซื้อซ้ำ',
  EXECUTION_GUARD: 'ถือต่อ · เพิ่งบันทึกขายในแอปไม่ถึง 24 ชม.',
  BUY_CAPACITY: 'ถือต่อ · สัดส่วนหุ้นนี้เต็มเพดานแล้ว',
  SELL_ALL_EVIDENCE: 'ถือต่อ · ยังไม่มีหลักฐานพอให้ขายทั้งหมด',
}

const ACTION_LABEL: Record<string, string> = {
  BUY: 'ช้อนเพิ่ม',
  HOLD: 'ถือต่อ',
  SELL_PARTIAL: 'ขายบางส่วน',
  SELL_ALL: 'ขายทั้งหมด',
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: BANGKOK_TIME_ZONE }) +
    ' เวลา ' + d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: BANGKOK_TIME_ZONE }) + ' น.'
}

const fmtUsd = (value: number): string => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtShares = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 4 })

function RowCard({ row, nowMs }: { row: ActionPlanRow; nowMs: number }) {
  // v1.41.79: ยอดเงินแสดงตามสกุลที่เลือก (ราคาตอนวิเคราะห์ต่อหุ้นคง USD)
  const amount = useMoneyFormatter(fmtUsd)
  const hasNumbers = row.shares !== null
  const isOrder = row.group !== 'HOLD' && row.group !== 'AWAIT_CASH' && row.group !== 'NO_RESULT'
  const shortfall = row.awaitCash?.shortfallUsd ?? null
  const hasTrace = row.aiProposedAction !== null && row.guardSteps.length > 0
  const hasDetails = (isOrder && row.pct !== null) || hasTrace ||row.awaitCash !== null || row.holdDespiteBuyRule !== null || row.reason !== '' || (!hasNumbers && isOrder && row.planText !== '')
  // v1.43.2: บรรทัดเดียวบอกว่า "ต้องทำอะไร" — เหตุผล/ตัวเลขประกอบย้ายไปไว้ใน "ดูเหตุผล" (พับไว้)
  // v1.43.3: ถือต่อแยกตามด่านที่เปลี่ยนคำแนะนำ (ด่านล่าสุดเป็นตัวตัดสิน) เพื่อไม่ให้ทุกกรณีดูเหมือน "ไม่ต้องทำอะไร"
  const lastGuard = row.guardSteps.length > 0 ? row.guardSteps[row.guardSteps.length - 1]?.guard : undefined
  const headline = row.group === 'AWAIT_CASH'
    ? shortfall !== null && shortfall > 0
      ? <>ยังไม่ซื้อ · เติมเงินอีก ~{amount(shortfall)} แล้ววิเคราะห์ใหม่</>
      : 'ยังไม่ซื้อ · เงินยังไม่พอไม้ขั้นต่ำ รอวิเคราะห์รอบใหม่'
    : row.group === 'HOLD'
      ? (lastGuard ? HOLD_GUARD_HEADLINE[lastGuard] : undefined)
        ?? (row.holdDespiteBuyRule ? 'ถือต่อ · ราคาเข้าเกณฑ์ซื้อ แต่ AI ยังไม่ให้ซื้อ' : 'ถือต่อ · วันนี้ไม่ต้องทำอะไร')
      : row.group === 'NO_RESULT' ? 'ยังไม่มีผลวิเคราะห์ กด “วิเคราะห์ใหม่”' : null
  // v1.43.8: ระดับสังเกต — เฉพาะช้อนเพิ่ม/รอเงิน ซ่อนเมื่อผลวิเคราะห์เก่าเกิน 24 ชม. และขึ้นป้ายเหลืองเมื่อเกิน 6 ชม.
  // v1.43.9: บล็อกเดียวกันมีบรรทัดเตือนไล่ราคา (เฉพาะช้อนเพิ่ม) — ใช้กติกาอายุเดียวกัน
  const watchLevel = row.group === 'BUY' || row.group === 'AWAIT_CASH' ? row.watchLevel : null
  const chaseLimit = row.group === 'BUY' ? row.chaseLimit : null
  // v1.43.10: ความเสี่ยงของไม้ (ลงอีก 2×ATR) เฉพาะช้อนเพิ่ม — ต้องอยู่บนการ์ดเสมอ ไม่พับไว้ใน "ดูเหตุผล"
  const tradeRisk = row.group === 'BUY' ? row.tradeRisk : null
  const watchFreshness = watchLevel || chaseLimit || tradeRisk ? watchLevelFreshness(row.analysedAt, nowMs) : 'EXPIRED'
  const showWatchBlock = (watchLevel !== null || chaseLimit !== null || tradeRisk !== null) && watchFreshness !== 'EXPIRED'
  const sharesText = row.shares !== null ? `${fmtShares(row.shares)} หุ้น` : ''
  const priceText = row.price !== null ? ` · ราคา ${fmtUsd(row.price)}` : ''
  return (
    <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-4" data-testid={`daily-action-row-${row.symbol}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-bold text-white">{row.symbol}</span>
        <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${GROUP_STYLE[row.group]}`}>
          {GROUP_ICON[row.group]} {row.label}
        </span>
        {row.stale && (
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300" data-testid="daily-action-stale">
            ⚠️ พอร์ตเปลี่ยนหลังวิเคราะห์
          </span>
        )}
      </div>
      <p className="mt-0.5 text-[11px] text-gray-500" data-testid="daily-action-time">
        {row.analysedAt ? <>{fmtDateTime(row.analysedAt)} · {MODE_LABEL[row.mode ?? 'MANUAL'] ?? 'วิเคราะห์เอง'}</> : 'ยังไม่เคยวิเคราะห์'}
      </p>

      {isOrder && (
        <div className="mt-2" data-testid="daily-action-numbers">
          {hasNumbers ? (
            // v1.43.3: ตัวเลขใหญ่ตัวเดียวพร้อมหน่วย — ซื้อกรอกเป็นเงิน, ขายกรอกเป็นจำนวนหุ้น; ตัวเลขอื่นเป็นตัวเล็ก
            row.group === 'BUY' ? (
              row.topUpUsd !== null ? (
                <div data-testid="daily-action-topup">
                  <p className="text-base font-bold text-teal-200">💵 โอนเข้า Dime {amount(row.topUpUsd)} ก่อน</p>
                  <p className="text-xs text-gray-300">
                    แล้วซื้อ {row.usd !== null ? amount(row.usd) : sharesText}
                    <span className="text-gray-500">{row.usd !== null ? ` · ≈ ${sharesText}` : ''}{priceText}</span>
                  </p>
                </div>
              ) : (
                <>
                  <p className="text-base font-bold text-white">ซื้อ {row.usd !== null ? amount(row.usd) : sharesText}</p>
                  <p className="text-[11px] text-gray-500">{row.usd !== null ? `≈ ${sharesText}` : ''}{priceText}</p>
                </>
              )
            ) : (
              <>
                <p className="text-base font-bold text-white">{row.group === 'SELL_ALL' ? 'ขายทั้งหมด' : 'ขาย'} {sharesText}</p>
                <p className="text-[11px] text-gray-500">{row.usd !== null ? <>≈ {amount(row.usd)}</> : null}{priceText}</p>
              </>
            )
          ) : (
            <p className="text-xs text-gray-500">ไม่มีจำนวนหุ้น กด “วิเคราะห์ใหม่” เพื่อคำนวณ</p>
          )}
          {/* v1.43.4: ด่านกันซื้อ/ขายซ้ำเห็นเฉพาะรายการที่บันทึกในแอป — ไม่บันทึก รอบหน้าอาจแนะนำซ้ำ */}
          {hasNumbers && (
            <p className="mt-1 text-[11px] text-amber-300/90" data-testid="daily-action-record">
              📝 {row.group === 'BUY' ? 'ซื้อ' : 'ขาย'}ใน Dime แล้ว{' '}
              <Link href="/transactions" className="underline hover:text-amber-200">บันทึกในแอป</Link>{' '}
              ทันที ไม่งั้นระบบอาจแนะนำ{row.group === 'BUY' ? 'ซื้อ' : 'ขาย'}ซ้ำ
            </p>
          )}
        </div>
      )}
      {headline && (
        <p className={`mt-2 text-sm font-semibold ${row.group === 'AWAIT_CASH' ? 'text-teal-200' : 'text-gray-200'}`} data-testid="daily-action-headline">{headline}</p>
      )}
      {showWatchBlock && (
        <div className="mt-2 rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-xs text-sky-100" data-testid="daily-action-watch-level">
          {watchLevel && (
            <>
              <p>
                🔭 ระดับสังเกต ≈ {fmtUsd(watchLevel.price)}: ถ้าลงถึงจะประเมินใหม่ อาจได้ซื้อ ถือ หรือขาย (ต้องผ่านเงื่อนไขเทรนด์ RSI ข่าว งบอีกครั้ง)
              </p>
              <p className="mt-1 text-[11px] text-gray-400">
                ถ้าหลุดต่ำกว่า {fmtUsd(watchLevel.price)} อย่างชัดเจน ระดับนี้ใช้ไม่ได้
                {row.price !== null && <> · ราคาตอนวิเคราะห์ {fmtUsd(row.price)}</>} · ไม่ใช่คำสั่งซื้อ
              </p>
            </>
          )}
          {chaseLimit && (
            <p className={watchLevel ? 'mt-1.5' : ''} data-testid="daily-action-chase-limit">
              ⬆️ ถ้าราคาสดสูงกว่าราคาตอนวิเคราะห์เกิน ~{(chaseLimit.movePct * 100).toFixed(1)}% (≈ {fmtUsd(chaseLimit.price)}) สถานการณ์อาจเปลี่ยนแล้ว รอรอบถัดไป
              <span className="block text-[11px] text-gray-400">ราคาต่ำกว่านี้ไม่ได้แปลว่าซื้อได้ · ไม่ใช่คำสั่ง{!watchLevel && row.price !== null && <> · ราคาตอนวิเคราะห์ {fmtUsd(row.price)}</>}</span>
            </p>
          )}
          {tradeRisk && (
            <p className={watchLevel || chaseLimit ? 'mt-1.5' : ''} data-testid="daily-action-trade-risk">
              📉 ถ้าลงอีก ~{(tradeRisk.movePct * 100).toFixed(1)}% (2×ATR) ไม้นี้ติดลบ ~{fmtUsd(tradeRisk.lossUsd)}
              <span className="block text-[11px] text-gray-400">อาจมากกว่านี้ (ข่าว ช่องว่างราคา งบ) · ไม่ใช่จุดตั้งขาย</span>
            </p>
          )}
          {watchFreshness === 'MAYBE_OLD' && (
            <p className="mt-1 text-[11px] text-amber-300" data-testid="daily-action-watch-level-old">⚠️ ผลวิเคราะห์เก่ากว่า 6 ชม. ราคาอาจเปลี่ยนไปแล้ว ตรวจราคาสดก่อน</p>
          )}
        </div>
      )}

      {hasDetails && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-gray-500 hover:text-gray-300">ดูเหตุผล</summary>
          <div className="mt-2 space-y-2">
            {isOrder && row.pct !== null && (
              <p className="text-gray-400" data-testid="daily-action-size">
                ขนาด {row.pct}% ของหุ้นที่ถือ (ไม่ใช่ของทั้งพอร์ต) · คิดจากจำนวนที่ถือวันนี้
                {row.group === 'BUY' && ' · ระบบกันซื้อซ้ำ 24 ชม. นับจากเวลาที่บันทึกในแอป (ไม่ใช่เวลาที่ซื้อจริง)'}
              </p>
            )}
            {row.reason && <p className="text-gray-300">{row.reason}</p>}
            {!hasNumbers && isOrder && row.planText && <p className="text-gray-500">แผนจาก AI: {row.planText}</p>}

            {hasTrace && (
              <p className="text-gray-400" data-testid="daily-action-trace">
                🤖 AI เสนอ {ACTION_LABEL[row.aiProposedAction as string] ?? row.aiProposedAction} → ระบบสั่ง {ACTION_LABEL[row.action ?? 'HOLD'] ?? row.action} เพราะ{' '}
                {row.guardSteps.map(step => GUARD_LABEL[step.guard] ?? step.guard).join(' แล้ว ')}
              </p>
            )}

            {row.awaitCash && (
              <p className="text-teal-100" data-testid="daily-action-await-cash">
                💵 ไม้ขั้นต่ำ {MIN_BUY_STEP_PCT}%{' '}
                {row.awaitCash.minBuyUsd !== null ? <>≈ {amount(row.awaitCash.minBuyUsd)}</> : '(คำนวณไม่ได้)'}
                {row.awaitCash.availableUsd !== null && <> · มีเงิน {amount(row.awaitCash.availableUsd)}</>}
                {shortfall !== null && shortfall > 0 && <> · ต้องเติมอีกประมาณ {amount(shortfall)}</>}
                <span className="mt-1 block text-[11px] text-gray-500">ระบบยังสั่งถือต่อจนกว่าจะวิเคราะห์รอบใหม่หลังเติมเงิน · ไม่ใช่คำแนะนำให้ซื้อ</span>
              </p>
            )}

            {row.holdDespiteBuyRule && (
              <div className="text-sky-200" data-testid="daily-action-buy-rule">
                <p>📋 เข้าเกณฑ์ซื้อ: {row.holdDespiteBuyRule.met.join(' · ')}</p>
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
          </div>
        </details>
      )}
    </div>
  )
}

// v1.43.0: งบเติมเงินรายเดือน — แสดงยอดที่เหลือและแก้งบได้ (ค่า 0 = นับเฉพาะเงินใน Dime)
interface TopupSettings {
  budget: number
  remaining: number
  depositsThisMonth: number | null
}

function TopupBudgetBar({ plannedTopUpUsd }: { plannedTopUpUsd: number }) {
  const amount = useMoneyFormatter(fmtUsd)
  const [settings, setSettings] = useState<TopupSettings | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetch('/api/user-settings', { cache: 'no-store' })
      .then(response => (response.ok ? response.json() : null))
      .then((payload: Record<string, unknown> | null) => {
        if (cancelled || !payload) return
        const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
        setSettings({
          budget: num(payload.monthly_topup_budget),
          remaining: num(payload.topup_remaining),
          depositsThisMonth: typeof payload.topup_deposits_this_month === 'number' ? payload.topup_deposits_this_month : null,
        })
      })
      .catch(() => { /* แถบงบเป็นข้อมูลเสริม โหลดไม่ได้ก็ไม่แสดง */ })
    return () => { cancelled = true }
  }, [reload])

  if (!settings) return null

  const save = async () => {
    const value = Number(draft.replace(/,/g, '').trim())
    if (!Number.isFinite(value) || value < 0) {
      setMessage('กรุณาใส่ตัวเลข USD ที่ไม่ติดลบ')
      return
    }
    setSaving(true)
    setMessage(null)
    try {
      const response = await fetch('/api/user-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ monthly_topup_budget: value }),
      })
      if (!response.ok) throw new Error('save failed')
      setEditing(false)
      setMessage('บันทึกงบแล้ว · มีผลกับการวิเคราะห์รอบถัดไป')
      setReload(key => key + 1)
    } catch {
      setMessage('บันทึกงบไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-gray-800 bg-gray-950/50 px-3 py-2 text-sm text-gray-300" data-testid="daily-actions-topup-budget">
      {editing ? (
        <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void save() }}>
          <label htmlFor="topup-budget-input" className="text-gray-300">งบเติมเงินต่อเดือน (USD)</label>
          <input
            id="topup-budget-input"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={draft}
            onChange={event => setDraft(event.target.value)}
            className="w-32 rounded-md border border-gray-700 bg-gray-900 px-2 py-1 text-white"
            data-testid="daily-actions-topup-input"
          />
          <button type="submit" disabled={saving} className="rounded-md bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50">บันทึก</button>
          <button type="button" disabled={saving} onClick={() => { setEditing(false); setMessage(null) }} className="rounded-md border border-gray-600 px-3 py-1 text-xs font-semibold text-gray-200 hover:bg-gray-800">ยกเลิก</button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0">
            {settings.budget > 0 ? (
              <>
                งบเติมเดือนนี้ เหลือ <span className="font-semibold text-teal-200">{amount(settings.remaining)}</span> จาก {amount(settings.budget)}
                {plannedTopUpUsd > 0 && <> · ต้องเติมตามแผนวันนี้ <span className="font-semibold text-teal-200">{amount(plannedTopUpUsd)}</span></>}
              </>
            ) : (
              <>ยังไม่ได้ตั้งงบเติมเงินต่อเดือน · ระบบนับเฉพาะเงินใน Dime</>
            )}
          </p>
          <button
            type="button"
            onClick={() => { setDraft(settings.budget > 0 ? String(settings.budget) : ''); setEditing(true); setMessage(null) }}
            className="rounded-md border border-gray-600 px-3 py-1 text-xs font-semibold text-gray-200 hover:bg-gray-800"
            data-testid="daily-actions-topup-edit"
          >
            {settings.budget > 0 ? 'แก้งบ' : 'ตั้งงบ'}
          </button>
        </div>
      )}
      <p className="mt-1 text-[11px] text-gray-500">
        เงินพร้อมช้อน = เงินใน Dime + งบเดือนนี้ที่เหลือ (งบ − ยอดเติมทุนที่บันทึกในเดือนนี้ตามเวลาไทย) · ไม่ใช่คำแนะนำให้ซื้อ
      </p>
      {message && <p className="mt-1 text-xs text-gray-400" role="status">{message}</p>}
    </div>
  )
}

export default function DailyActionsWorkspace() {
  const amount = useMoneyFormatter(fmtUsd)
  const [data, setData] = useState<DailyAnalysesPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [running, setRunning] = useState<{ index: number; total: number; symbol: string } | null>(null)
  const [runMessage, setRunMessage] = useState<string | null>(null)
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
    fetch('/api/daily-analyses/today', { cache: 'no-store' })
      .then(response => {
        if (!response.ok) throw new Error(`daily analyses ${response.status}`)
        return response.json() as Promise<DailyAnalysesPayload>
      })
      .then(payload => {
        if (cancelled) return
        setData(payload)
        setNowMs(Date.now())
        setLoadFailed(false)
      })
      .catch(() => { if (!cancelled) setLoadFailed(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [reloadKey])

  const plan = useMemo(() => buildActionPlan({
    analyses: data?.analyses ?? {},
    analysisDates: data?.analysisDates,
    staleSymbols: data?.staleSymbols,
    heldSymbols: data?.heldSymbols,
    heldShares: data?.heldShares,
  }), [data])

  const heldCount = data?.heldSymbols?.length ?? plan.rows.length
  const cronRun = data?.latestDailyCronRun
  // ผลจาก /api/analyze ไม่มี analysisMode (null) หรือเป็น MANUAL — คิดงบซื้อแยกทีละตัว ต่างจาก cron ที่แชร์งบก้อนเดียว
  const hasManualBuy = plan.rows.some(row => row.group === 'BUY' && (row.mode === null || row.mode === 'MANUAL'))
  const staleOrderCount = plan.rows.filter(row => row.stale && (row.group === 'BUY' || row.group === 'SELL_PARTIAL' || row.group === 'SELL_ALL')).length

  // วิเคราะห์ใหม่ทีละตัวผ่าน /api/analyze เดิม — เรียกจากปุ่ม "ยืนยัน" ในกล่องยืนยันเท่านั้น (guard/แคช/การบันทึกผลชุดเดียวกับเดิม) หยุดเมื่อโควตา AI เต็ม
  async function reanalyzeAll() {
    const symbols = [...(data?.heldSymbols ?? [])]
    // v1.41.54: ปิดกล่องยืนยันก่อนเสมอ แม้ไม่มีหุ้นหรือกำลังวิเคราะห์อยู่ (ไม่ให้กล่องค้างหลังกด "ยืนยัน")
    setConfirming(false)
    if (symbols.length === 0 || runningRef.current) return
    runningRef.current = true
    setRunMessage(null)
    let failed = 0
    let stoppedForQuota = false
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
            failed++
            // 401/403 = ล็อกอิน/PIN หมดอายุ ยิงต่อก็ล้มทุกตัว
            if (response.status === 401 || response.status === 403) { sessionExpired = true; break }
            continue
          }
          const result = await response.json() as DetailedAnalysisResult
          if (result.error === 'RATE_LIMIT') { stoppedForQuota = true; break }
          if (result.error) failed++
        } catch {
          failed++
        }
      }
      if (!mounted.current) return
      setRunning(null)
      setRunMessage(sessionExpired
        ? 'เซสชันหมดอายุหรือยังไม่ได้ปลดล็อก PIN หยุดวิเคราะห์ กรุณาเข้าสู่ระบบ/ปลดล็อกแล้วลองใหม่'
        : stoppedForQuota
          ? 'โควตา AI เต็ม หยุดวิเคราะห์ ตัวที่เหลือยังเป็นผลเดิม ลองใหม่ภายหลัง'
          : failed > 0 ? `วิเคราะห์ไม่สำเร็จ ${failed} ตัว ตัวนั้นยังเป็นผลเดิม` : 'วิเคราะห์ใหม่เสร็จแล้ว')
      setReloadKey(key => key + 1)
    } finally {
      runningRef.current = false
    }
  }


  return (
    <div ref={workspaceRef} tabIndex={-1} className="space-y-4 outline-none" data-testid="daily-actions-workspace">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white md:text-2xl">✅ คำแนะนำวันนี้</h1>
          <p className="mt-1 text-sm text-gray-400">
            สรุปผลวิเคราะห์ล่าสุดของหุ้นที่ถืออยู่ว่าตัวไหนควรถือต่อ ช้อนเพิ่ม หรือขาย พร้อมจำนวนหุ้นและมูลค่า · อ่านจากผลที่ระบบวิเคราะห์ไว้แล้ว ไม่เรียก AI ซ้ำ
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
      {cronRun && ['failed', 'partial', 'rate_limited'].includes(cronRun.status) && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300" data-testid="daily-actions-cron-banner">
          ⚠️ รอบวิเคราะห์รายวัน {cronRun.run_date} วิเคราะห์ไม่สำเร็จ {Number(cronRun.failed) + Number(cronRun.rate_limited)} ตัว (สำเร็จ {Number(cronRun.processed)} ตัว) ตัวที่ไม่สำเร็จยังเป็นผลของรอบก่อน
        </p>
      )}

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
              {PLAN_GROUP_ORDER.filter(group => plan.totals.counts[group] > 0).map(group => (
                <span key={group} className={`rounded-full border px-3 py-1 text-xs font-semibold ${GROUP_STYLE[group]}`}>
                  {GROUP_ICON[group]} {PLAN_GROUP_LABEL[group]} {plan.totals.counts[group]} ตัว
                </span>
              ))}
            </div>
            {(plan.totals.buyUsd > 0 || plan.totals.sellUsd > 0) && (
              <p className="mt-3 text-sm text-gray-300" data-testid="daily-actions-totals">
                {plan.totals.buyUsd > 0 && <>ซื้อรวม <span className="font-semibold text-green-400">{amount(plan.totals.buyUsd)}</span></>}
                {plan.totals.buyUsd > 0 && plan.totals.sellUsd > 0 && ' · '}
                {plan.totals.sellUsd > 0 && <>ขายรวม <span className="font-semibold text-orange-400">{amount(plan.totals.sellUsd)}</span></>}
              </p>
            )}
            {plan.totals.missingNumbers > 0 && (
              <p className="mt-2 text-xs text-gray-500">มี {plan.totals.missingNumbers} ตัวที่ผลวิเคราะห์ไม่มีตัวเลขจำนวนหุ้น จึงไม่รวมในยอดข้างบน</p>
            )}
            {staleOrderCount > 0 && (
              <p className="mt-2 text-xs text-amber-300" data-testid="daily-actions-stale-totals">ยอดรวมนี้รวม {staleOrderCount} ตัวที่พอร์ตถูกแก้หลังวิเคราะห์ ตัวเลขอาจไม่ตรงกับพอร์ตตอนนี้</p>
            )}
            <TopupBudgetBar plannedTopUpUsd={plan.totals.topUpUsd} />
            {hasManualBuy && (
              <p className="mt-2 text-xs text-gray-500">ผลที่วิเคราะห์เองคิดเงินซื้อแยกทีละตัว ยอดซื้อรวมอาจเกินเงินที่พร้อมใช้ โปรดเทียบกับเงินสดก่อนทำจริง</p>
            )}
          </section>

          {PLAN_GROUP_ORDER.map(group => {
            const rows = plan.rows.filter(row => row.group === group)
            if (rows.length === 0) return null
            return (
              <section key={group} className="space-y-2" data-testid={`daily-actions-group-${group}`}>
                <h2 className="text-sm font-semibold text-gray-300">{GROUP_ICON[group]} {PLAN_GROUP_LABEL[group]} ({rows.length})</h2>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {rows.map(row => <RowCard key={row.symbol} row={row} nowMs={nowMs} />)}
                </div>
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

'use client'

import { useEffect, useState } from 'react'
import ConfirmPanel from '@/components/ui/ConfirmPanel'
import type { PendingSplit, RecordedSplit, SplitMode } from '@/lib/stock-splits'

// v1.46.0: บันทึกการแตกพาร์/รวมพาร์ — ทุกครั้งขอตัวเลขก่อน/หลังจากเซิร์ฟเวอร์มาให้ดูก่อน แล้วจึงกดยืนยัน
export const STOCK_SPLIT_CHANGED_EVENT = 'stock-split-changed'

interface SplitStatePayload {
  available?: boolean
  recorded?: RecordedSplit[]
  pending?: PendingSplit[]
  unchecked?: string[]
  error?: string
}

interface SplitRequest {
  symbol: string
  effective_date: string
  numerator: number
  denominator: number
  mode: SplitMode
  trades_before?: string[]
  trades_after?: string[]
}

interface SameDayTrade { id: string; transaction_type: string; shares: number; created_at: string }

class SameDayTradesError extends Error {
  constructor(message: string, readonly trades: SameDayTrade[]) { super(message) }
}

interface SplitPreview {
  shares_now: number | null
  shares_ledger: number | null
  shares_before: number | null
  shares_after: number | null
  cost_before: number | null
  cost_after: number | null
}

const MODE_LABEL: Record<SplitMode, string> = {
  ADJUSTED: 'ระบบปรับหุ้นและต้นทุนให้แล้ว',
  LEDGER_ONLY: 'แก้หุ้นในพอร์ตเอง',
  DISMISSED: 'ไม่ใช่การแตกพาร์',
}

const shares = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 8 })
const TRADE_LABEL: Record<string, string> = { BUY: 'ซื้อ', SELL: 'ขาย', OPENING_POSITION: 'ยอดตั้งต้น' }
const bangkokDateTime = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' })
}
const usd = (value: number) => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
const numberOrNull = (value: unknown): number | null => value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value)

/** ความหมายของอัตราส่วนเป็นคำพูด: 10:1 = "1 หุ้นเดิม เป็น 10 หุ้นใหม่" */
const ratioText = (split: { numerator: number; denominator: number }) =>
  `${split.denominator.toLocaleString('en-US')} หุ้นเดิม เป็น ${split.numerator.toLocaleString('en-US')} หุ้นใหม่`
const kindText = (split: { numerator: number; denominator: number }) => split.numerator > split.denominator ? 'แตกพาร์' : 'รวมพาร์'

/** ทางเลือก "แก้ไปแล้ว": ให้เห็นจำนวนในพอร์ตตอนนี้ก่อนยืนยันว่าเป็นจำนวนหลังแตกพาร์จริง */
function heldNowText(preview: SplitPreview | null): string {
  const now = preview?.shares_now ?? null
  const ledger = preview?.shares_ledger ?? null
  if (now === null) return 'ไม่มีหุ้นตัวนี้ในพอร์ตแล้ว'
  if (ledger === null) return `พอร์ตตอนนี้มี ${shares(now)} หุ้น ต้องเป็นจำนวนหลังแตกพาร์/รวมพาร์แล้ว กรุณาเทียบกับแอปโบรกเกอร์ก่อนยืนยัน`
  return Math.abs(now - ledger) <= 0.000001
    ? `พอร์ตตอนนี้มี ${shares(now)} หุ้น ตรงกับธุรกรรมหลังแปลงแล้ว`
    : `พอร์ตตอนนี้มี ${shares(now)} หุ้น แต่ธุรกรรมหลังแปลงได้ ${shares(ledger)} หุ้น กรุณาเทียบกับแอปโบรกเกอร์ก่อนยืนยัน`
}

function confirmMessage(request: SplitRequest, preview: SplitPreview | null): string {
  const title = `${request.symbol} ${kindText(request)} ${ratioText(request)} มีผล ${request.effective_date}`
  if (request.mode === 'DISMISSED') return `${title}\nบันทึกว่ารายการนี้ไม่ใช่การแตกพาร์ของหุ้นที่ถือ และไม่เตือนอีก · ไม่เปลี่ยนตัวเลขใดในพอร์ต`
  if (request.mode === 'LEDGER_ONLY') return `${title}\n${heldNowText(preview)}\nระบบจะไม่เปลี่ยนจำนวนหุ้นและต้นทุนในพอร์ต · ใช้แปลงรายการเก่าตอนคำนวณกำไรและกราฟเท่านั้น`
  const lines = [title]
  if (preview?.shares_before != null && preview.shares_after != null) lines.push(`จำนวนหุ้น ${shares(preview.shares_before)} → ${shares(preview.shares_after)}`)
  if (preview?.cost_before != null && preview.cost_after != null) {
    lines.push(`ต้นทุนเฉลี่ยต่อหุ้น ${usd(preview.cost_before)} → ${usd(preview.cost_after)}`)
    if (preview.shares_before != null) lines.push(`เงินลงทุนรวมเท่าเดิม ${usd(preview.cost_before * preview.shares_before)}`)
  } else {
    lines.push('หุ้นนี้ยังไม่มีต้นทุนบันทึกไว้ จึงปรับเฉพาะจำนวนหุ้น')
  }
  lines.push('เงินสดและรายการธุรกรรมเดิมไม่เปลี่ยน')
  return lines.join('\n')
}

const request = ({ symbol, effective_date, numerator, denominator }: PendingSplit, mode: SplitMode): SplitRequest => ({ symbol, effective_date, numerator, denominator, mode })

export default function StockSplitPanel() {
  const [state, setState] = useState<SplitStatePayload | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [draft, setDraft] = useState({ symbol: '', effective_date: '', oldShares: '1', newShares: '', mode: 'ADJUSTED' as SplitMode })
  const [review, setReview] = useState<{ request: SplitRequest; preview: SplitPreview | null } | null>(null)
  const [undoTarget, setUndoTarget] = useState<RecordedSplit | null>(null)
  // พอร์ตเปลี่ยนหลังบันทึก คืนค่าเดิมไม่ได้ เหลือทางเดียวคือลบเฉพาะบันทึก
  const [recordOnlyTarget, setRecordOnlyTarget] = useState<RecordedSplit | null>(null)
  const [sameDay, setSameDay] = useState<{ request: SplitRequest; trades: SameDayTrade[]; answers: Record<string, 'before' | 'after'> } | null>(null)
  const [formOpen, setFormOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch('/api/stock-splits', { cache: 'no-store' })
      .then(async response => {
        const data = await response.json() as SplitStatePayload
        if (!response.ok) throw new Error(data.error || 'โหลดข้อมูลการแตกพาร์ไม่สำเร็จ')
        return data
      })
      .then(data => { if (!cancelled) setState(data) })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : 'โหลดข้อมูลการแตกพาร์ไม่สำเร็จ') })
    return () => { cancelled = true }
  }, [reloadKey])

  async function send(request: SplitRequest, extra: Record<string, unknown>): Promise<Record<string, unknown>> {
    const response = await fetch('/api/stock-splits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...request, ...extra }),
    })
    const data = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok) {
      const message = typeof data.error === 'string' ? data.error : 'บันทึกการแตกพาร์ไม่สำเร็จ'
      if (Array.isArray(data.same_day_trades) && data.same_day_trades.length) throw new SameDayTradesError(message, data.same_day_trades as SameDayTrade[])
      throw new Error(message)
    }
    return data
  }

  async function check(request: SplitRequest) {
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    setUndoTarget(null)
    setRecordOnlyTarget(null)
    setReview(null)
    setSameDay(null)
    try {
      const data = await send(request, { dry_run: true })
      setReview({
        request,
        preview: {
          shares_now: numberOrNull(data.shares_now),
          shares_ledger: numberOrNull(data.shares_ledger),
          shares_before: numberOrNull(data.shares_before),
          shares_after: numberOrNull(data.shares_after),
          cost_before: numberOrNull(data.cost_before),
          cost_after: numberOrNull(data.cost_after),
        },
      })
    } catch (err) {
      if (err instanceof SameDayTradesError) {
        setSameDay({ request, trades: err.trades, answers: {} })
      } else setError(err instanceof Error ? err.message : 'ตรวจตัวเลขไม่สำเร็จ')
    } finally {
      setBusy(false)
    }
  }

  function changed(message: string) {
    setNotice(message)
    setReloadKey(key => key + 1)
    window.dispatchEvent(new Event(STOCK_SPLIT_CHANGED_EVENT))
  }

  async function save() {
    if (!review || busy) return
    setBusy(true)
    setError(null)
    try {
      // ส่งจำนวนหุ้นที่เห็นในกล่องยืนยันไปด้วย ถ้าพอร์ตเปลี่ยนระหว่างนั้น ฐานข้อมูลจะไม่บันทึก
      await send(review.request, { dry_run: false, expected_shares: review.preview?.shares_now ?? null })
      if (review.request.mode === 'ADJUSTED') changed(`ปรับ ${review.request.symbol} แล้ว · กรุณาตรวจราคาในแผนเทรดและกฎเตือนของหุ้นนี้ ระบบไม่ได้แก้ให้`)
      else changed(`บันทึก ${review.request.symbol} แล้ว`)
      setDraft({ symbol: '', effective_date: '', oldShares: '1', newShares: '', mode: 'ADJUSTED' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกการแตกพาร์ไม่สำเร็จ')
    } finally {
      setReview(null)
      setBusy(false)
    }
  }

  function answerSameDay() {
    if (!sameDay) return
    const pick = (side: 'before' | 'after') => sameDay.trades.filter(trade => sameDay.answers[trade.id] === side).map(trade => trade.id)
    void check({ ...sameDay.request, trades_before: pick('before'), trades_after: pick('after') })
  }

  async function undo(target: RecordedSplit | null, recordOnly: boolean) {
    if (!target || busy) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/stock-splits?id=${encodeURIComponent(target.id)}${recordOnly ? '&record_only=1' : ''}`, { method: 'DELETE' })
      const data = await response.json().catch(() => ({})) as { error?: string; record_only_possible?: boolean }
      setRecordOnlyTarget(!response.ok && !recordOnly && data.record_only_possible ? target : null)
      if (!response.ok) throw new Error(data.error || 'ยกเลิกไม่สำเร็จ')
      changed(recordOnly
        ? `ลบบันทึกของ ${target.symbol} แล้ว จำนวนหุ้นและต้นทุนในพอร์ตไม่เปลี่ยน กรุณาแก้ให้ตรงกับโบรกเกอร์ แล้วบันทึกอัตราที่ถูกด้วย “แก้จำนวนหุ้นในพอร์ตไปแล้ว”`
        : `ยกเลิกรายการของ ${target.symbol} แล้ว`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ยกเลิกไม่สำเร็จ')
    } finally {
      setUndoTarget(null)
      setBusy(false)
    }
  }

  const pending = state?.pending ?? []
  const recorded = state?.recorded ?? []
  const unchecked = state?.unchecked ?? []
  if (state && state.available === false) return null

  const input = 'mt-1 w-full rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none'
  const small = 'rounded-lg border border-gray-600 px-3 py-2 text-sm text-gray-200 hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50'

  return (
    <section id="stock-splits" className="mb-6 scroll-mt-24 space-y-3" data-testid="stock-splits">
      {pending.filter(split => split.unusual).map(split => (
        <div key={`${split.symbol}-${split.effective_date}`} className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4" data-testid={`stock-split-unusual-${split.symbol}`}>
          <p className="font-semibold text-amber-300">⚠️ {split.symbol} มีการปรับหุ้นในอัตราที่ไม่ปกติ ({split.numerator.toLocaleString('en-US')}:{split.denominator.toLocaleString('en-US')}) มีผล {split.effective_date}</p>
          <p className="mt-1 text-sm text-gray-300">มักเป็นการแยกบริษัทลูก หรือรวมพาร์พร้อมแยกบริษัท ระบบจึงบอกไม่ได้ว่าจำนวนหุ้นเปลี่ยนไหม ระหว่างยังไม่ตอบ ระบบถือว่าไม่รู้มูลค่าของหุ้นนี้ จึงอาจไม่แนะนำซื้อเพิ่มทั้งตัวนี้และตัวอื่น กรุณาเทียบจำนวนหุ้นกับแอปโบรกเกอร์</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => { setDraft(current => ({ ...current, symbol: split.symbol, effective_date: split.effective_date })); setFormOpen(true) }} className={small}>จำนวนหุ้นเปลี่ยน กรอกอัตราจริง</button>
            <button type="button" disabled={busy} onClick={() => void check(request(split, 'DISMISSED'))} className={small}>จำนวนหุ้นไม่เปลี่ยน</button>
          </div>
        </div>
      ))}
      {pending.filter(split => !split.unusual).map(split => (
        <div key={`${split.symbol}-${split.effective_date}`} className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4" data-testid={`stock-split-pending-${split.symbol}`}>
          <p className="font-semibold text-amber-300">⚠️ {split.symbol} {kindText(split)}แล้ว: {ratioText(split)} (มีผล {split.effective_date})</p>
          <p className="mt-1 text-sm text-gray-300">
            {split.blocking
              ? 'จำนวนหุ้นและต้นทุนในพอร์ตยังเป็นก่อนวันนั้น ระบบจึงพักคำแนะนำของหุ้นนี้ กรุณายืนยันก่อนบันทึกซื้อขายรายการใหม่ ข้อมูลจาก Yahoo Finance ควรเทียบกับยอดในแอปโบรกเกอร์'
              : 'จำนวนหุ้นในพอร์ตปรับแล้ว เหลือกดบันทึกไว้เพื่อให้กำไรและกราฟของรายการเก่าคำนวณถูก'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {split.blocking && (
              <button type="button" disabled={busy} onClick={() => void check(request(split, 'ADJUSTED'))} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50">ดูตัวเลขก่อนยืนยัน</button>
            )}
            <button type="button" disabled={busy} onClick={() => void check(request(split, 'LEDGER_ONLY'))} className={split.blocking ? small : 'rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50'}>แก้จำนวนหุ้นในพอร์ตไปแล้ว</button>
            <button type="button" disabled={busy} onClick={() => void check(request(split, 'DISMISSED'))} className={small}>ไม่ใช่การแตกพาร์</button>
          </div>
        </div>
      ))}

      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400" data-testid="stock-split-error">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-green-500/30 bg-green-500/10 px-3 py-2 text-sm text-green-400" data-testid="stock-split-saved">✓ {notice}</p>}

      {review && (
        <ConfirmPanel
          ariaLabel="ยืนยันบันทึกการแตกพาร์"
          message={confirmMessage(review.request, review.preview)}
          confirmLabel={review.request.mode === 'ADJUSTED' ? 'ยืนยัน ปรับหุ้นและต้นทุน' : 'ยืนยัน บันทึก'}
          busy={busy}
          onConfirm={() => void save()}
          onCancel={() => setReview(null)}
          testId="stock-split-confirm"
        />
      )}
      {undoTarget && (
        <ConfirmPanel
          ariaLabel="ยืนยันยกเลิกการแตกพาร์"
          message={undoTarget.mode === 'ADJUSTED' && undoTarget.shares_before !== null && undoTarget.shares_after !== null
            ? `ยกเลิกการ${kindText(undoTarget)}ของ ${undoTarget.symbol}?\nจำนวนหุ้นกลับจาก ${shares(undoTarget.shares_after)} เป็น ${shares(undoTarget.shares_before)} และต้นทุนเฉลี่ยกลับเป็นค่าเดิม`
            : `ลบรายการของ ${undoTarget.symbol}? จำนวนหุ้นและต้นทุนในพอร์ตไม่เปลี่ยน`}
          confirmLabel="ยืนยัน ยกเลิกรายการนี้"
          cancelLabel="ไม่ยกเลิก"
          tone="danger"
          busy={busy}
          onConfirm={() => void undo(undoTarget, false)}
          onCancel={() => setUndoTarget(null)}
          testId="stock-split-undo"
        />
      )}

      {recordOnlyTarget && (
        <ConfirmPanel
          ariaLabel="ยืนยันลบเฉพาะบันทึกการแตกพาร์"
          message={`ลบเฉพาะบันทึกของ ${recordOnlyTarget.symbol}?\nใช้เมื่อใส่อัตราผิดแล้วซื้อขายต่อไปแล้ว · จำนวนหุ้นและต้นทุนในพอร์ตจะไม่เปลี่ยน คุณต้องแก้ให้ตรงกับโบรกเกอร์เอง แล้วบันทึกอัตราที่ถูกอีกครั้ง`}
          confirmLabel="ยืนยัน ลบเฉพาะบันทึก"
          cancelLabel="ไม่ลบ"
          tone="danger"
          busy={busy}
          onConfirm={() => void undo(recordOnlyTarget, true)}
          onCancel={() => setRecordOnlyTarget(null)}
          testId="stock-split-record-only"
        />
      )}
      {sameDay && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4" data-testid="stock-split-same-day">
          <p className="font-semibold text-amber-300">รายการของ {sameDay.request.symbol} วันที่ {sameDay.request.effective_date} ซื้อขายก่อนหรือหลังแตกพาร์?</p>
          <p className="mt-1 text-sm text-gray-300">วันที่ในธุรกรรมเป็นวันที่ไทย ถ้าทำรายการหลังเที่ยงคืนถึงเช้าของวันนั้น ตลาดสหรัฐยังเป็นวันก่อนหน้า จึงเป็นหุ้นก่อนแตกพาร์ ดูจากจำนวนหุ้นและราคาในแอปโบรกเกอร์ได้</p>
          <ul className="mt-3 space-y-2">
            {sameDay.trades.map(trade => (
              <li key={trade.id}>
                <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-200">
                  <legend className="mb-1">{TRADE_LABEL[trade.transaction_type] ?? trade.transaction_type} {shares(trade.shares)} หุ้น <span className="text-xs text-gray-400">· บันทึกในแอปเมื่อ {bangkokDateTime(trade.created_at)}</span></legend>
                  {([['before', 'ก่อนแตกพาร์'], ['after', 'หลังแตกพาร์']] as const).map(([side, label]) => (
                    <label key={side} className="flex items-center gap-2">
                      <input type="radio" name={`same-day-${trade.id}`} checked={sameDay.answers[trade.id] === side} onChange={() => setSameDay(current => current && { ...current, answers: { ...current.answers, [trade.id]: side } })} />{label}
                    </label>
                  ))}
                </fieldset>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy || sameDay.trades.some(trade => !sameDay.answers[trade.id])} onClick={answerSameDay} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50">ดูตัวเลขก่อนยืนยัน</button>
            <button type="button" disabled={busy} onClick={() => setSameDay(null)} className={small}>ยกเลิก</button>
          </div>
        </div>
      )}

      <details open={formOpen} onToggle={event => setFormOpen(event.currentTarget.open)} className="rounded-xl border border-gray-800 bg-gray-900 px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold text-gray-300">
          แตกพาร์ / รวมพาร์{recorded.length > 0 ? ` (บันทึกแล้ว ${recorded.length})` : ''}
        </summary>
        <p className="mt-2 text-xs text-gray-400">ระบบตรวจจาก Yahoo Finance ให้อัตโนมัติและแจ้งด้านบน ถ้ายังไม่ขึ้นแต่โบรกเกอร์ปรับแล้ว บันทึกเองได้ที่นี่ · เงินลงทุนรวมและเงินสดไม่เปลี่ยน</p>
        {unchecked.length > 0 && <p className="mt-2 text-xs text-amber-300" data-testid="stock-split-unchecked">ตรวจไม่สำเร็จในรอบนี้: {unchecked.join(', ')}</p>}
        <form
          className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={event => {
            event.preventDefault()
            void check({
              symbol: draft.symbol.trim().toUpperCase(),
              effective_date: draft.effective_date,
              numerator: Number(draft.newShares),
              denominator: Number(draft.oldShares),
              mode: draft.mode,
            })
          }}
        >
          <label className="text-xs text-gray-400">หุ้น
            <input required maxLength={15} value={draft.symbol} onChange={event => setDraft(current => ({ ...current, symbol: event.target.value.toUpperCase() }))} className={input} />
          </label>
          <label className="text-xs text-gray-400">วันที่มีผล (วันแรกที่ซื้อขายราคาใหม่ ตามวันที่สหรัฐ)
            <input required type="date" value={draft.effective_date} onChange={event => setDraft(current => ({ ...current, effective_date: event.target.value }))} className={input} />
          </label>
          <label className="text-xs text-gray-400">ทุกกี่หุ้นเดิม
            <input required inputMode="numeric" pattern="[0-9]+" value={draft.oldShares} onChange={event => setDraft(current => ({ ...current, oldShares: event.target.value }))} className={input} />
          </label>
          <label className="text-xs text-gray-400">กลายเป็นกี่หุ้นใหม่
            <input required inputMode="numeric" pattern="[0-9]+" value={draft.newShares} onChange={event => setDraft(current => ({ ...current, newShares: event.target.value }))} className={input} />
          </label>
          <fieldset className="space-y-1 text-sm text-gray-300 sm:col-span-2 lg:col-span-3">
            <legend className="text-xs text-gray-400">จำนวนหุ้นในพอร์ตตอนนี้</legend>
            {([['ADJUSTED', 'ยังเป็นก่อนแตกพาร์ ให้ระบบปรับ'], ['LEDGER_ONLY', 'แก้จำนวนหุ้นในพอร์ตไปแล้ว']] as const).map(([mode, label]) => (
              <label key={mode} className="flex items-center gap-2">
                <input type="radio" name="split-mode" checked={draft.mode === mode} onChange={() => setDraft(current => ({ ...current, mode }))} />{label}
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={busy} className="self-end rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'กำลังตรวจ…' : 'ดูตัวเลขก่อนยืนยัน'}</button>
        </form>
        {recorded.length > 0 && (
          <ul className="mt-4 divide-y divide-gray-800 border-t border-gray-800 text-sm" data-testid="stock-split-list">
            {recorded.map(split => (
              <li key={split.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <p className="text-gray-200"><span className="font-semibold text-white">{split.symbol}</span> {split.mode === 'DISMISSED' ? '' : `${kindText(split)} `}{ratioText(split)} · {split.effective_date}</p>
                  <p className="text-xs text-gray-400">{MODE_LABEL[split.mode]}{split.shares_before !== null && split.shares_after !== null ? ` · ${shares(split.shares_before)} → ${shares(split.shares_after)} หุ้น` : ''}</p>
                </div>
                <button type="button" disabled={busy} onClick={() => { setReview(null); setSameDay(null); setRecordOnlyTarget(null); setError(null); setNotice(null); setUndoTarget(split) }} className={small}>ยกเลิกรายการ</button>
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
  )
}

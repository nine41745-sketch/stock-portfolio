'use client'

// v1.41.62: ประวัติเติมทุน — ดู เพิ่ม แก้ไข และลบรายการทุน (ยอดทุนตั้งต้น / เติมทุน / ถอนทุน)
// ทุกการบันทึกผ่าน /api/capital-movements ซึ่งปรับเงินสด Dime และเงินลงทุนสะสมในทรานแซกชันเดียว

import { useCallback, useEffect, useState } from 'react'

export type MovementType = 'OPENING' | 'DEPOSIT' | 'WITHDRAW'

interface Movement {
  id: string
  movement_type: MovementType
  amount: number
  occurred_at: string
  note: string | null
}

interface FormState {
  movement_type: MovementType
  amount: string
  date: string
  time: string
  note: string
}

export interface CapitalTotals {
  initial_capital: number
  dime_balance: number
}

const TYPE_LABELS: Record<MovementType, string> = {
  OPENING: 'ทุนตั้งต้น',
  DEPOSIT: 'เติมทุน',
  WITHDRAW: 'ถอนทุน',
}

const TYPE_HINTS: Record<MovementType, string> = {
  OPENING: 'ไม่ขยับเงินสด Dime',
  DEPOSIT: 'เพิ่มเงินสด Dime เท่ากัน',
  WITHDRAW: 'ลดเงินสด Dime เท่ากัน',
}

// v1.41.65: ตอนแก้ไข SQL ขยับเงินสด Dime เฉพาะส่วนต่าง (ยอดใหม่ − ยอดเดิม) ไม่ใช่ทั้งก้อน
const EDIT_HINTS: Record<MovementType, string> = {
  OPENING: 'ไม่ขยับเงินสด Dime',
  DEPOSIT: 'เงินสด Dime ขยับเฉพาะส่วนต่างจากยอดเดิม',
  WITHDRAW: 'เงินสด Dime ขยับเฉพาะส่วนต่างจากยอดเดิม',
}

// ตรงกับ public.capital_movement_cash_effect: DEPOSIT เพิ่ม, WITHDRAW ลด, OPENING ไม่ขยับ
function cashEffect(type: MovementType, usd: number): number {
  return type === 'DEPOSIT' ? usd : type === 'WITHDRAW' ? -usd : 0
}

function bangkokParts(iso: string): { date: string; time: string } {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return { date: '', time: '' }
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Bangkok',
  }).formatToParts(date).map(part => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

function blankForm(type: MovementType = 'DEPOSIT'): FormState {
  const now = bangkokParts(new Date().toISOString())
  return { movement_type: type, amount: '', date: now.date, time: now.time, note: '' }
}

export default function CapitalHistoryPanel({
  currency,
  exchangeRate,
  initialType,
  onClose,
  onTotalsChanged,
}: {
  currency: 'usd' | 'thb'
  exchangeRate: number
  // v1.41.65: ปุ่ม "+ เติมทุน" บนการ์ดเปิดฟอร์มเติมทุนทันที ส่วนปุ่ม "ประวัติ" ไม่ส่งค่านี้
  initialType?: MovementType
  onClose: () => void
  onTotalsChanged: (totals: CapitalTotals) => void
}) {
  const [items, setItems] = useState<Movement[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState<FormState | null>(() => initialType ? blankForm(initialType) : null)
  const [editingId, setEditingId] = useState<string | null>(null)
  // รายการเดิมและข้อความจำนวนเงินตอนเริ่มแก้ ใช้คำนวณส่วนต่างเงินสด Dime
  const [editingOriginal, setEditingOriginal] = useState<{ item: Movement; amountText: string } | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Movement | null>(null)
  const [saving, setSaving] = useState(false)

  const thb = currency === 'thb'
  const fmt = (usd: number) => thb
    ? `฿${(usd * exchangeRate).toLocaleString('en-US', { maximumFractionDigits: 0 })}`
    : `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const hasOpening = items.some(item => item.movement_type === 'OPENING')

  // แปลงข้อความในช่องจำนวนเงินเป็น USD 2 ตำแหน่ง (ตรงกับ dime_balance / initial_capital); null = ยังใช้ไม่ได้
  // ถ้าแก้ไขแล้วไม่ได้เปลี่ยนตัวเลข ใช้ยอด USD เดิมตรงๆ เพื่อไม่ให้การแปลงบาทไปกลับทำให้เงินสด Dime ขยับ
  function amountToUsd(text: string): number | null {
    if (editingOriginal && text === editingOriginal.amountText) return editingOriginal.item.amount
    const entered = Number(text)
    if (text.trim() === '' || !Number.isFinite(entered) || entered <= 0) return null
    if (thb && !(exchangeRate > 0)) return null
    const usd = Math.round((thb ? entered / exchangeRate : entered) * 100) / 100
    return usd > 0 ? usd : null
  }

  const formUsd = form ? amountToUsd(form.amount) : null
  // ส่วนต่างเงินสด Dime ที่จะเกิดเมื่อบันทึก (null = ยังไม่รู้เพราะจำนวนเงินยังไม่ครบ)
  const cashDelta = form && formUsd !== null
    ? Math.round((cashEffect(form.movement_type, formUsd) - (editingOriginal ? cashEffect(editingOriginal.item.movement_type, editingOriginal.item.amount) : 0)) * 100) / 100
    : null
  // OPENING ไม่ขยับเงินสดเลย; รายการใหม่ DEPOSIT/WITHDRAW ขยับเสมอ; การแก้ไขขยับเฉพาะเมื่อส่วนต่างไม่เป็น 0
  const movesCash = !!form && form.movement_type !== 'OPENING' && (cashDelta === null ? !editingId : cashDelta !== 0)
  const backDated = !!form && form.date !== '' && form.date < bangkokParts(new Date().toISOString()).date
  const cashDirection = cashDelta !== null ? (cashDelta > 0 ? 'เพิ่ม' : 'ลด') : form?.movement_type === 'DEPOSIT' ? 'เพิ่ม' : 'ลด'

  // ไม่ setState ก่อน await เพื่อให้เรียกจาก effect ได้ (สถานะ loading เริ่มต้นเป็น true อยู่แล้ว)
  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/capital-movements', { cache: 'no-store' })
      const data = await response.json() as { items?: Movement[]; error?: string }
      if (!response.ok) throw new Error(data.error ?? 'โหลดประวัติเติมทุนไม่สำเร็จ')
      setItems(data.items ?? [])
      setLoadFailed(false)
      setError(null)
    } catch (loadError) {
      // v1.41.65: โหลดไม่สำเร็จต้องไม่แสดงเป็น "ยังไม่มีรายการทุน"
      setLoadFailed(true)
      setError(loadError instanceof Error ? loadError.message : 'โหลดประวัติเติมทุนไม่สำเร็จ')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => { void load() }, 0)
    return () => clearTimeout(timer)
  }, [load])

  function applyTotals(data: Record<string, unknown>) {
    const capital = Number(data.initial_capital)
    const dime = Number(data.dime_balance)
    if (Number.isFinite(capital) && Number.isFinite(dime)) onTotalsChanged({ initial_capital: capital, dime_balance: dime })
  }

  function startEdit(item: Movement) {
    const parts = bangkokParts(item.occurred_at)
    const usd = item.amount
    const amountText = thb ? String(Math.round(usd * exchangeRate * 100) / 100) : String(usd)
    setEditingId(item.id)
    setEditingOriginal({ item, amountText })
    setForm({
      movement_type: item.movement_type,
      amount: amountText,
      date: parts.date,
      time: parts.time,
      note: item.note ?? '',
    })
    setError(null)
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!form) return
    const entered = Number(form.amount)
    if (!Number.isFinite(entered) || entered <= 0) { setError('กรุณาใส่จำนวนเงินมากกว่า 0'); return }
    const usd = amountToUsd(form.amount)
    if (usd === null && thb && !(exchangeRate > 0)) { setError('ยังไม่มีอัตราแลกเปลี่ยน สลับเป็น USD เพื่อบันทึก'); return }
    if (usd === null) { setError('จำนวนเงินน้อยเกินไป'); return }
    setSaving(true)
    setError(null)
    try {
      const query = editingId ? `?id=${encodeURIComponent(editingId)}` : ''
      const response = await fetch(`/api/capital-movements${query}`, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, amount: usd.toFixed(2) }),
      })
      const data = await response.json() as Record<string, unknown>
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'บันทึกไม่สำเร็จ')
      applyTotals(data)
      setForm(null)
      setEditingId(null); setEditingOriginal(null)
      await load()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'บันทึกไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return
    setSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/capital-movements?id=${encodeURIComponent(pendingDelete.id)}`, { method: 'DELETE' })
      const data = await response.json() as Record<string, unknown>
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'ลบไม่สำเร็จ')
      applyTotals(data)
      setPendingDelete(null)
      await load()
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'ลบไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="ประวัติเติมทุน">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl border border-gray-800 bg-gray-950 p-4 sm:rounded-2xl sm:p-5">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-white">ประวัติเติมทุน</h2>
            <p className="text-xs text-gray-500">เงินลงทุนสะสม = ทุนตั้งต้น + เติมทุน − ถอนทุน · เวลาไทย · จำนวนเงินเก็บเป็น USD</p>
          </div>
          <button onClick={onClose} className="rounded-md px-2 py-1 text-gray-400 hover:bg-gray-800 hover:text-white" aria-label="ปิด">✕</button>
        </div>

        {!form && (
          <div className="mb-3 flex flex-wrap gap-2">
            <button onClick={() => { setEditingId(null); setEditingOriginal(null); setForm(blankForm('DEPOSIT')); setError(null) }} className="rounded-lg bg-green-600 px-3 py-2 text-sm font-semibold text-white hover:bg-green-500">+ เติมทุน</button>
            <button onClick={() => { setEditingId(null); setEditingOriginal(null); setForm(blankForm('WITHDRAW')); setError(null) }} className="rounded-lg bg-gray-800 px-3 py-2 text-sm text-gray-200 hover:bg-gray-700">− ถอนทุน</button>
            {!hasOpening && !loading && !loadFailed && (
              <button onClick={() => { setEditingId(null); setEditingOriginal(null); setForm(blankForm('OPENING')); setError(null) }} className="rounded-lg bg-gray-800 px-3 py-2 text-sm text-gray-200 hover:bg-gray-700">ตั้งทุนตั้งต้น</button>
            )}
          </div>
        )}

        {form && (
          <form onSubmit={submit} className="mb-4 grid gap-3 rounded-xl border border-gray-800 bg-gray-900 p-3 sm:grid-cols-2">
            <p className="text-sm font-semibold text-white sm:col-span-2">
              {editingId ? 'แก้ไข' : 'เพิ่ม'}{TYPE_LABELS[form.movement_type]} <span className="font-normal text-gray-500">({(editingId ? EDIT_HINTS : TYPE_HINTS)[form.movement_type]})</span>
            </p>
            <label className="text-sm text-gray-300">
              จำนวนเงิน ({thb ? 'บาท' : 'USD'})
              <input required type="number" min="0.01" step="0.01" inputMode="decimal" value={form.amount}
                onChange={event => setForm(current => current && ({ ...current, amount: event.target.value }))}
                className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-white" />
            </label>
            <label className="text-sm text-gray-300">
              หมายเหตุ (ถ้ามี)
              <input value={form.note} maxLength={1000}
                onChange={event => setForm(current => current && ({ ...current, note: event.target.value }))}
                className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-white" />
            </label>
            <label className="text-sm text-gray-300">
              วันที่
              <input required type="date" value={form.date}
                onChange={event => setForm(current => current && ({ ...current, date: event.target.value }))}
                className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-white" />
            </label>
            <label className="text-sm text-gray-300">
              เวลา (เวลาไทย)
              <input required type="time" value={form.time}
                onChange={event => setForm(current => current && ({ ...current, time: event.target.value }))}
                className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-white" />
            </label>
            {thb && <p className="text-xs text-gray-500 sm:col-span-2">แปลงเป็น USD ด้วยเรต {exchangeRate.toFixed(2)} ตอนบันทึก</p>}
            {form.movement_type !== 'OPENING' && cashDelta !== null && (
              <p className="text-xs text-gray-400 sm:col-span-2">
                {cashDelta === 0
                  ? 'ยอดเท่าเดิม — บันทึกแล้วเงินสด Dime ไม่ขยับ'
                  : `บันทึกแล้วเงินสด Dime จะ${cashDirection} ${fmt(Math.abs(cashDelta))}${editingId ? ' (ส่วนต่างจากยอดเดิม)' : ''}`}
              </p>
            )}
            {/* v1.41.65: เตือนทั้งรายการใหม่และการแก้ไข เฉพาะเมื่อการบันทึกขยับเงินสด Dime จริง */}
            {movesCash && backDated && (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 sm:col-span-2" role="note">
                วันที่ย้อนหลัง: ระบบจะ{cashDirection}เงินสด Dime ตอนบันทึกวันนี้ ไม่ใช่ย้อนไปวันที่เลือก ถ้าเงินก้อนนี้อยู่ใน Dime แล้ว ให้รวมไว้ใน &quot;ทุนตั้งต้น&quot; แทน (ไม่ขยับเงินสด)
              </p>
            )}
            {movesCash && (
              <p className="text-xs text-amber-400/90 sm:col-span-2">บันทึกรายการนี้จะขยับเงินสด Dime ทำให้แก้รายการซื้อ/ขายล่าสุดที่ Sync ไว้ไม่ได้อีก</p>
            )}
            <div className="flex gap-2 sm:col-span-2">
              <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50">{saving ? 'กำลังบันทึก…' : 'บันทึก'}</button>
              <button type="button" disabled={saving} onClick={() => { setForm(null); setEditingId(null); setEditingOriginal(null) }} className="rounded-lg bg-gray-800 px-3 py-2 text-sm text-gray-300 hover:bg-gray-700">ยกเลิก</button>
            </div>
          </form>
        )}

        {pendingDelete && (
          <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-100">
            <p>ลบ{TYPE_LABELS[pendingDelete.movement_type]} {fmt(pendingDelete.amount)} วันที่ {bangkokParts(pendingDelete.occurred_at).date} {bangkokParts(pendingDelete.occurred_at).time} น.?</p>
            <p className="mt-1 text-xs text-red-200/80">{pendingDelete.movement_type === 'OPENING' ? 'ไม่ขยับเงินสด Dime' : `ระบบจะย้อนเงินสด Dime ${pendingDelete.movement_type === 'DEPOSIT' ? 'ลง' : 'ขึ้น'} ${fmt(pendingDelete.amount)}`} และคำนวณเงินลงทุนสะสมใหม่</p>
            <div className="mt-2 flex gap-2">
              <button disabled={saving} onClick={() => void confirmDelete()} className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50">ยืนยันลบ</button>
              <button disabled={saving} onClick={() => setPendingDelete(null)} className="rounded-lg bg-gray-800 px-3 py-1.5 text-xs text-gray-300">ยกเลิก</button>
            </div>
          </div>
        )}

        {error && <p className="mb-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200" role="alert">{error}</p>}

        {loading ? (
          <p className="py-6 text-center text-sm text-gray-500">กำลังโหลด…</p>
        ) : loadFailed && items.length === 0 ? (
          <div className="py-6 text-center text-sm text-gray-400">
            <p>โหลดประวัติเติมทุนไม่สำเร็จ ยังไม่รู้ว่ามีรายการหรือไม่</p>
            <button onClick={() => { setLoading(true); setError(null); void load() }} className="mt-2 rounded-lg bg-gray-800 px-3 py-1.5 text-xs text-gray-200 hover:bg-gray-700">ลองโหลดใหม่</button>
          </div>
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-sm text-gray-500">ยังไม่มีรายการทุน</p>
        ) : (
          <ul className="divide-y divide-gray-800 rounded-xl border border-gray-800">
            {items.map(item => {
              const when = bangkokParts(item.occurred_at)
              const sign = item.movement_type === 'WITHDRAW' ? '−' : '+'
              return (
                <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm text-white">
                      <span className={item.movement_type === 'WITHDRAW' ? 'text-red-400' : 'text-green-400'}>{sign}{fmt(item.amount)}</span>
                      <span className="ml-2 text-xs text-gray-400">{TYPE_LABELS[item.movement_type]}</span>
                    </p>
                    <p className="text-xs text-gray-500">{when.date} {when.time} น.{item.note ? ` · ${item.note}` : ''}</p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button onClick={() => startEdit(item)} disabled={saving} className="rounded-md px-2 py-1 text-xs text-gray-400 hover:bg-gray-800 hover:text-white" title="แก้ไข">✏️</button>
                    <button onClick={() => { setPendingDelete(item); setError(null) }} disabled={saving} className="rounded-md px-2 py-1 text-xs text-gray-400 hover:bg-gray-800 hover:text-red-300" title="ลบ">🗑️</button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

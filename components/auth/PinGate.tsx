'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { PIN_LENGTH, shouldAutoSubmitPin } from '@/lib/pin-auto-submit'
import { markTabUnlocked } from '@/lib/pin-presence-client'

type Screen = 'loading' | 'setup' | 'enter' | 'locked'

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

// PinGate — จัดการทั้ง flow ของหน้า /pin: เช็คสถานะก่อน (ตั้ง PIN ยัง/ล็อกอยู่ไหม) แล้วสลับหน้าจอ
// ที่เหมาะสม server (locked_until, failed_attempts) เป็น source of truth เสมอ — countdown ฝั่งนี้ใช้เพื่อ
// UX เท่านั้น ไม่ใช่ตัวตัดสินว่า verify ได้หรือยัง (refresh หน้าแล้ว countdown รีเซ็ตไม่ได้ เพราะทุกครั้งที่
// verify ระบบเช็ค locked_until จาก DB ตรงๆ อยู่ดี ต่อให้ client countdown บอกว่าหมดเวลาแล้วก็ตาม)
export default function PinGate({ userEmail, logoutFailed: sentByFailedLogout = false }: { userEmail: string; logoutFailed?: boolean }) {
  const [screen, setScreen] = useState<Screen>('loading')
  const [lockedUntil, setLockedUntil] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [logoutFailed, setLogoutFailed] = useState(sentByFailedLogout)
  const router = useRouter()

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch('/api/pin/status')
        if (!res.ok) { if (!cancelled) setScreen('setup'); return }
        const data = await res.json()
        if (cancelled) return
        if (!data.hasPin) {
          setScreen('setup')
        } else if (data.isLocked && data.lockedUntil) {
          setLockedUntil(data.lockedUntil)
          setScreen('locked')
        } else {
          setScreen('enter')
        }
      } catch {
        if (!cancelled) setScreen('enter')
      }
    })()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (screen !== 'locked') return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [screen])

  useEffect(() => {
    if (screen !== 'locked' || !lockedUntil) return
    if (new Date(lockedUntil).getTime() - now <= 0) {
      // countdown ฝั่ง UI หมดเวลาแล้ว — ลองเช็คสถานะจริงจาก server อีกครั้ง (server เป็น source of truth
      // เผื่อ clock ฝั่ง client เพี้ยน หรือ server ยัง lock อยู่จริงจากเหตุผลอื่น)
      fetch('/api/pin/status').then(r => r.json()).then(data => {
        if (data.isLocked && data.lockedUntil) {
          setLockedUntil(data.lockedUntil)
        } else {
          setScreen('enter')
        }
      }).catch(() => setScreen('enter'))
    }
  }, [now, screen, lockedUntil])

  async function handleUnlocked() {
    markTabUnlocked()
    router.push('/dashboard')
    router.refresh()
  }

  async function handleLogout() {
    setLogoutFailed(false)
    // ลบ PIN cookie ก่อนทุก logout path เพื่อ fail-closed แม้ browser/session restore หรือ sid fallback
    // การ signOut ยังเป็น source of truth ของ Supabase session; PIN lock เป็น cleanup เพิ่มอีกชั้น
    try {
      await fetch('/api/pin/lock', { method: 'POST', cache: 'no-store' })
    } catch {
      // best-effort: session binding + Supabase signOut ยังทำให้ cookie เก่าใช้ต่อกับ login session ใหม่ไม่ได้
    }
    // v1.47.6: ออกไม่สำเร็จต้องบอกในหน้านี้ ไม่พาไป /login ซึ่งจะเด้งกลับมาเงียบๆ เพราะบัญชียังเข้าสู่ระบบอยู่
    try {
      const { error } = await createClient().auth.signOut()
      if (error) throw error
      router.push('/login')
      router.refresh()
    } catch {
      setLogoutFailed(true)
    }
  }

  return (
    <>
      {logoutFailed && (
        <p role="alert" className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-center text-xs text-rose-300">
          ออกจากระบบไม่สำเร็จ บัญชียังเข้าสู่ระบบอยู่ กรุณาลองออกจากระบบอีกครั้ง
        </p>
      )}
      {renderScreen()}
    </>
  )

  function renderScreen() {
    if (screen === 'loading') {
      return (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500"><Spinner /> กำลังโหลด...</div>
      )
    }

    if (screen === 'locked' && lockedUntil) {
      const remaining = new Date(lockedUntil).getTime() - now
      return (
        <PinCard tone="danger" footer={<AccountFooter userEmail={userEmail} onLogout={handleLogout} />}>
          <div className="space-y-2 text-center" data-testid="pin-locked">
            <p className="text-sm font-medium text-rose-300">ใส่ PIN ผิดครบ 5 ครั้ง</p>
            <p className="text-xs text-slate-400">ลองใหม่ได้ในอีก</p>
            <p className="text-3xl font-semibold tabular-nums text-slate-50">{formatCountdown(remaining)}</p>
          </div>
        </PinCard>
      )
    }

    if (screen === 'setup') {
      return (
        <SetPinForm
          userEmail={userEmail}
          onSuccess={handleUnlocked}
          onLogout={handleLogout}
        />
      )
    }

    return (
      <EnterPinForm
        userEmail={userEmail}
        onSuccess={handleUnlocked}
        onLocked={(lu) => { setLockedUntil(lu); setScreen('locked'); setNow(Date.now()) }}
        onLogout={handleLogout}
      />
    )
  }
}

// v1.43.5: หน้า PIN ใช้สีโทน slate ที่ธีมสว่างไม่ remap (globals.css remap เฉพาะ gray/white/red/blue บางตัว)
// จึงเป็นธีมมืดเสมอและไม่เกิดตัวหนังสือเข้มบนพื้นเข้ม
export function PinCard({ children, footer, tone = 'default' }: { children: React.ReactNode; footer?: React.ReactNode; tone?: 'default' | 'danger' }) {
  return (
    <div
      className={`rounded-2xl border bg-slate-900/70 shadow-2xl shadow-black/50 backdrop-blur-sm ${tone === 'danger' ? 'border-rose-500/30' : 'border-white/10'}`}
      data-testid="pin-card"
    >
      <div className="px-6 pb-6 pt-7 sm:px-8">{children}</div>
      {footer && (
        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-6 py-3 text-xs sm:px-8" data-testid="pin-card-footer">
          {footer}
        </div>
      )}
    </div>
  )
}

function AccountFooter({ userEmail, onLogout }: { userEmail: string; onLogout: () => void }) {
  return (
    <>
      <span className="flex min-w-0 items-center gap-1.5 text-slate-500">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400/80" aria-hidden="true" />
        <span className="truncate" data-testid="pin-account-email">{userEmail}</span>
      </span>
      <button type="button" onClick={onLogout} className="shrink-0 text-slate-400 transition-colors hover:text-slate-100 focus:outline-none focus-visible:text-slate-100">
        ออกจากระบบ
      </button>
    </>
  )
}

function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin text-sky-400" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

// v1.11.0 (Show/Hide PIN): eye/eye-off เป็น inline SVG ล้วน ไม่เพิ่ม icon library ใหม่ (โปรเจกต์นี้ไม่มี
// icon library อยู่แล้ว — เช็คแล้วไม่มี lucide-react/heroicons/react-icons ใน package.json)
function EyeIcon({ open }: { open: boolean }) {
  return open ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a18.5 18.5 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  )
}

// v1.43.5: ช่อง PIN แบบ 6 กล่อง — ใต้กล่องยังเป็น <input> ตัวเดียวเหมือนเดิม (โปร่งใส คลุมทั้งแถว) จึงได้
// พิมพ์ต่อเนื่อง/Backspace/วางรหัส 6 หลัก/คีย์บอร์ดตัวเลขบนมือถือแบบ native และค่า PIN ยังผ่าน onChange เดิม
// ทุกตัวอักษร (กรองเฉพาะตัวเลข ตัดที่ 6 หลัก) — กล่องเป็นแค่ภาพแสดงผล ไม่มี state ของ PIN แยก
function PinInput({
  value, onChange, autoFocus, readOnly, invalid = false, shakeKey = 0, label = 'PIN 6 หลัก',
}: {
  value: string
  onChange: (v: string) => void
  autoFocus?: boolean
  readOnly?: boolean
  invalid?: boolean
  shakeKey?: number
  label?: string
}) {
  // v1.11.0 (Show/Hide PIN): visibility เป็น local state ต่อช่อง ไม่ persist ที่ไหน เปิดหน้าใหม่กลับเป็นซ่อนเสมอ
  const [visible, setVisible] = useState(false)
  const [focused, setFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  // v1.43.5: ระหว่างตรวจ PIN ปลดโฟกัส (ไม่มีเคอร์เซอร์ค้าง); ตรวจเสร็จแล้วรหัสผิด → กลับมาโฟกัสช่องแรก
  useEffect(() => {
    if (readOnly) inputRef.current?.blur()
    else if (autoFocus) inputRef.current?.focus()
  }, [readOnly, autoFocus])

  // ให้เคอร์เซอร์อยู่ท้ายเสมอ → พิมพ์ต่อกล่องถัดไป และ Backspace ลบย้อนจากกล่องสุดท้าย
  function keepCaretAtEnd() {
    const el = inputRef.current
    if (!el) return
    const end = el.value.length
    try { el.setSelectionRange(end, end) } catch { /* บาง browser ไม่รองรับกับ type=password */ }
  }

  const activeIndex = Math.min(value.length, PIN_LENGTH - 1)
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        <button
          type="button"
          onClick={() => setVisible(v => !v)}
          aria-label={visible ? 'ซ่อน PIN' : 'แสดง PIN'}
          className="rounded-md p-1 text-slate-500 transition-colors hover:text-slate-200 focus:outline-none focus-visible:text-slate-200 focus-visible:ring-1 focus-visible:ring-sky-400/60"
        >
          <EyeIcon open={visible} />
        </button>
      </div>
      <div className="relative">
        <div key={shakeKey} className={`grid grid-cols-6 gap-2 sm:gap-2.5 ${invalid ? 'pin-shake' : ''}`} data-testid="pin-boxes" aria-hidden="true">
          {Array.from({ length: PIN_LENGTH }, (_, i) => {
            const digit = value[i]
            const isActive = focused && !readOnly && i === activeIndex && value.length < PIN_LENGTH
            const border = invalid
              ? 'border-rose-500/80 bg-rose-500/[0.06]'
              : isActive
                ? 'border-sky-400 bg-slate-800/90 ring-2 ring-sky-400/25'
                : digit !== undefined
                  ? 'border-slate-500/70 bg-slate-800/80'
                  : 'border-white/10 bg-slate-800/50'
            return (
              <div
                key={i}
                className={`flex h-14 items-center justify-center rounded-xl border text-2xl font-semibold tabular-nums text-slate-50 transition-colors duration-150 ${border} ${readOnly ? 'opacity-60' : ''}`}
              >
                {digit !== undefined
                  ? (visible ? digit : <span className="h-2.5 w-2.5 rounded-full bg-slate-100" />)
                  : isActive ? <span className="h-6 w-0.5 animate-pulse rounded bg-sky-400" /> : null}
              </div>
            )
          })}
        </div>
        <input
          ref={inputRef}
          type={visible ? 'text' : 'password'}
          inputMode="numeric"
          // v1.10.11 hotfix: [0-9]{6} แทน \d* เพราะบาง browser ปฏิเสธ native pattern; server ยัง validate /^\d{6}$/ เหมือนเดิม
          pattern="[0-9]{6}"
          autoComplete="off"
          autoFocus={autoFocus}
          // v1.43.1: ระหว่างรอผลตรวจ PIN ล็อกช่องแบบ readOnly
          readOnly={readOnly}
          maxLength={PIN_LENGTH}
          value={value}
          aria-label={label}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onFocus={() => { setFocused(true); keepCaretAtEnd() }}
          onBlur={() => setFocused(false)}
          onClick={keepCaretAtEnd}
          onKeyUp={keepCaretAtEnd}
          className="absolute inset-0 h-full w-full cursor-text opacity-0"
          data-testid="pin-input"
        />
      </div>
    </div>
  )
}

function SetPinForm({ userEmail, onSuccess, onLogout }: { userEmail: string; onSuccess: () => void; onLogout: () => void }) {
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)

    if (!/^\d{6}$/.test(pin)) { setError('PIN ต้องเป็นตัวเลข 6 หลัก'); return }
    if (pin !== confirmPin) { setError('PIN และ PIN ยืนยันไม่ตรงกัน'); return }

    setLoading(true)
    try {
      const res = await fetch('/api/pin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin, confirmPin }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error ?? 'ตั้ง PIN ไม่สำเร็จ'); setLoading(false); return }
      onSuccess()
    } catch {
      setError('ตั้ง PIN ไม่สำเร็จ กรุณาลองใหม่')
      setLoading(false)
    }
  }

  return (
    <PinCard footer={<AccountFooter userEmail={userEmail} onLogout={onLogout} />}>
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="text-center">
          <p className="text-base font-semibold text-slate-50">ตั้ง PIN 6 หลัก</p>
          <p className="mt-1 text-xs text-slate-400">ใช้ PIN นี้ปลดล็อกพอร์ตได้ทุกเครื่อง</p>
        </div>
        <PinInput value={pin} onChange={setPin} autoFocus label="PIN" />
        <PinInput value={confirmPin} onChange={setConfirmPin} label="ยืนยัน PIN" />
        {error && <p className="text-center text-xs text-rose-400" role="alert">{error}</p>}
        <button
          type="submit"
          disabled={loading || pin.length !== 6 || confirmPin.length !== 6}
          className="w-full rounded-xl bg-sky-600 py-2.5 font-semibold text-slate-50 transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {loading ? 'กำลังตั้งค่า...' : 'ตั้ง PIN'}
        </button>
      </form>
    </PinCard>
  )
}

function EnterPinForm({
  userEmail, onSuccess, onLocked, onLogout,
}: {
  userEmail: string
  onSuccess: () => void
  onLocked: (lockedUntil: string) => void
  onLogout: () => void
}) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [shakeKey, setShakeKey] = useState(0)
  const submittingRef = useRef(false)

  // v1.43.5: ไม่มีปุ่มส่งแล้ว (ระบบตรวจเองเมื่อครบ 6 หลัก) แต่กด Enter ในช่องยังส่งฟอร์มได้
  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    void submitPin(pin)
  }

  // v1.43.1: พิมพ์/วางครบ 6 หลักแล้วส่งตรวจเอง — เรียกจาก onChange เท่านั้น (ไม่ใช้ useEffect) จึงส่งครั้งเดียว
  // ต่อการพิมพ์ครบ; ระหว่างรอผลไม่ส่งซ้ำ; รหัสผิดช่องถูกล้างจึงไม่วนส่งรหัสเดิม
  function handlePinChange(value: string) {
    setPin(value)
    if (shouldAutoSubmitPin(value, submittingRef.current)) void submitPin(value)
  }

  async function submitPin(pin: string) {
    setError(null)

    if (!/^\d{6}$/.test(pin)) { setError('PIN ต้องเป็นตัวเลข 6 หลัก'); return }
    // กัน double-submit ฝั่ง client — server ปลอดภัยจาก race อยู่แล้วผ่าน record_pin_attempt แบบ atomic
    if (submittingRef.current) return
    submittingRef.current = true

    setLoading(true)
    try {
      const res = await fetch('/api/pin/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      })
      const data = await res.json()
      if (res.status === 429 && data.lockedUntil) {
        onLocked(data.lockedUntil)
        return
      }
      if (!res.ok) {
        setError(data.error ?? 'PIN ไม่ถูกต้อง')
        setPin('')
        setShakeKey(k => k + 1)
        setLoading(false)
        submittingRef.current = false
        return
      }
      onSuccess()
    } catch {
      setError('เกิดข้อผิดพลาด กรุณาลองใหม่')
      setLoading(false)
      submittingRef.current = false
    }
  }

  // กล่องแดง + สั่น จนกว่าจะเริ่มพิมพ์ใหม่
  const invalid = error !== null && pin.length === 0
  return (
    <PinCard footer={<AccountFooter userEmail={userEmail} onLogout={onLogout} />}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="text-center">
          <p className="text-base font-semibold text-slate-50">ใส่ PIN 6 หลัก</p>
          <p className="mt-1 text-xs text-slate-400">พิมพ์ครบ 6 หลักแล้วระบบตรวจให้ทันที</p>
        </div>
        <PinInput value={pin} onChange={handlePinChange} autoFocus readOnly={loading} invalid={invalid} shakeKey={shakeKey} />
        <div className="flex min-h-[1.25rem] items-center justify-center" aria-live="polite">
          {loading ? (
            <p className="flex items-center gap-2 text-xs text-slate-400" data-testid="pin-checking">
              <Spinner /> กำลังตรวจสอบ...
            </p>
          ) : error ? (
            <p className="text-xs text-rose-400" role="alert">{error}</p>
          ) : null}
        </div>
      </form>
    </PinCard>
  )
}

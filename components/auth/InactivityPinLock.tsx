'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { idlePhase } from '@/lib/pin-presence'
import { forgetTabUnlock, isTabUnlocked, lastActivity, recordActivity, resumeTabUnlock } from '@/lib/pin-presence-client'

// ล็อกเฉพาะชั้น PIN โดยคง Supabase/Gmail session เดิมไว้ — ผู้ใช้กลับเข้า Portfolio ได้ด้วย PIN อย่างเดียว
// ล็อกเมื่อ (1) ไม่มีการใช้งาน 15 นาที (นับรวมทุกแท็บ; เซิร์ฟเวอร์บังคับเองอีกชั้นใน lib/pin-session.ts)
// หรือ (2) เปิดแอปใหม่หลังปิดแท็บของแอปครบทุกแท็บ (เซิร์ฟเวอร์รู้เองไม่ได้ หน้านี้จึงเป็นคนสั่งล็อก)
const HEARTBEAT_MS = 30_000
let lastSent = 0

export default function InactivityPinLock() {
  const router = useRouter()
  // false ตอนโหลดหน้าใหม่ = บังหน้าจอไว้จนกว่าจะรู้ว่าใช้การปลดล็อกเดิมต่อได้; เปลี่ยนหน้าในแอปเป็น true อยู่แล้ว
  const [verified, setVerified] = useState(isTabUnlocked)
  const [warn, setWarn] = useState(false)

  useEffect(() => {
    let stopped = false
    let ready = false
    let locking = false
    let checkTimer: ReturnType<typeof setInterval> | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let beatTimer: ReturnType<typeof setTimeout> | undefined

    async function lockPortfolio() {
      locking = true
      forgetTabUnlock()
      setVerified(false)
      try {
        const res = await fetch('/api/pin/lock', { method: 'POST', cache: 'no-store' })
        // 401 = หมด login แล้ว ไม่มีอะไรให้ล็อก ไปหน้า /pin แล้ว proxy จะพาไป /login
        if (!res.ok && res.status !== 401) throw new Error(`PIN lock failed: ${res.status}`)
        router.replace('/pin')
        router.refresh()
      } catch (error) {
        // ถ้า network สะดุด ห้าม signOut Gmail เป็น fallback — บังหน้าจอไว้แล้ว retry การล็อก PIN อีกครั้ง
        console.error('[inactivity-pin-lock] lock failed, retrying:', error)
        if (!stopped) retryTimer = setTimeout(lockPortfolio, 5_000)
      }
    }

    async function sendHeartbeat() {
      beatTimer = undefined
      // แท็บถูกล็อกหรือกำลังออกจากระบบแล้ว ไม่มีอะไรให้ต่ออายุ (ส่งไปก็ได้ 401)
      if (!isTabUnlocked()) return
      lastSent = Date.now()
      try {
        const res = await fetch('/api/pin/activity', { method: 'POST', cache: 'no-store', keepalive: true })
        if (res.status === 401 && !stopped && !locking) void lockPortfolio()
        // อ่านคำตอบทิ้ง: Chrome ค้างคำขอ no-store ไว้จนกว่าจะอ่านคำตอบ (ทำหลังสั่งล็อก การล็อกจึงไม่ต้องรอ)
        await res.text()
      } catch { /* ออฟไลน์: เซิร์ฟเวอร์จะล็อกเองเมื่อครบเวลา */ }
    }

    function check(): boolean {
      if (!ready || locking) return false
      const phase = idlePhase(lastActivity(), Date.now())
      if (phase === 'expired') { void lockPortfolio(); return false }
      setWarn(phase === 'warn')
      return true
    }

    function onActivity() {
      // เช็คหมดเวลาก่อนเสมอ: มือถือที่พับไว้นานต้องล็อก ไม่ใช่ให้การแตะครั้งแรกต่ออายุ
      if (!check()) return
      recordActivity()
      setWarn(false)
      if (beatTimer) return
      beatTimer = setTimeout(sendHeartbeat, Math.max(0, lastSent + HEARTBEAT_MS - Date.now()))
    }

    const onReturn = () => { check() }
    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'touchmove', 'wheel'] as const
    const listenerOptions = { passive: true, capture: true }

    void resumeTabUnlock().then(resumed => {
      if (stopped) return
      if (!resumed) { void lockPortfolio(); return }
      ready = true
      setVerified(true)
      if (!check()) return
      events.forEach(event => window.addEventListener(event, onActivity, listenerOptions))
      document.addEventListener('visibilitychange', onReturn)
      window.addEventListener('focus', onReturn)
      window.addEventListener('pageshow', onReturn)
      checkTimer = setInterval(check, 5_000)
    })

    return () => {
      stopped = true
      clearInterval(checkTimer)
      clearTimeout(retryTimer)
      // การใช้งานครั้งสุดท้ายก่อนเปลี่ยนหน้ายังต้องถึงเซิร์ฟเวอร์
      if (beatTimer) { clearTimeout(beatTimer); if (!locking) void sendHeartbeat() }
      events.forEach(event => window.removeEventListener(event, onActivity, listenerOptions))
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener('focus', onReturn)
      window.removeEventListener('pageshow', onReturn)
    }
  }, [router])

  if (!verified) {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-gray-950 text-sm text-gray-400" role="status" data-testid="pin-resume-check">
        กำลังตรวจสอบการล็อก...
      </div>
    )
  }

  if (!warn) return null

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] bg-yellow-500 text-black rounded-lg px-5 py-3 text-sm font-medium shadow-xl">
      ⚠️ ไม่มีการใช้งาน — อีก 1 นาทีจะล็อกพอร์ตและให้ใส่ PIN ใหม่
    </div>
  )
}

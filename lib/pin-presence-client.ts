// v1.46.1: จำว่าแท็บนี้ปลดล็อกอยู่ และเวลาใช้งานล่าสุดที่ทุกแท็บใช้ร่วมกัน (เรียกจากฝั่ง browser เท่านั้น)
// แท็บที่เปิดอยู่ถือ Web Lock แบบ shared ไว้ — ปิดแท็บแล้วเบราว์เซอร์ปล่อยให้เอง จึงรู้ได้ว่ายังมีแท็บอื่นเปิดอยู่ไหม
// แม้แท็บนั้นถูกพักอยู่เบื้องหลัง ถ้าเบราว์เซอร์ไม่รองรับ Web Locks จะถือว่าไม่มี (ถาม PIN ไว้ก่อน)
import { canResumeUnlock } from '@/lib/pin-presence'

const TAB_LOCK = 'stock-portfolio:pin-tab'
const MARKER_KEY = 'pin-tab' // sessionStorage: แยกต่อแท็บ
const ACTIVITY_KEY = 'pin-last-activity' // localStorage: ใช้ร่วมกันทุกแท็บ

let unlocked = false
let listening = false
let release: (() => void) | null = null
let pending: Promise<boolean> | null = null
let activity = 0

function storageGet(storage: () => Storage, key: string): string | null {
  try { return storage().getItem(key) } catch { return null }
}
function storageSet(storage: () => Storage, key: string, value: string) {
  try { storage().setItem(key, value) } catch { /* storage ปิดอยู่: รีเฟรชแล้วจะถาม PIN */ }
}
const writeMarker = (leftAt: number | null) => storageSet(() => sessionStorage, MARKER_KEY, JSON.stringify({ leftAt }))
function readMarker(): { leftAt: number | null } | null {
  try {
    const raw = storageGet(() => sessionStorage, MARKER_KEY)
    return raw ? JSON.parse(raw) as { leftAt: number | null } : null
  } catch { return null }
}

export function lastActivity(): number {
  return Math.max(activity, Number(storageGet(() => localStorage, ACTIVITY_KEY)) || 0)
}
export function recordActivity() {
  const now = Date.now()
  if (now - activity < 1000) return // mousemove ยิงถี่มาก
  activity = now
  storageSet(() => localStorage, ACTIVITY_KEY, String(now))
}

function holdTabLock() {
  if (release || !navigator.locks) return
  const held = new Promise<void>(resolve => { release = resolve })
  void navigator.locks.request(TAB_LOCK, { mode: 'shared' }, () => held).catch(() => {})
}
function dropTabLock() {
  release?.()
  release = null
}
async function otherTabOpen(): Promise<boolean> {
  try {
    const state = await navigator.locks.query()
    return !!state.held?.some(lock => lock.name === TAB_LOCK)
  } catch { return false }
}

function keepTab() {
  unlocked = true
  writeMarker(null)
  holdTabLock()
  if (listening) return
  listening = true
  window.addEventListener('pagehide', () => {
    if (!unlocked) return
    writeMarker(Date.now())
    dropTabLock() // หน้าที่เบราว์เซอร์เก็บไว้เผื่อกด Back ไม่นับว่ายังเปิดอยู่
  })
  window.addEventListener('pageshow', event => {
    if (!unlocked || !(event as PageTransitionEvent).persisted) return
    writeMarker(null)
    holdTabLock()
  })
}

export const isTabUnlocked = () => unlocked

// เรียกเมื่อใส่ PIN ถูกในแท็บนี้
export function markTabUnlocked() {
  activity = 0
  recordActivity()
  keepTab()
}

// เรียกเมื่อแท็บนี้ถูกล็อก
// ลบเครื่องหมายของแท็บด้วย ไม่อย่างนั้นกด F5 ระหว่างคำสั่งล็อกยังไม่สำเร็จจะใช้การปลดล็อกเดิมต่อได้
export function forgetTabUnlock() {
  unlocked = false
  dropTabLock()
  try { sessionStorage.removeItem(MARKER_KEY) } catch { /* storage ปิดอยู่: ไม่มีเครื่องหมายให้ลบ */ }
}

// เรียกตอนหน้าที่ต้องใช้ PIN เริ่มทำงาน: true = ใช้การปลดล็อกเดิมต่อได้
export function resumeTabUnlock(): Promise<boolean> {
  if (unlocked) return Promise.resolve(true)
  if (pending) return pending
  const marker = readMarker()
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  const now = Date.now()
  pending = otherTabOpen().then(otherOpen => {
    const resumed = canResumeUnlock({
      otherTabOpen: otherOpen,
      discarded: (document as Document & { wasDiscarded?: boolean }).wasDiscarded === true,
      hasMarker: marker !== null,
      leftAt: marker?.leftAt ?? null,
      now,
      navigationType: navigation?.type ?? '',
    })
    if (resumed) {
      if (!lastActivity()) recordActivity()
      keepTab()
    }
    pending = null
    return resumed
  })
  return pending
}

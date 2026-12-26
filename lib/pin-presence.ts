// v1.46.1: กติกาฝั่งหน้าจอเรื่อง "ปิดแท็บ" และ "ไม่ได้ใช้งาน" (ฟังก์ชันล้วน ไม่แตะ browser API)
import { AUTO_PIN_LOCK_MS, AUTO_PIN_LOCK_WARN_MS } from '@/lib/constants'

// รีเฟรช/โหลดหน้าใหม่ในแท็บเดิมใช้เวลาระหว่าง "ออกจากหน้าเก่า" ถึง "หน้าใหม่เริ่มทำงาน" ไม่เกินเท่านี้
export const RESUME_WINDOW_MS = 30_000

export type PinResume = {
  otherTabOpen: boolean // มีแท็บอื่นของแอปที่ปลดล็อกอยู่ยังเปิดอยู่
  discarded: boolean // เบราว์เซอร์ทิ้งแท็บเองเพื่อประหยัดหน่วยความจำ (ผู้ใช้ไม่ได้ปิด)
  hasMarker: boolean // แท็บนี้เคยปลดล็อก (sessionStorage)
  leftAt: number | null // เวลาที่หน้าก่อนของแท็บนี้ถูกปิด
  now: number
  navigationType: string
}

// หน้าที่เพิ่งโหลดใหม่ใช้การปลดล็อกเดิมต่อได้ไหม — ไม่เข้าเงื่อนไข = สั่งเซิร์ฟเวอร์ล็อก
// "back_forward" รวมการกู้แท็บที่ปิดไป (Ctrl+Shift+T) และการกู้ session หลังเปิดเบราว์เซอร์ใหม่ จึงถาม PIN
export function canResumeUnlock(r: PinResume): boolean {
  if (r.otherTabOpen) return true
  if (!r.hasMarker) return false
  if (r.discarded) return true
  if (r.navigationType === 'back_forward' || r.leftAt === null) return false
  const away = r.now - r.leftAt
  return away >= 0 && away <= RESUME_WINDOW_MS
}

export function idlePhase(lastActivity: number, now: number): 'active' | 'warn' | 'expired' {
  const idle = now - lastActivity
  if (idle >= AUTO_PIN_LOCK_MS) return 'expired'
  return idle >= AUTO_PIN_LOCK_WARN_MS ? 'warn' : 'active'
}

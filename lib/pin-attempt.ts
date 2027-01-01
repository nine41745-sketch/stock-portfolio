// v1.47.7: นับเป็นครั้งผิดก่อน แล้วค่อยตรวจ PIN — เดิมตรวจก่อนนับ คำขอที่ส่งพร้อมกันจึงผ่านด่านล็อกได้ทั้งหมด
// ก่อนที่ตัวนับจะขยับ (ลองได้เกิน 5 ครั้ง และ PIN ที่ถูกในชุดนั้นล้างการล็อกด้วย)
// record_pin_attempt ล็อกแถวใน DB แต่ละคำขอจึงได้ลำดับไม่ซ้ำกัน และมีแค่ลำดับ 1–5 ที่ได้ตรวจจริง

// ต้องเท่ากับเลขใน record_pin_attempt (supabase/migration_pin_security.sql)
export const MAX_PIN_ATTEMPTS = 5

type Recorded = PromiseLike<{ data: unknown; error: { message: string } | null }>

export type PinAttempt =
  | { outcome: 'ok' }
  | { outcome: 'wrong' }
  | { outcome: 'locked'; lockedUntil: string }
  | { outcome: 'error'; message: string }

export async function attemptPin(record: (success: boolean) => Recorded, verify: () => Promise<boolean>): Promise<PinAttempt> {
  const counted = await record(false)
  if (counted.error) return { outcome: 'error', message: counted.error.message }
  const row = (counted.data as Array<{ failed_attempts: number | null; locked_until: string | null }> | null)?.[0]
  // ไม่รู้ว่าเป็นครั้งที่เท่าไร = ไม่ตรวจ
  if (typeof row?.failed_attempts !== 'number') return { outcome: 'error', message: 'ตรวจ PIN ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' }

  if (row.failed_attempts <= MAX_PIN_ATTEMPTS && await verify()) {
    // ถูก: ล้างตัวนับ (รวมครั้งที่เพิ่งนับไว้ และการล็อกที่ครั้งที่ 5 ตั้งไว้ล่วงหน้า)
    const cleared = await record(true)
    return cleared.error ? { outcome: 'error', message: cleared.error.message } : { outcome: 'ok' }
  }
  return row.locked_until && new Date(row.locked_until).getTime() > Date.now()
    ? { outcome: 'locked', lockedUntil: row.locked_until }
    : { outcome: 'wrong' }
}

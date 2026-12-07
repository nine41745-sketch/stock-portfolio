// v1.41.62: ตรวจข้อมูลประวัติเติมทุน (OPENING / DEPOSIT / WITHDRAW) และรวมวันที่+เวลาไทยเป็น timestamp
// เงินทุนเก็บเป็น USD ทศนิยม 2 ตำแหน่ง ตาม user_settings.initial_capital / dime_balance (NUMERIC(15,2))

export class CapitalValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CapitalValidationError'
  }
}

export const CAPITAL_MOVEMENT_TYPES = ['OPENING', 'DEPOSIT', 'WITHDRAW'] as const
export type CapitalMovementType = typeof CAPITAL_MOVEMENT_TYPES[number]

export interface CapitalMovementInput {
  movement_type: CapitalMovementType
  amount: string
  occurred_at: string
  note: string | null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_CAPITAL_CENTS = BigInt('99999999999999') // 999,999,999,999.99
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000

export function parseCapitalId(value: unknown): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw new CapitalValidationError('รายการเติมทุนไม่ถูกต้อง')
  return value
}

// คงค่าเป็นข้อความทศนิยมจนถึง PostgreSQL เพื่อไม่ให้ float ปัดเศษ
export function parseCapitalAmount(value: unknown): string {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : ''
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(text)) throw new CapitalValidationError('จำนวนเงินต้องเป็นตัวเลขทศนิยมไม่เกิน 2 ตำแหน่ง')
  const [whole, fraction = ''] = text.split('.')
  const cents = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'))
  if (cents <= BigInt(0)) throw new CapitalValidationError('จำนวนเงินต้องมากกว่า 0')
  if (cents > MAX_CAPITAL_CENTS) throw new CapitalValidationError('จำนวนเงินมากเกินขอบเขตที่ระบบรองรับ')
  return fraction ? `${BigInt(whole).toString()}.${fraction}` : BigInt(whole).toString()
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

// วันที่ (YYYY-MM-DD) + เวลา (HH:MM) ตามเวลาไทย → ISO มี offset +07:00
export function toBangkokTimestamp(date: string, time: string): string {
  if (!isValidIsoDate(date)) throw new CapitalValidationError('วันที่ต้องอยู่ในรูปแบบ YYYY-MM-DD')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new CapitalValidationError('เวลาต้องอยู่ในรูปแบบ HH:MM')
  return `${date}T${time}:00+07:00`
}

function parseNote(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw new CapitalValidationError('หมายเหตุต้องเป็นข้อความ')
  const note = value.trim()
  if (!note) return null
  if (note.length > 1000) throw new CapitalValidationError('หมายเหตุยาวเกิน 1,000 ตัวอักษร')
  return note
}

export function parseCapitalMovementInput(body: Record<string, unknown>, now: Date = new Date()): CapitalMovementInput {
  const type = typeof body.movement_type === 'string' ? body.movement_type.trim().toUpperCase() : ''
  if (!(CAPITAL_MOVEMENT_TYPES as readonly string[]).includes(type)) throw new CapitalValidationError('ประเภทรายการทุนไม่ถูกต้อง')
  const date = typeof body.date === 'string' ? body.date.trim() : ''
  const time = typeof body.time === 'string' ? body.time.trim() : ''
  const occurred_at = toBangkokTimestamp(date, time)
  if (new Date(occurred_at).getTime() > now.getTime() + FUTURE_TOLERANCE_MS) {
    throw new CapitalValidationError('วันเวลาต้องไม่เกินวันพรุ่งนี้')
  }
  return {
    movement_type: type as CapitalMovementType,
    amount: parseCapitalAmount(body.amount),
    occurred_at,
    note: parseNote(body.note),
  }
}

// ผลต่อเงินสด Dime และยอดทุน (ใช้ใน UI/เทสต์ ให้ตรงกับ RPC)
export function capitalCashEffect(type: CapitalMovementType, amount: number): number {
  return type === 'DEPOSIT' ? amount : type === 'WITHDRAW' ? -amount : 0
}

export function capitalTotal(rows: Array<{ movement_type: CapitalMovementType; amount: number }>): number {
  const cents = rows.reduce((sum, row) => sum + Math.round(row.amount * 100) * (row.movement_type === 'WITHDRAW' ? -1 : 1), 0)
  return cents / 100
}

const CAPITAL_ERROR_MESSAGES: Record<string, { status: number; message: string }> = {
  'insufficient dime balance': { status: 409, message: 'เงินสดใน Dime ไม่พอสำหรับรายการนี้ (ยอดจะติดลบ)' },
  'capital cannot be negative': { status: 409, message: 'ยอดเงินลงทุนสะสมจะติดลบ กรุณาตรวจจำนวนเงินถอน' },
  'opening capital already exists': { status: 409, message: 'มียอดทุนตั้งต้นแล้ว แก้ไขรายการเดิมแทน' },
  'capital movement not found': { status: 404, message: 'ไม่พบรายการเติมทุนนี้' },
  'capital movement type cannot change': { status: 400, message: 'เปลี่ยนประเภทรายการไม่ได้ ลบแล้วสร้างใหม่แทน' },
  'capital time is in the future': { status: 400, message: 'วันเวลาต้องไม่เกินวันพรุ่งนี้' },
  'portfolio not found': { status: 404, message: 'ไม่พบพอร์ต' },
}

export function mapCapitalRpcError(message: string): { status: number; message: string } {
  return CAPITAL_ERROR_MESSAGES[message] ?? { status: 500, message: 'บันทึกรายการเติมทุนไม่สำเร็จ' }
}

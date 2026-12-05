export interface TradeCorrectionInput {
  transaction_id: string
  shares: string
  price: string
  fee: string
  reason: string
  expected_revision: number
}

export function parseTradeCorrection(value: unknown): TradeCorrectionInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ข้อมูลแก้ไขรายการไม่ถูกต้อง')
  const row = value as Record<string, unknown>
  const allowed = new Set(['transaction_id', 'shares', 'price', 'fee', 'reason', 'expected_revision'])
  if (Object.keys(row).some(key => !allowed.has(key))) throw new Error('แก้ไขได้เฉพาะจำนวนหุ้น ราคา และค่าธรรมเนียม')
  if (typeof row.transaction_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.transaction_id)) throw new Error('รหัสธุรกรรมไม่ถูกต้อง')
  if (typeof row.reason !== 'string' || row.reason.trim().length < 8 || row.reason.trim().length > 500) throw new Error('กรุณาระบุเหตุผล 8–500 ตัวอักษร')
  if (typeof row.expected_revision !== 'number' || !Number.isSafeInteger(row.expected_revision) || row.expected_revision < 0 || row.expected_revision > 2147483647) throw new Error('รุ่นรายการไม่ถูกต้อง กรุณาโหลดใหม่')
  // maxUnits นับเป็นหน่วยย่อยที่สุดของ scale นั้น (scale 6 = 1e-6, scale 8 = 1e-8)
  function decimal(input: unknown, field: string, maxUnits: string, zero = false, scale = 6): string {
    const text = typeof input === 'number' ? String(input) : typeof input === 'string' ? input.trim() : ''
    if (text.length > 32 || !new RegExp(`^\\d+(?:\\.\\d{1,${scale}})?$`).test(text)) throw new Error(`${field} ต้องเป็นเลขทศนิยมไม่เกิน ${scale} ตำแหน่ง`)
    const [whole, fraction = ''] = text.split('.')
    const units = BigInt(whole) * BigInt(10) ** BigInt(scale) + BigInt(fraction.padEnd(scale, '0'))
    if (units > BigInt(maxUnits) || (zero ? units < BigInt(0) : units <= BigInt(0))) throw new Error(`${field} ไม่ถูกต้องหรือเกินทศนิยม ${scale} ตำแหน่ง`)
    // Preserve exact decimal text through JSON until PostgreSQL parses NUMERIC.
    const canonicalFraction = fraction.replace(/0+$/, '')
    return `${BigInt(whole)}${canonicalFraction ? `.${canonicalFraction}` : ''}`
  }
  return {
    transaction_id: row.transaction_id,
    // v1.41.63: จำนวนหุ้น 8 ตำแหน่ง ขอบเขตเดิม 999,999,999.999999 (= 99999999999999900 หน่วย 1e-8) ตรงกับ SQL
    shares: decimal(row.shares, 'จำนวนหุ้น', '99999999999999900', false, 8),
    price: decimal(row.price, 'ราคา', '9999999999999999999'),
    fee: decimal(row.fee === '' || row.fee == null ? 0 : row.fee, 'ค่าธรรมเนียม', '9999999999999999999', true),
    reason: row.reason.trim(), expected_revision: row.expected_revision,
  }
}

// v1.41.61: งบซื้อสำหรับการวิเคราะห์หุ้น = เงินสด DIME อย่างเดียว (user_settings.dime_balance)
// เงินในธนาคาร (cash_balance) เป็นเงินนอกพอร์ต ยังไม่ได้โอนเข้า Dime จึงไม่นับเป็นงบซื้อ เพื่อกันนับซ้ำ
// ใช้ร่วมกันทั้ง cron daily, cron premarket และปุ่มวิเคราะห์ AI เพื่อให้ผลทุกจุดใช้กติกาเดียวกัน

function toNonNegativeAmount(value: unknown): number {
  const amount = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(amount) && amount > 0 ? amount : 0
}

export function resolveBuyingPower(dimeBalance: unknown): number {
  return toNonNegativeAmount(dimeBalance)
}

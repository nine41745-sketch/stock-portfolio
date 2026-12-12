// v1.43.1: หน้าใส่ PIN ส่งตรวจเองทันทีที่พิมพ์ครบ 6 หลัก (ไม่ต้องกดปุ่ม "เข้าสู่พอร์ต" อีกรอบ)
// ใช้เฉพาะฝั่ง UI: server ยังตรวจรูปแบบ /^\d{6}$/ (lib/pin.ts) และนับครั้งผิด/ล็อก 5 ครั้งเหมือนเดิม
// ไม่ส่งซ้ำขณะรอผล (inFlight) และเรียกจากการพิมพ์เท่านั้น จึงไม่วนส่งซ้ำหลังรหัสผิด (ช่องถูกล้างแล้ว)
export const PIN_LENGTH = 6

export function shouldAutoSubmitPin(pin: string, inFlight: boolean): boolean {
  return !inFlight && typeof pin === 'string' && /^\d{6}$/.test(pin)
}

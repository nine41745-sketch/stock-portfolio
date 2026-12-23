import { changelog as previousChangelog } from './changelog-v14411'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.45.0',
  date: 'Development History — Feature commit 2026-12-24 03:29:31 +07:00 (ไม่ใช่ Production)',
  changes: [
    'บันทึกและแก้รายการซื้อ/ขาย: แสดงยอดเงินรวมก่อนบันทึก และถามยืนยันเมื่อราคาห่างจากตลาดเกิน 25% พร้อมบอกถ้าน่าจะกรอกยอดรวมแทนราคาหรือสลับช่อง (ยังบันทึกได้ตามปกติ)',
    'การ์ดความแม่นยำของ AI: ตัวเลขใหญ่นับเฉพาะสัญญาณซื้อ/ขาย แยก “ถือ” ออก และบอกเกณฑ์ที่ใช้วัด',
    'บอกให้ชัดว่ากำไรในหน้าพอร์ตและหน้าผลงานเทียบกับอะไร (สูตรเดิม)',
    'คำแนะนำวันนี้: ขึ้นป้าย “หลุดแนวรับสำคัญ” เหมือนหน้าพอร์ต เป็นข้อมูลประกอบ ไม่เปลี่ยนคำแนะนำ',
  ],
  notes: [
    'ไม่มี SQL และไม่เปลี่ยนวิธีคำนวณกำไร เกณฑ์วิเคราะห์ หรือรอบอัตโนมัติ',
    'ถ้าเช็กราคาตลาดไม่ได้ ระบบบันทึกให้ตามเดิมและเตือนให้ตรวจราคาอีกครั้ง',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

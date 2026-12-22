import { changelog as previousChangelog } from './changelog-v1445'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.44.6',
  date: 'Development History — Feature commit 2026-12-23 01:01:17 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้า "คำแนะนำวันนี้" ในโหมดสว่าง: ข้อความเตือน "ขายใน Dime แล้ว บันทึกในแอป" บนการ์ดขายเป็นสีเข้ม อ่านชัดขึ้น',
    'แก้ข้อความสีอ่อนจุดอื่นในหน้าเดียวกันด้วย: กล่องระดับราคาและคำเตือนสวนแนวโน้มบนการ์ดช้อนเพิ่ม เกณฑ์ซื้อในเหตุผล และกล่องยืนยันวิเคราะห์ใหม่',
  ],
  notes: [
    'เปลี่ยนเฉพาะสีตัวอักษร ข้อความและโหมดมืดคงเดิม (ข้อความเตือนบนการ์ดขายในโหมดมืดสว่างขึ้นเล็กน้อย); ไม่เปลี่ยนกติกาคำแนะนำหรือ API; ไม่มี SQL',
    'เพิ่มเวลาขึ้นระบบของ v1.44.5 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

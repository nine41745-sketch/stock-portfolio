import { changelog as previousChangelog } from './changelog-v1433'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.43.4',
  date: 'Development History — Feature commit 2026-12-13 00:23:33 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าคำแนะนำวันนี้: การ์ดซื้อ/ขายมีบรรทัดเตือน "ซื้อ/ขายใน Dime แล้วบันทึกในแอปทันที ไม่งั้นระบบอาจแนะนำซ้ำ" พร้อมลิงก์ไปหน้าธุรกรรม',
    'ข้อความด่านกันซื้อ/ขายซ้ำบอกตรงตามระบบว่า 24 ชม. นับจากเวลาที่บันทึกในแอป (ไม่ใช่เวลาที่ซื้อขายจริง) เช่น "ถือต่อ · เพิ่งบันทึกซื้อในแอปไม่ถึง 24 ชม. ยังไม่ซื้อซ้ำ"',
  ],
  notes: [
    'แสดงผลอย่างเดียว: กลุ่ม/คำแนะนำ ตัวเลขซื้อขาย และกติกาการตัดสินไม่เปลี่ยน; ไม่มี SQL',
    'เพิ่มเวลาขึ้นระบบของ v1.43.3 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

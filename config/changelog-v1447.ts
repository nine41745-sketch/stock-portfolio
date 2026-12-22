import { changelog as previousChangelog } from './changelog-v1446'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.44.7',
  date: 'Development History — Feature commit 2026-12-23 01:49:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'โหมดสว่างทุกหน้า: คำเตือน ป้าย ข้อความบันทึกสำเร็จ และข้อความผิดพลาดที่เคยเป็นสีอ่อนจนแทบมองไม่เห็น เปลี่ยนเป็นสีเข้มอ่านชัด',
    'โหมดสว่าง: กล่องพื้นเข้ม (เช่นกล่องจำลองการซื้อและแถวเป้าหมายสัดส่วน) เป็นพื้นอ่อน และสีตอนชี้เมาส์ไม่จางหาย',
  ],
  notes: [
    'เปลี่ยนเฉพาะสีในโหมดสว่าง โหมดมืดและหน้า PIN คงเดิม; ไม่เปลี่ยนข้อความ กติกาคำแนะนำ หรือ API; ไม่มี SQL',
    'เพิ่มเทสต์ตรวจสีโหมดสว่างทุกหน้า และเวลาขึ้นระบบของ v1.44.6 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

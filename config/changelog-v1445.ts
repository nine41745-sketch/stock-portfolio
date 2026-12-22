import { changelog as previousChangelog } from './changelog-v1444'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.44.5',
  date: 'Development History — Feature commit 2026-12-22 19:43:10 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้า "คำแนะนำวันนี้": คำแนะนำขึ้นก่อน แผง "อารมณ์ตลาดจากข่าว" ย้ายไปท้ายหน้า',
    'หุ้นที่ "ถือต่อ" แสดงเป็นแถวเดียวต่อตัว กดที่แถวเพื่อดูเหตุผล; เหตุผลที่ถือ ป้ายพอร์ตเปลี่ยน และเวลาวิเคราะห์ยังเห็นได้โดยไม่ต้องกด',
  ],
  notes: [
    'การ์ดขาย ช้อนเพิ่ม และยังไม่มีผลวิเคราะห์เหมือนเดิม; ไม่เปลี่ยนกติกาคำแนะนำ ด่านซื้อ/ขาย หรือ API; ไม่มี SQL',
    'เพิ่มเวลาขึ้นระบบของ v1.44.4 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

import { changelog as previousChangelog } from './changelog-v1447'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.44.8',
  date: 'Development History — Feature commit 2026-12-23 02:06:01 +07:00 (ไม่ใช่ Production)',
  changes: [
    'โหมดสว่าง: ปุ่ม "คำนวณสถานการณ์" ในหน้าความเสี่ยงเป็นตัวหนังสือสีขาวอ่านชัดบนพื้นน้ำเงิน',
    'โหมดสว่าง: ป้ายข่าว เปอร์เซ็นต์ และตัวเลขสีเขียว/เหลืองเข้มขึ้นเล็กน้อยทุกหน้า',
  ],
  notes: [
    'เปลี่ยนเฉพาะสีในโหมดสว่าง โหมดมืดคงเดิม; ไม่เปลี่ยนข้อความ กติกาคำแนะนำ หรือ API; ไม่มี SQL',
    'เพิ่มเทสต์กันสีเฉพาะหน้าทับสีขาวของปุ่ม และเวลาขึ้นระบบของ v1.44.7 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

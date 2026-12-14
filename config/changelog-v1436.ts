import { changelog as previousChangelog } from './changelog-v1435'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.43.6',
  date: 'Development History — Feature commit 2026-12-15 02:22:38 +07:00 (ไม่ใช่ Production)',
  changes: [
    'อัปเดต dev dependency: playwright 1.65.2 → 1.66.0 (ใช้เฉพาะเครื่องมือทดสอบเบราว์เซอร์ ไม่อยู่ในแอปที่ผู้ใช้เปิด)',
    'อัปเดต dev dependency: @types/node 22.20.7 → 22.20.8 (ชนิดข้อมูลสำหรับ TypeScript เท่านั้น)',
  ],
  notes: [
    'ไม่เปลี่ยนโค้ดแอป หน้าจอ กติกาคำแนะนำ หรือ API; ไม่มี SQL; Next.js ยังคง 16.5.0 (การอัปเป็น 16.5.1 แยกเป็นอีกรุ่น)',
    'เพิ่มเวลาขึ้นระบบของ v1.43.5 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

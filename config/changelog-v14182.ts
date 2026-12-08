import { changelog as previousChangelog } from './changelog-v14181'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.82',
  date: 'Development History — Feature commit 2026-12-09 14:00:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าพอร์ต: แสดงกล่องเตือนในการ์ดผลวิเคราะห์เมื่อ bar รายวันที่ใช้คำนวณตัวชี้วัดช้ากว่าวันซื้อขายที่ปิดแล้ว (ย้ายมาจาก PR #256)',
    'แสดงผลอย่างเดียว ไม่เปลี่ยนค่าตัวชี้วัด ไม่ดึงข้อมูลซ้ำ ไม่แตะ prompt/cron/SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

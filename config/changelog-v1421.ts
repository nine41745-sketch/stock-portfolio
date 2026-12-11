import { changelog as previousChangelog } from './changelog-v1420'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.42.1',
  date: 'Development History — Feature commit 2026-12-11 (ไม่ใช่ Production)',
  changes: [
    'หน้าผลงาน: การ์ด Win Rate มีวงแหวนแสดงสัดส่วนดีลกำไร (สีเขียวเมื่อ 50% ขึ้นไป สีเหลืองเมื่อต่ำกว่า) ไม่แสดงวงแหวนเมื่อยังไม่มีดีลปิด',
  ],
  notes: [
    'ใช้วงแหวนตัวเดียวกับหน้าความเสี่ยง (ปรับจาก Magic UI, MIT); ผู้ที่ตั้งค่าลดการเคลื่อนไหว (prefers-reduced-motion) ไม่เห็นแอนิเมชัน',
    'แสดงผลอย่างเดียว ไม่มี SQL ไม่แตะ API/prompt/cron ไม่เพิ่ม dependency',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

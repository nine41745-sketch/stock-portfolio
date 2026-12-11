import { changelog as previousChangelog } from './changelog-v14183'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.42.0',
  date: 'Development History — Feature commit 2026-12-11 (ไม่ใช่ Production)',
  changes: [
    'หน้าพอร์ต: ตัวเลขในการ์ดเงินสด DIME, เงินลงทุนสะสม, ผลตอบแทนจากเงินลงทุน (และเงินในธนาคารที่เลิกใช้) เลื่อนนับไปยังค่าใหม่เมื่อยอดเปลี่ยน; ครั้งแรกแสดงค่าจริงทันที ไม่นับจาก 0',
    'หน้าความเสี่ยง: วงแหวนแสดงสัดส่วนเงินสดและสัดส่วนหุ้นใหญ่สุด (ใช้เกณฑ์สี 20%/30% เดียวกับตาราง)',
    'ผู้ที่ตั้งค่าลดการเคลื่อนไหว (prefers-reduced-motion) เห็นค่าใหม่ทันที',
  ],
  notes: [
    'ปรับจาก Magic UI (MIT) แบบคัดลอกโค้ดเฉพาะ 2 ตัว ไม่รัน shadcn init ไม่แตะ globals.css/tailwind config; เพิ่ม dependency motion 15.0.2',
    'แสดงผลอย่างเดียว ไม่มี SQL ไม่แตะ API/prompt/cron',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

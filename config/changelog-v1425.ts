import { changelog as previousChangelog } from './changelog-v1424'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.42.5',
  date: 'Development History — Feature commit 2026-12-11 (ไม่ใช่ Production)',
  changes: [
    'ตัวเลขสรุปเลื่อนนุ่มเมื่อค่าเปลี่ยน (ตัวเลขเดิมจาก Magic UI, MIT) ใน 4 หน้า: แจ้งเตือน (จำนวนทั้งหมด/ด่วน/เฝ้าระวัง/ข้อมูล), แผนเทรด (แผนที่ใช้งาน/เข้าแล้ว/งบ/ขาดทุนสูงสุด), ธุรกรรม (ยอดรวม 6 ช่อง) และวิเคราะห์ตลาด (ราคาดัชนีอ้างอิง)',
    'เปิดหน้าครั้งแรกแสดงค่าจริงทันที ไม่นับจาก 0; จำนวนแสดงเป็นเลขเต็มเสมอ; ยอดเงินยังสลับ USD/THB ตามหัวหน้าเหมือนเดิม',
    'ผู้ที่ตั้งค่าลดการเคลื่อนไหว (prefers-reduced-motion) เห็นค่าใหม่ทันทีไม่มีแอนิเมชัน',
  ],
  notes: [
    'แสดงผลอย่างเดียว ไม่มี SQL ไม่แตะ API/prompt/cron ไม่เพิ่ม dependency',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

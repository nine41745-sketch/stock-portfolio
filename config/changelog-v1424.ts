import { changelog as previousChangelog } from './changelog-v1423'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.42.4',
  date: 'Development History — Feature commit 2026-12-11 (ไม่ใช่ Production)',
  changes: [
    'หน้าพอร์ต การ์ด Track Record: วงแหวนความแม่นยำของสัญญาณข้างตัวเลข % (ซ่อนเมื่อไม่มีข้อมูล) และวงแหวนเล็กของแต่ละหุ้น สีเดียวกับตัวเลขเดิม (เขียว ≥60, เหลือง ≥40, แดง)',
    'หน้าความเสี่ยง แผนสัดส่วนพอร์ต: วงแหวนข้าง "รวมเป้าหมาย" เต็มเมื่อครบ 100% เขียวเมื่อถูกต้อง เหลืองเมื่อยังไม่ครบหรือเกิน',
  ],
  notes: [
    'ใช้วงแหวนตัวเดิม (ปรับจาก Magic UI, MIT); ผู้ที่ตั้งค่าลดการเคลื่อนไหว (prefers-reduced-motion) ไม่เห็นแอนิเมชัน',
    'แสดงผลอย่างเดียว ไม่มี SQL ไม่แตะ API/prompt/cron ไม่เพิ่ม dependency และไม่เปลี่ยนการคำนวณ Track Record หรือสัดส่วน',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

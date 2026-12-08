import { changelog as previousChangelog } from './changelog-v14178'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.79',
  date: 'Development History — Feature commit 2026-12-09 04:00:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'ปุ่ม THB ใช้ได้เพิ่มอีก 5 หน้า: คำแนะนำวันนี้, ศูนย์ลงทุน, ธุรกรรม, แผน และความเสี่ยง — แปลงเฉพาะยอดเงิน (มูลค่า, เงินสด, งบ, ขาดทุนสูงสุด, ยอดซื้อ/ขาย, ยอดที่ต้องเติม) ด้วยเรทวันนี้ตอนแสดงผล',
    'ราคาต่อหุ้น / Entry / Stop / Target และฟอร์มกรอกยังเป็น USD ให้ตรงกับราคาที่ส่งคำสั่งใน Dime; หัวหน้ามีป้ายบอกว่ายอดเป็นบาทโดยประมาณ ไม่ใช่เรท ณ วันที่ซื้อขายจริง',
    'ไม่เปลี่ยนสูตรคำนวณ ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

import { changelog as previousChangelog } from './changelog-v14179'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.80',
  date: 'Development History — Feature commit 2026-12-09 04:00:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าความเสี่ยง: ส่วน Allocation, Smart DCA และ Smart Dip แสดงยอดเงินเป็นบาทได้แล้วตามปุ่ม THB (มูลค่า, งบ, DIME คงเหลือ, ค่าธรรมเนียม, ยอดซื้อ) ด้วยเรทวันนี้ตอนแสดงผล ราคาอ้างอิง/ราคาจำลองต่อหุ้นยังเป็น USD',
    'ลบไฟล์แผง SEC risk ที่ไม่มีหน้าไหนใช้แล้ว (ตัดออกจากหน้าใน v1.41.78) เทสต์ตรวจว่าไม่มีหน้าไหนเรียกข้อมูล SEC risk เอง',
    'ไม่เปลี่ยนสูตรคำนวณ ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

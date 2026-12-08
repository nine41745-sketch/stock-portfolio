import { changelog as previousChangelog } from './changelog-v14171'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.72',
  date: 'Development History — Feature commit 2026-12-08 11:05:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้า "ผลงาน": เอากล่องเหลือง "FX Attribution – ยังไม่พร้อมคำนวณ" ออก (API ยังรายงานสถานะนี้ตามเดิม ไม่มีตัวเลข FX ปลอม)',
    'หน้า "ผลงาน": เอาการ์ด "ปันผล", "ค่าธรรมเนียมที่บันทึก" และ "P/L YTD" ที่ไม่มีข้อมูลออก แล้วจัด Grid การ์ดที่เหลือให้สมดุล',
    'ไม่เปลี่ยนสูตรคำนวณ ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

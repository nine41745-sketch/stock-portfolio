import { changelog as previousChangelog } from './changelog-v14172'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.73',
  date: 'Development History — Feature commit 2026-12-08 12:10:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'Header กลางทุกหน้า: แถวบนมีเลือกพอร์ต + อายุพอร์ตทางซ้าย ส่วนทางขวามีสวิตช์ USD | THB พร้อมเรท (เช่น 33.85) นำหน้า เพิ่มพอร์ต / โหมดมืด / ล็อก / บัญชี',
    'แถบ Sub-header ใต้เมนูทุกหน้า: ซ้ายเป็นสถานะตลาด (เปิด/ปิด + นับถอยหลัง) กับป้ายเวอร์ชัน (กดดูประวัติอัปเดต) ขวาเป็นปุ่มเฉพาะหน้า เช่น มุมมองคอม/มือถือ รีเฟรชราคา เพิ่มหุ้น ในหน้าพอร์ต',
    'ลบแถบเลือกสกุลเงินด้านล่างหน้าพอร์ตออก (ย้ายขึ้น Header) การเลือก USD/THB จำไว้ในเครื่องและใช้ทุกหน้า หน้าที่ยังแสดงเป็น USD อย่างเดียวจะมีข้อความแจ้งเมื่อเลือก THB',
    'ไม่เปลี่ยนสูตรคำนวณ (คำนวณเป็น USD แล้วแปลงตอนแสดงผลเหมือนเดิม) ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

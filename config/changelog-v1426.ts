import { changelog as previousChangelog } from './changelog-v1425'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.42.6',
  date: 'Development History — Feature commit 2026-12-12 00:51:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'ประวัติการอัปเดตระบบ: แต่ละเวอร์ชันบอกเวลา "ขึ้นระบบ" (เวลาไทย) ที่ใช้งานจริง สำหรับเวอร์ชันที่บันทึกเวลาไว้แล้ว (v1.41.66 ถึง v1.42.5)',
    'เวอร์ชันที่ยังไม่มีเวลาขึ้นระบบแสดงเป็นเวลาพัฒนาเสร็จแทน เขียนเป็นภาษาไทยสั้น ๆ แทนป้ายภาษาอังกฤษ',
    'อ่านง่ายขึ้น: ตัวอักษรใหญ่ขึ้น แยกการ์ดต่อเวอร์ชัน แสดง 10 เวอร์ชันล่าสุดก่อน กดดูเวอร์ชันเก่ากว่าได้; ข้อเทคนิคเป็นตัวเล็กท้ายการ์ด; คำยาวตัดบรรทัดไม่ล้นหน้าต่าง',
    'รุ่นเก่าที่ค้างป้ายรอเผยแพร่ (v1.41.0, v1.41.1) แสดงเป็น "ไม่มีบันทึกเวลา" แทน "รอขึ้นระบบ"',
  ],
  notes: [
    'เวลาขึ้นระบบคัดจากบันทึก Promote เท่านั้น ไม่ประมาณเวลาที่ไม่มีบันทึก; เวลาของเวอร์ชันนี้จะเพิ่มในเวอร์ชันถัดไป',
    'แสดงผลอย่างเดียว ไม่มี SQL ไม่แตะ API/prompt/cron ไม่เพิ่ม dependency',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

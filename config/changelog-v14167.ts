import { changelog as previousChangelog } from './changelog-v14166'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.67',
  date: 'Development History — Feature commit 2026-12-07 22:10:12 +07:00 (ไม่ใช่ Production)',
  changes: [
    'แก้สิทธิ์ตารางสถานะรอบ cron (analysis_cron_runs): ฝั่งระบบหลังบ้าน (service_role) เหลือสิทธิ์อ่านและเพิ่มแถวเท่านั้น ไม่มีสิทธิ์แก้หรือลบแถวสถานะ เดิมติดตั้งแล้วยังมีสิทธิ์แก้/ลบเกินที่ออกแบบไว้',
    'เพิ่มไฟล์แก้สิทธิ์บนฐานข้อมูลจริง ไฟล์ตรวจผลแบบอ่านอย่างเดียว และไฟล์ย้อนกลับ; ปรับไฟล์ติดตั้งเดิมให้ถอนสิทธิ์ service_role ก่อนให้สิทธิ์ที่ต้องการ',
    'ไม่เปลี่ยนหน้าจอหรือการทำงานของแอป; ยังต้องรันไฟล์แก้สิทธิ์บนฐานข้อมูลจริง (อนุมัติแยก)',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

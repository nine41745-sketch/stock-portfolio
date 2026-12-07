import { changelog as previousChangelog } from './changelog-v14165'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.66',
  date: 'Development History — Feature commit 2026-12-07 05:23:08 +07:00 (ไม่ใช่ Production)',
  changes: [
    'แก้ไฟล์ติดตั้งฐานข้อมูลของประวัติเติมทุน (v1.41.62): ตอนย้ายทุนตั้งต้นเป็นรายการแรก ใช้เวลาจาก "อัปเดตทุนล่าสุด" หรือ "อัปเดตการตั้งค่าล่าสุด" แทนคอลัมน์ที่ฐานข้อมูลจริงไม่มี การติดตั้งรอบแรกจึงล้มโดยไม่เปลี่ยนข้อมูลใด ๆ',
    'ชุดทดสอบฐานข้อมูลในเครื่องใช้โครงสร้างตารางตั้งค่าแบบเดียวกับฐานข้อมูลจริง เพื่อจับปัญหาแบบนี้ก่อนติดตั้ง',
    'ไม่เปลี่ยนหน้าจอหรือการทำงานของแอป; ยังต้องรันไฟล์ติดตั้งประวัติเติมทุนบนฐานข้อมูลจริง (อนุมัติแยก)',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

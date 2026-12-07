import { changelog as previousChangelog } from './changelog-v14170'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.71',
  date: 'Development History — Feature commit 2026-12-08 00:05:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'แก้ "ประวัติการอัปเดตระบบ": รุ่น v1.41.63 และ v1.41.64–v1.41.70 เดิมขึ้นแค่ "Feature commit (ไม่ใช่ Production)" โดยไม่มีเวลา ตอนนี้ใส่เวลาจริงของ commit (เวลาไทย) ให้ทุกรุ่นแล้ว เป็นเวลาพัฒนา ไม่ใช่เวลา Production',
    'เพิ่มการตรวจในชุดทดสอบ: ทุกรุ่นตั้งแต่ v1.41.61 ต้องมีเวลา commit จริง ไม่เช่นนั้น build ล้ม',
    'ไม่เปลี่ยนการทำงานของแอป ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

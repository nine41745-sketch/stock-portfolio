import { changelog as previousChangelog } from './changelog-v1449'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.44.10',
  date: 'Development History — Feature commit 2026-12-23 13:56:40 +07:00 (ไม่ใช่ Production)',
  changes: [
    'ปุ่มในศูนย์รวมการลงทุนและปุ่มสลับโหมด อ่านออกเสียงตรงกับข้อความที่เห็นบนปุ่ม',
    'หน้าพื้นฐานและมูลค่า: โปรแกรมอ่านหน้าจออ่านรายการตัวเลขได้ถูกต้อง',
  ],
  notes: [
    'ไม่มี SQL และไม่เปลี่ยนการคำนวณ',
    'ปรับชุดทดสอบเบราว์เซอร์ให้ตรงกับหน้าจอปัจจุบัน และเพิ่มเทสต์การบันทึกกับสิทธิ์ฐานข้อมูลของ v1.44.9',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

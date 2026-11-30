import { changelog as previousChangelog } from './changelog-v14157'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.58',
  date: 'Development History — Feature commit 2026-11-30 19:00:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'แก้การกด Esc ในช่องชื่อพอร์ตใหม่ (ปุ่ม ＋ เพิ่มพอร์ต): เดิมฟอร์มปิดแต่โฟกัสไม่กลับมาที่ปุ่มเพิ่มพอร์ต เพราะสั่งโฟกัสตอนปุ่มยังถูกปิดการใช้งานอยู่ ตอนนี้โฟกัสกลับหลังฟอร์มปิดแล้ว ไม่เปลี่ยนการสร้างพอร์ต ข้อมูล หรือฐานข้อมูล',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

import { changelog as previousChangelog } from './changelog-v1460'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.46.1',
  date: 'Development History — Feature commit 2026-12-26 04:28:58 +07:00 (ไม่ใช่ Production)',
  changes: [
    'ล็อกพอร์ตเมื่อไม่ได้ใช้งาน 15 นาที (เดิม 30 นาที) และเซิร์ฟเวอร์บังคับเวลานี้เองด้วย',
    'ปิดแท็บของแอปครบทุกแท็บแล้วเปิดใหม่ ต้องใส่ PIN ใหม่ทันที รีเฟรชหน้าไม่ต้องใส่',
    'นับการใช้งานรวมทุกแท็บ แท็บที่เปิดทิ้งไว้จึงไม่ล็อกแท็บที่กำลังใช้อยู่',
  ],
  notes: [
    'ไม่มี SQL และไม่เปลี่ยนกฎซื้อขาย การตรวจ PIN การนับครั้งที่ใส่ผิด และเพดาน 4 ชั่วโมงคงเดิม',
    'หลังขึ้นรุ่นนี้ต้องใส่ PIN หนึ่งครั้ง',
    'ออกไปเว็บอื่นในแท็บเดียวกันแล้วกด Back หรือมือถือปิดแท็บเองเพื่อคืนหน่วยความจำ อาจถูกถาม PIN อีกครั้ง',
    'ข้อความที่พิมพ์ค้างและยังไม่บันทึกจะหายเมื่อแอปล็อก',
    'การตรวจว่าปิดแท็บทำที่หน้าจอ ส่วนเวลาไม่ใช้งาน 15 นาทีเซิร์ฟเวอร์บังคับเอง',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

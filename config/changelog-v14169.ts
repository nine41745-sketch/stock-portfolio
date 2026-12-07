import { changelog as previousChangelog } from './changelog-v14168'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.69',
  date: 'Development History — Feature commit 2026-12-07 22:37:48 +07:00 (ไม่ใช่ Production)',
  changes: [
    'อัปเดตไลบรารีเชื่อมฐานข้อมูล @supabase/supabase-js 2.119.2 → 2.120.0 (พร้อมแพ็กเกจย่อยของ Supabase ที่มาด้วยกัน): เพิ่มตัวเลือก global.clientInfo ที่แอปนี้ไม่ได้ใช้ และแก้ข้อความ Resources ในการล็อกอินแบบ SIWS ที่แอปนี้ไม่ได้ใช้',
    'ไม่เปลี่ยนโค้ดแอป ไม่มี SQL; ปรับเลขเวอร์ชันที่ตรึงไว้ในชุดทดสอบให้ตรงกับ lockfile ใหม่',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

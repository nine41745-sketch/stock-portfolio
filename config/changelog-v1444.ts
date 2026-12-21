import { changelog as previousChangelog } from './changelog-v1443'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.44.4',
  date: 'Development History — Feature commit 2026-12-22 01:40:26 +07:00 (ไม่ใช่ Production)',
  changes: [
    'อัปเดตแพ็กเกจ patch 4 ตัว: @supabase/supabase-js 2.120.0 → 2.120.1 (รวมแพ็กเกจย่อย auth/functions/postgrest/realtime/storage), motion 15.0.2 → 15.0.3 (รวม framer-motion และ motion-dom), @types/react 19.3.3 → 19.3.4, postcss 8.5.34 → 8.5.35',
    'เทสต์ที่ล็อกเวอร์ชันของ 3 ตัวแรกย้ายไปล็อกที่เวอร์ชันใหม่ (ยังล็อกตายตัวเหมือนเดิม ไม่ได้ลดการตรวจ)',
  ],
  notes: [
    'ไม่เปลี่ยนโค้ดแอป หน้าจอ กติกาคำแนะนำ หรือ API; ไม่มี SQL; แก้ไฟล์แพ็กเกจเฉพาะเวอร์ชัน motion (ตัวอื่นเปลี่ยนใน lockfile เท่านั้น); Next.js, React และ Node 22.x ไม่เปลี่ยน',
    'แทน Dependabot PR #331, #333, #334 และ #335',
    'เพิ่มเวลาขึ้นระบบของ v1.44.3 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

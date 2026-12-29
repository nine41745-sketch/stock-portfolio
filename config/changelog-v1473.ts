import { changelog as previousChangelog } from './changelog-v1472'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.47.3',
  date: 'Development History — Feature commit 2026-12-30 01:20:02 +07:00 (ไม่ใช่ Production)',
  changes: [
    'อัปเดตแพ็กเกจ 3 ตัว: @supabase/supabase-js 2.120.1 → 2.121.0 (เชื่อมต่อฐานข้อมูลและเข้าสู่ระบบ), yahoo-finance2 4.0.6 → 4.1.0 (ดึงราคาและข้อมูลหุ้น) และ playwright 1.66.0 → 1.66.1 (ใช้เฉพาะเครื่องมือทดสอบ)',
    'เทสต์ที่ล็อกเวอร์ชันของ supabase-js และ MCP SDK ย้ายไปล็อกที่ 2.121.0 และ 1.32.3 (ยังล็อกตายตัวเหมือนเดิม)',
  ],
  notes: [
    'ไม่มี SQL ไม่เปลี่ยนโค้ดแอป หน้าจอ กติกาคำแนะนำ หรือ API; Next.js, React และ Node 22.x ไม่เปลี่ยน',
    'MCP SDK เป็นแพ็กเกจที่ติดมากับ yahoo-finance2 แอปไม่ได้เรียกใช้เอง',
    'แทน Dependabot PR #377, #378 และ #379',
    'เพิ่มเวลาขึ้นระบบของ v1.47.1 และ v1.47.2 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

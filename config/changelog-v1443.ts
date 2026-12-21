import { changelog as previousChangelog } from './changelog-v1442'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.44.3',
  date: 'Development History — Feature commit 2026-12-22 00:37:43 +07:00 (ไม่ใช่ Production)',
  changes: [
    'อัปเดต Next.js 16.5.1 → 16.5.3 พร้อม eslint-config-next และแพ็กเกจย่อยของ Next (รุ่น patch ที่มีแพตช์ความปลอดภัยตามประกาศของ Next.js 2026-12-15 เช่น การข้ามสิทธิ์ใน proxy ผ่าน query parameter ซ้ำ, XSS ผ่าน link prefetch, Server Action redirect และ DoS ของ Image Optimization)',
    'เทสต์ที่ล็อกเวอร์ชัน Next.js ย้ายไปล็อกที่ 16.5.3 (ยังล็อกเวอร์ชันตายตัวเหมือนเดิม ไม่ได้ลดการตรวจ)',
  ],
  notes: [
    'ไม่เปลี่ยนโค้ดแอป หน้าจอ กติกาคำแนะนำ หรือ API; ไม่มี SQL; React 19.3.1 และ Node 22.x ไม่เปลี่ยน',
    'แทน Dependabot PR #332; แพ็กเกจอื่น (supabase-js, @types/react, motion, postcss) แยกไปรุ่นถัดไป',
    'เพิ่มเวลาขึ้นระบบของ v1.44.2 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

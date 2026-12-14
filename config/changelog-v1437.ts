import { changelog as previousChangelog } from './changelog-v1436'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.43.7',
  date: 'Development History — Feature commit 2026-12-15 02:37:13 +07:00 (ไม่ใช่ Production)',
  changes: [
    'อัปเดต Next.js 16.5.0 → 16.5.1 พร้อม eslint-config-next และแพ็กเกจย่อยของ Next (รุ่น patch ที่ backport บั๊กฟิกซ์เท่านั้น ตามประกาศของ Next.js: แก้ docs, Go route diagnostics/proxy packaging, node-file-trace บน Ubuntu 26.04, การตรวจ Go module)',
    'เทสต์ที่ล็อกเวอร์ชัน Next.js ย้ายไปล็อกที่ 16.5.1 (ยังล็อกเวอร์ชันตายตัวเหมือนเดิม ไม่ได้ลดการตรวจ)',
  ],
  notes: [
    'ไม่เปลี่ยนโค้ดแอป หน้าจอ กติกาคำแนะนำ หรือ API; ไม่มี SQL; React 19.3.1 และ Node 22.x ไม่เปลี่ยน',
    'เพิ่มเวลาขึ้นระบบของ v1.43.6 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

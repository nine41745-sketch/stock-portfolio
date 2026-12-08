import { changelog as previousChangelog } from './changelog-v14174'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.75',
  date: 'Development History — Feature commit 2026-12-08 14:00:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'อัปเดต Next.js 16.4.6 → 16.5.0 และ eslint-config-next ให้ตรงกัน (Dependabot #249) ตรึงเวอร์ชันแบบเดียวกับเดิม',
    'Next.js 16.5.0 เพิ่มแพ็กเกจ @next/safe-image-optimization (ไม่มี install script) และ sharp ขยับเป็น 0.35.6 ตามที่ Next ระบุ',
    'ไม่เปลี่ยนโค้ดแอป ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

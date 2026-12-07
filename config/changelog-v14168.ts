import { changelog as previousChangelog } from './changelog-v14167'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.68',
  date: 'Development History — Feature commit 2026-12-07 22:32:54 +07:00 (ไม่ใช่ Production)',
  changes: [
    'อัปเดตเครื่องมือฝั่งพัฒนาเท่านั้น: autoprefixer 10.7.0 → 10.7.1, postcss 8.5.33 → 8.5.34 (พร้อม source-map-js 1.3.0 ที่ postcss ใช้) และ playwright 1.65.1 → 1.65.2',
    'ไม่เปลี่ยนโค้ดแอป ไม่มี SQL; ปรับเลขเวอร์ชันที่ตรึงไว้ในชุดทดสอบให้ตรงกับ lockfile ใหม่',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

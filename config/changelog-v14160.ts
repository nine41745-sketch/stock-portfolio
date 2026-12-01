import { changelog as previousChangelog } from './changelog-v14159'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.60',
  date: 'Development History — Feature commit 2026-12-01 16:25:39 +07:00 (ไม่ใช่ Production)',
  changes: [
    'อัปเดตความปลอดภัย: บังคับใช้ cross-spawn 7.1.2 (เดิม 7.0.6 ซึ่งมากับ yahoo-finance2 ผ่าน @modelcontextprotocol/sdk) ตามประกาศ GHSA-ghv9-86vm-4v8m (ช่องโหว่สั่งคำสั่งแทรกบน Windows เมื่อเรียกไฟล์ batch) ไม่เปลี่ยนการทำงานของแอป ข้อมูล หรือฐานข้อมูล',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

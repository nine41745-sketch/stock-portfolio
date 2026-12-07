import { changelog as previousChangelog } from './changelog-v14163'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.64',
  date: 'Development History — Feature commit 2026-12-07 04:03:02 +07:00 (ไม่ใช่ Production)',
  changes: [
    'ลบข้อยกเว้นชั่วคราวของ picomatch (GHSA-fc5q-39xc-vjpf) ออกจากตัวตรวจ security audit เพราะ GitHub ถอน advisory นี้แล้วเมื่อ 18 พ.ย. 2026 ตัวตรวจกลับไปไม่ยอมรับข้อยกเว้นใดเลย ถ้า npm audit พบช่องโหว่ใด CI จะไม่ผ่าน',
    'ไม่เปลี่ยนโค้ดแอป ไม่มี SQL และไม่เปลี่ยน dependency',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

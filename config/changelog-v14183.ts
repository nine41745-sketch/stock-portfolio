import { changelog as previousChangelog } from './changelog-v14182'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.83',
  date: 'Development History — Feature commit 2026-12-11 12:00:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าคำแนะนำวันนี้: ความกว้างเนื้อหาเท่ากับแถบเมนูด้านบนเหมือนหน้าอื่น (เดิมแคบกว่า) และจอกว้างแสดงการ์ดหุ้นแถวละ 3 ใบ',
    'แสดงผลอย่างเดียว ไม่มี SQL ไม่แตะ API/prompt/cron',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

import { changelog as previousChangelog } from './changelog-v14180'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.81',
  date: 'Development History — Feature commit 2026-12-09 13:00:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าพอร์ต: ป้ายผลวิเคราะห์ล่าสุดของหุ้นที่ AI เสนอช้อนเพิ่มแต่เงินไม่พอไม้ขั้นต่ำ ขึ้นเป็น "💵 รอเงินเพื่อช้อน" ให้ตรงกับหน้าคำแนะนำวันนี้ (เดิมขึ้นเป็นถือต่อ) ใช้กติกาเดียวกันทั้งสองหน้า',
    'แสดงผลอย่างเดียว คำสั่งสุทธิของระบบยังเป็นถือต่อ ไม่แตะกติกาซื้อขาย prompt หรือ cron ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

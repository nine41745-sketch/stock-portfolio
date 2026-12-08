import { changelog as previousChangelog } from './changelog-v14176'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.77',
  date: 'Development History — Feature commit 2026-12-09 02:40:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้า "คำแนะนำวันนี้" แยกกลุ่มใหม่ "รอเงินเพื่อช้อน": หุ้นที่ AI เสนอช้อนเพิ่มแต่ระบบปรับเป็นถือต่อเพราะเงินที่พร้อมใช้ไม่พอไม้ขั้นต่ำ จะไม่ปนกับกลุ่มถือต่อแล้ว',
    'การ์ดกลุ่มนี้บอกไม้ขั้นต่ำ 5% ของที่ถือ (USD ตามราคาตอนวิเคราะห์) เงินที่พร้อมใช้ตอนวิเคราะห์ และส่วนที่ต้องเติมโดยประมาณ',
    'แสดงผลอย่างเดียว คำสั่งสุทธิยังเป็นถือต่อ ไม่เปลี่ยนกติกาซื้อขาย prompt หรือ cron ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

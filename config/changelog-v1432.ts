import { changelog as previousChangelog } from './changelog-v1431'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.43.2',
  date: 'Development History — Feature commit 2026-12-12 16:40:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าคำแนะนำวันนี้: การ์ดหุ้นสั้นลง เหลือบรรทัดเดียวว่าต้องทำอะไร เช่น "ซื้อ 1.2 หุ้น ≈ $50", "ขาย 3 หุ้น", "เติมเงินอีก ~$45 ถึงจะช้อนได้", "ถือต่อ ยังไม่ต้องทำอะไร"',
    'เหตุผลจาก AI, บรรทัด AI เสนอ → ระบบสั่ง, ไม้ขั้นต่ำ และเกณฑ์ซื้อ ย้ายไปไว้ในปุ่ม "ดูเหตุผล" (กดเปิดได้)',
  ],
  notes: [
    'แสดงผลอย่างเดียว: กลุ่ม/คำแนะนำ ตัวเลขซื้อขาย และกติกาการตัดสินไม่เปลี่ยน; ไม่มี SQL',
    'เพิ่มเวลาขึ้นระบบของ v1.43.1 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

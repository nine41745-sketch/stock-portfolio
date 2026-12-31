import { changelog as previousChangelog } from './changelog-v1474'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.47.5',
  date: 'Development History — Feature commit 2026-12-31 14:07:12 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าพอร์ตใช้ป้าย "ช้อนเพิ่ม" เหมือนหน้าคำแนะนำวันนี้ เดิมหุ้นตัวเดียวกันอาจขึ้น "รอเงินเพื่อช้อน" หรือ "ซื้อเพิ่ม"',
    'ถ้าเงินที่พร้อมใช้ยังไม่พอไม้ขั้นต่ำ แผงผลวิเคราะห์ในหน้าพอร์ตยังบอกเหตุผลนี้เหมือนเดิม',
  ],
  notes: [
    'ไม่มี SQL; แสดงผลอย่างเดียว ไม่เปลี่ยนคำแนะนำ กฎซื้อขาย หรือผลที่บันทึกไว้',
    'แก้ข้อความ v1.47.4 เรื่องความคลาดเคลื่อนของ EMA200 ให้ตรงกับผลวัดจากหุ้น 39 ตัว',
    'เพิ่มเวลาขึ้นระบบของ v1.47.4 ในประวัติการอัปเดต',
    'อัปเดต js-yaml เป็น 4.3.3 เพื่อปิดช่องโหว่ ซึ่งใช้เฉพาะเครื่องมือพัฒนา',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

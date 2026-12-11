import { changelog as previousChangelog } from './changelog-v1421'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.42.2',
  date: 'Development History — Feature commit 2026-12-11 (ไม่ใช่ Production)',
  changes: [
    'หน้าคำแนะนำวันนี้: ปุ่มวิเคราะห์ใหม่มีวงแหวนความคืบหน้าระหว่างวิเคราะห์ (จำนวนตัวที่เสร็จแล้ว ÷ ทั้งหมด) ข้อความเดิมยังอยู่',
    'หน้าค้นหาโอกาสลงทุน (Discovery): การ์ดหุ้นมีวงแหวนคะแนนข้างตัวเลข /100; ไม่แสดงวงแหวนเมื่อคะแนนไม่พร้อม',
  ],
  notes: [
    'ใช้วงแหวนตัวเดิม (ปรับจาก Magic UI, MIT) เพิ่มตัวเลือกขนาด; ผู้ที่ตั้งค่าลดการเคลื่อนไหว (prefers-reduced-motion) ไม่เห็นแอนิเมชัน',
    'แสดงผลอย่างเดียว ไม่มี SQL ไม่แตะ API/prompt/cron ไม่เพิ่ม dependency และไม่เปลี่ยนลำดับการเรียกวิเคราะห์',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

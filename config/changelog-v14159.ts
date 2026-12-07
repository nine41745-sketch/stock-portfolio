import { changelog as previousChangelog } from './changelog-v14158'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.59',
  date: 'Development History — Feature commit 2026-11-30 23:27:59 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าคำแนะนำวันนี้แสดงเช็กลิสต์เงื่อนไขซื้อ: เมื่อผลเป็นถือต่อแต่หุ้นเข้าเงื่อนไขซื้อตามกฎใน prompt (UPTREND, RSI รายวันต่ำกว่า 45 หรือราคาใกล้แนวรับไม่เกิน +3% ตามการตีความของระบบ และไม่ติดงบใน 7 วันหรือเกณฑ์ขายบางส่วน) การ์ดจะบอกเงื่อนไขที่เข้า งบซื้อตอนวิเคราะห์ และเหตุผลที่ AI ไม่เลือกซื้อ ระบบคำนวณเช็กลิสต์เองโดยไม่ส่งให้ AI และไม่เปลี่ยน action',
    'AI ต้องใส่เหตุผลสั้นๆ ว่าทำไมไม่เลือกซื้อเมื่อตอบถือต่อ ทั้งรอบ cron และปุ่มวิเคราะห์ใหม่ (เพิ่มงบ token ของรอบ cron 60 ต่อหุ้น เพดานเดิม 2200) และเหตุผลนี้ผ่านตัวกรองคำอ้างที่ขัดกับตัวเลขเหมือนข้อความ AI ช่องอื่น ไม่เปลี่ยนกติกา BUY/SELL ข้อมูล หรือฐานข้อมูล ผลเก่าไม่มีเช็กลิสต์จนกว่าจะวิเคราะห์รอบใหม่',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

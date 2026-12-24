import { changelog as previousChangelog } from './changelog-v1451'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.45.2',
  date: 'Development History — Feature commit 2026-12-24 15:33:27 +07:00 (ไม่ใช่ Production)',
  changes: [
    'งดซื้อก่อนงบ: ถ้าหุ้นจะประกาศงบภายใน 7 วัน ระบบจะเปลี่ยนคำแนะนำซื้อเป็น “ถือต่อ · ใกล้ประกาศงบ” ทุกครั้ง เดิมเป็นเพียงคำสั่งที่บอก AI',
    'ถ้าโหลดวันประกาศงบไม่สำเร็จ จะใช้วันจากผลวิเคราะห์ล่าสุดที่ยังไม่ผ่านไป ถ้าไม่มีเลย การ์ดช้อนเพิ่มจะเตือนว่า “ยังไม่รู้วันประกาศงบ ตรวจก่อนซื้อ”',
    'รอบหลังตลาดปิดลองโหลดวันประกาศงบและราคาที่ขาดอีก 1 ครั้ง ลดโอกาสที่ข้อมูลหาย',
  ],
  notes: [
    'ไม่มี SQL มีผลกับผลวิเคราะห์รอบใหม่เท่านั้น ไม่เปลี่ยนกฎขายหรือเวลาของรอบอัตโนมัติ',
    'รอบอัตโนมัติหยุดเริ่มคำขอราคา ข่าว และวันประกาศงบใหม่หลังผ่านไป 30 วินาที เพื่อเหลือเวลาให้ AI และการบันทึกผล',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

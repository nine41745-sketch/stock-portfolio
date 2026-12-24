import { changelog as previousChangelog } from './changelog-v1452'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.45.3',
  date: 'Development History — Feature commit 2026-12-24 16:51:31 +07:00 (ไม่ใช่ Production)',
  changes: [
    'ถ้าราคาหุ้นบางตัวโหลดไม่ได้ ระบบจะตรวจเพดานสัดส่วน 30% ต่อหุ้นจากราคาที่มี หุ้นที่ยังไม่แน่ใจว่าต่ำกว่าเพดานจะขึ้น “ถือต่อ” พร้อมบอกเหตุผล เดิมข้ามการตรวจเพดานโดยไม่บอก',
    'ถ้าราคาของหุ้นตัวนั้นเองโหลดไม่ได้ จะไม่ขึ้นช้อนเพิ่ม',
    'การ์ดช้อนเพิ่มเดิมที่เข้าช่วง 7 วันก่อนประกาศงบ เปลี่ยนเป็น “งดซื้อก่อน · ใกล้ประกาศงบ” และซ่อนระดับราคา หน้าพอร์ตก็ขึ้น “งดซื้อก่อนงบ” ตรงกัน เดิมยังขึ้น “ซื้อเพิ่ม”',
  ],
  notes: [
    'ไม่มี SQL ไม่เปลี่ยนกฎขาย คำสั่งที่ส่งให้ AI หรือเวลาของรอบอัตโนมัติ',
    'หุ้นที่สัดส่วนใกล้เพดานอาจขึ้นถือต่อในรอบที่ราคาบางตัวหาย ทั้งที่สัดส่วนจริงยังไม่ถึงเพดาน',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

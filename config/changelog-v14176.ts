import { changelog as previousChangelog } from './changelog-v14175'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.76',
  date: 'Development History — Feature commit 2026-12-08 14:40:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'Header: ย้ายสถานะตลาดและป้ายเวอร์ชันไปชิดขวาในแถวเมนูแท็บ (จอแคบจะตกลงบรรทัดล่างเอง) แถบปุ่มเฉพาะหน้าแสดงเฉพาะหน้าที่มีปุ่ม เช่น หน้าพอร์ต',
    'หน้า "ผลงาน" แสดงเป็นบาท (THB) ได้แล้ว: แปลงจาก USD ด้วยเรทวันนี้ตอนแสดงผล มีข้อความกำกับว่าเป็นค่าประมาณ ไม่ใช่เรท ณ วันที่ซื้อขายจริง เปอร์เซ็นต์ไม่เปลี่ยน',
    'ไม่เปลี่ยนสูตรคำนวณ ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

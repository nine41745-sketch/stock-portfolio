import { changelog as previousChangelog } from './changelog-v14162'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.63',
  date: 'Development History — Feature commit 2026-12-06 09:50:29 +07:00 (ไม่ใช่ Production)',
  changes: [
    'จำนวนหุ้นรองรับทศนิยม 8 ตำแหน่งตามที่ Dime แสดง (เช่น 0.12345678 หุ้น) ทั้งฟอร์มซื้อ-ขาย สมุดธุรกรรม แก้ไข Holding แผนเทรด และการแก้รายการซื้อ/ขายล่าสุด ก่อนหน้านี้ระบบเก็บได้แค่ 6 ตำแหน่ง หลักที่ 7–8 จึงหายไป',
    'การคำนวณ FIFO และการเทียบยอดสมุดธุรกรรมกับ Holdings ใช้ความละเอียด 8 ตำแหน่ง ราคาและค่าธรรมเนียมยังเป็น 6 ตำแหน่งเหมือนเดิม',
    'ต้องรัน migration ฐานข้อมูล v1.41.63 หลัง Promote โค้ดรุ่นนี้ จนกว่าจะรัน ฐานข้อมูลยังเก็บหุ้นได้ 6 ตำแหน่ง (หลักที่ 7–8 ถูกปัด)',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

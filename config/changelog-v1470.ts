import { changelog as previousChangelog } from './changelog-v1462'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.47.0',
  date: 'Development History — Feature commit 2026-12-27 03:30:19 +07:00 (ไม่ใช่ Production)',
  changes: [
    'การ์ดคำแนะนำและผลวิเคราะห์ขึ้นป้ายเตือนเมื่อมาร์จินขั้นต้นติดลบ กระแสเงินสดอิสระติดลบ หรือราคาลงเกิน 20% ใน 20 วันทำการ',
    'กด “ดูเหตุผล” เพื่อดูตัวเลข ถ้าไม่มีข้อมูลจะบอกว่าไม่มีข้อมูล',
  ],
  notes: [
    'ป้ายเป็นข้อมูลประกอบ ไม่ได้ส่งให้ AI และไม่เปลี่ยนคำแนะนำหรือกฎซื้อขาย',
    'ไม่มี SQL และไม่ขอข้อมูลจากผู้ให้บริการเพิ่ม',
    'เกณฑ์เป็นค่าตั้งต้น ยังไม่ได้ทดสอบย้อนหลัง',
    'ธุรกิจการเงิน เช่น SOFI ไม่ใช้เกณฑ์มาร์จินขั้นต้นและกระแสเงินสดอิสระ',
    'ผลวิเคราะห์เก่ายังไม่มีป้าย จะเริ่มเห็นหลังวิเคราะห์รอบใหม่',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

import { changelog as previousChangelog } from './changelog-v14161'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.62',
  date: 'Development History — Feature commit 2026-12-04 09:21:47 +07:00 (ไม่ใช่ Production)',
  changes: [
    'เพิ่มประวัติเติมทุน: กด "+ เติมทุน" หรือ "ประวัติ" ที่การ์ดเงินลงทุนสะสม ดูรายการย้อนหลังทั้งหมด (จำนวนเงิน วันที่ และเวลาไทย) แก้ไขหรือลบรายการที่คีย์ผิดได้ เติมทุนจะเพิ่มเงินสดใน Dime และถอนทุนจะลดเงินสดใน Dime ในรายการเดียวกัน ส่วนเงินลงทุนสะสมคำนวณจากทุนตั้งต้น + เติมทุน − ถอนทุน (ยอดเดิมย้ายเป็นรายการ "ทุนตั้งต้น" อัตโนมัติ)',
    'ฟอร์มซื้อ-ขายและสมุดธุรกรรมมีช่องเวลา (เวลาไทย ไม่บังคับ) และแสดงเวลาในตารางรายการ เวลาเก็บแยกตารางเพื่อไม่ให้กระทบการแก้ไขรายการซื้อ/ขายล่าสุด',
    'ลำดับติดตั้ง: Promote โค้ดขึ้น Production ก่อน แล้วจึงรัน migration ฐานข้อมูล v1.41.62 ระหว่างที่ยังไม่ได้รัน แอปจะทำงานแบบเดิม (แก้เงินลงทุนสะสมด้วยปุ่ม ✏️ และบันทึกรายการโดยไม่มีเวลา)',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

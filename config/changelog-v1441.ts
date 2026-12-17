import { changelog as previousChangelog } from './changelog-v1440'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.44.1',
  date: 'Development History — Feature commit 2026-12-17 17:22:59 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าคำแนะนำวันนี้: ปรับข้อความและลำดับบนการ์ด "ช้อนเพิ่ม" ให้อ่านง่ายขึ้น — ป้าย "ช้อนสวนแนวโน้ม" ขึ้นก่อน, ระดับ 1 เป็นประโยคเดียว "ซื้อได้ถ้าราคาสดไม่เกิน $X (อย่าไล่ราคา)", แนวรับและระดับ 2/3 แยกบรรทัด เรียก EMA ว่า "เส้นเฉลี่ย 50/100 วัน", ราคาที่แผนใช้ไม่ได้ขึ้นบรรทัดของตัวเอง, บรรทัดความเสี่ยงไม่มีคำว่า ATR',
    'ย้ายคำอธิบายยาว (ตั้ง limit ล่วงหน้า = ข้ามการประเมินใหม่, ความหมายของ ATR และเกณฑ์ระดับ) ไปไว้ใน "ดูเหตุผล"; บรรทัด "ก่อนซื้อให้ดูคำแนะนำรอบใหม่อีกครั้ง · บันทึกในแอปทันที" อยู่ท้ายการ์ด',
  ],
  notes: [
    'แก้ข้อความและลำดับการแสดงผลอย่างเดียว: ไม่แตะ logic, ข้อมูลที่เก็บ, ด่านเงิน/ด่านกันซื้อซ้ำ, cron หรือ API; ไม่มี SQL',
    'ปรับจากการอ่านการ์ดจริงของ v1.44.0 บน Production',
    'เพิ่มเวลาขึ้นระบบของ v1.44.0 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

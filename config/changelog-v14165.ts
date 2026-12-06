import { changelog as previousChangelog } from './changelog-v14163'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.65',
  date: 'Development History — Feature commit (ไม่ใช่ Production)',
  changes: [
    'ประวัติเติมทุน: ตอนแก้ไขรายการ บอกชัดว่าเงินสด Dime ขยับเฉพาะส่วนต่างจากยอดเดิม และแสดงยอดที่จะเพิ่ม/ลดจริงก่อนกดบันทึก (ยอดเท่าเดิมหรือแก้แค่หมายเหตุ/วันที่ เงินสดไม่ขยับ)',
    'คำเตือน "แก้รายการซื้อ/ขายล่าสุดไม่ได้อีก" และคำเตือนวันที่ย้อนหลัง แสดงเฉพาะเมื่อการบันทึกขยับเงินสด Dime จริง ทั้งรายการใหม่และการแก้ไข ไม่ขึ้นกับทุนตั้งต้น',
    'ถ้าโหลดประวัติเติมทุนไม่สำเร็จ แสดงข้อความผิดพลาดพร้อมปุ่มโหลดใหม่ แทนคำว่า "ยังไม่มีรายการทุน" และปุ่ม "+ เติมทุน" บนการ์ดเงินลงทุนสะสมเปิดฟอร์มเติมทุนทันที',
    'แก้ข้อความ v1.41.62 ให้ตรงกับลำดับติดตั้ง: Promote โค้ดก่อน แล้วจึงรัน migration ฐานข้อมูล ไม่มี SQL ในรุ่นนี้',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

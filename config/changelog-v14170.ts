import { changelog as previousChangelog } from './changelog-v14169'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.70',
  date: 'Development History — Feature commit 2026-12-07 23:46:48 +07:00 (ไม่ใช่ Production)',
  changes: [
    'เพิ่มการ์ด "มูลค่าพอร์ตสูงสุด" ในหน้าผลงาน: แสดงมูลค่าพอร์ตสูงสุดที่เคยมี (มูลค่าหุ้น + เงินสด Dime) พร้อมวันที่ และแยกเป็นมูลค่าหุ้นกับเงินสด Dime ณ วันนั้น ต่างจากการ์ด "กำไรสูงสุด" ที่วัดกำไรสะสมโดยไม่นับเงินที่เติมเข้า',
    'เป็นตัวเลขประมาณการ: เงินสด Dime ย้อนหลังคำนวณถอยจากยอดปัจจุบันตามรายการซื้อ ขาย ปันผล และประวัติเติมทุน/ถอนทุน (ไม่นับเงินในธนาคาร); แสดงเฉพาะเมื่อราคาย้อนหลังครบและอ่านประวัติเติมทุนได้',
    'อ่านข้อมูลอย่างเดียว ไม่มี SQL ไม่เขียนข้อมูล',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

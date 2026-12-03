import { changelog as previousChangelog } from './changelog-v14160'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.61',
  date: 'Development History — Feature commit 2026-12-04 00:00:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'เพิ่มการ์ด "กำไรสูงสุดตั้งแต่เริ่มพอร์ต" ในหน้าผลการลงทุน: แสดงกำไรสะสมสูงสุดเป็นเงินและ % ของเงินที่ซื้อสะสม ณ วันนั้น พร้อมวันที่ คำนวณจากกราฟรายวันเต็มก่อนย่อจุด และแสดงเฉพาะเมื่อราคาย้อนหลังครบ',
    'งบซื้อที่ส่งให้ AI (ปุ่มวิเคราะห์ cron รายวัน และ cron ก่อนตลาดเปิด) ใช้เงินสดใน Dime อย่างเดียว ไม่รวมเงินในธนาคารแล้ว เพราะการซื้อหุ้นหักจาก Dime และเงินธนาคารเป็นเงินนอกพอร์ต รวมไว้จะนับงบเกินจริง',
    'การ์ดเงินลงทุนสะสมบอกชัดว่าเป็นยอดที่คีย์เองเมื่อโอนเงินเข้า Dime และยอดซื้อหุ้นไม่นับเพิ่ม การ์ดเงินในธนาคารติดป้ายว่าอยู่นอกพอร์ตและไม่นับในงบซื้อ AI',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

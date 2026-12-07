import { changelog as previousChangelog } from './changelog-v14166'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.67',
  date: 'Development History — Feature commit 2026-12-07 13:17:28 +07:00 (ไม่ใช่ Production)',
  changes: [
    'แสดงคำเตือนในหน้าผลวิเคราะห์เมื่อ bar รายวันที่ใช้คำนวณตัวชี้วัดช้ากว่าวันซื้อขายที่ปิดแล้ว (ความล่าช้า N วันซื้อขาย พร้อมวันที่ของ bar ล่าสุด) โดยอ่านจากค่า barLagSessions ที่เก็บไว้ตอนคำนวณ แถวเก่าที่ไม่มีค่านี้ไม่แสดง',
    'แสดงผลอย่างเดียว ไม่เปลี่ยนค่าตัวชี้วัด คำแนะนำ การดึงข้อมูล แหล่งข้อมูล prompt ฐานข้อมูล หรือเวลา cron ไม่มีการดึงซ้ำและไม่ใช้แหล่งสำรอง',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

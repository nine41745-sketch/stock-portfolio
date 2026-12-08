import { changelog as previousChangelog } from './changelog-v14177'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.78',
  date: 'Development History — Feature commit 2026-12-09 03:30:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'ตัดส่วนที่ไม่ได้ใช้ตัดสินใจซื้อขายตามที่เจ้าของเลือก: ศูนย์ลงทุนเอาการ์ดภาพรวม (ซ้ำหน้าพอร์ต) และการ์ดตลาด/Risk Intelligence (ซ้ำหน้าอื่น) ออก คำเตือนราคาไม่ครบยังอยู่ และราคาใน Watchlist บอกเวลาจากผู้ให้บริการแทน',
    'หน้าธุรกรรมเอากล่องสรุปปันผลออก (รายการปันผลยังอยู่ในประวัติธุรกรรม) · หน้าความเสี่ยงเอาจำลองสถานการณ์และแผง SEC risk ออก · หน้าวิเคราะห์ตลาดเอาตาราง Sentiment รายวันออก (สรุป 7/30 วันยังอยู่ที่หน้าคำแนะนำวันนี้)',
    'ไม่แตะ API สูตรคำนวณ หรือข้อมูล ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

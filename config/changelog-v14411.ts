import { changelog as previousChangelog } from './changelog-v14410'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.44.11',
  date: 'Development History — Feature commit 2026-12-24 02:52:44 +07:00 (ไม่ใช่ Production)',
  changes: [
    'ปฏิทินและแจ้งเตือน: วันประกาศงบของหุ้นที่ถือขึ้นครบทุกตัวที่มีกำหนดแล้ว (เดิมบางตัวหายไปโดยไม่มีข้อความบอก)',
    'ปฏิทินบอกชื่อหุ้นที่ยังไม่มีวันประกาศงบ และเตือนเมื่อโหลดข้อมูลไม่สำเร็จ',
    'เพิ่มวันประกาศเงินเฟ้อสหรัฐ (CPI) ปี 2570 ครบ 12 ครั้ง และปรับวันประชุมเฟดตามตารางใหม่: รอบสุดท้ายของปีเป็น 16–17 พ.ย. ส่วนรอบ 26–27 ต.ค. ไม่ประกาศดอกเบี้ย',
    'ปฏิทินเตือนล่วงหน้าเมื่อตารางที่บันทึกไว้ใกล้หมด',
  ],
  notes: [
    'ไม่มี SQL และไม่เปลี่ยนเกณฑ์วิเคราะห์',
    'รอบวิเคราะห์ก่อนตลาดเปิดจะเห็นวันประกาศงบที่เคยหายไป จึงอาจวิเคราะห์หุ้นที่ใกล้ประกาศงบเพิ่มขึ้น',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

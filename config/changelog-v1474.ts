import { changelog as previousChangelog } from './changelog-v1473'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.47.4',
  date: 'Development History — Feature commit 2026-12-31 02:25:58 +07:00 (ไม่ใช่ Production)',
  changes: [
    'แก้ EMA200 คลาดเคลื่อน: เดิมดึงราคาย้อนหลังแค่ 1 ปี ค่า EMA200 จึงต่างจากค่าที่ควรเป็น ค่ากลางราว 2% และบางตัวต่างถึง 8–15% (วัดจากหุ้น 39 ตัว สูงหรือต่ำก็ได้) ตอนนี้ดึงย้อนหลัง 3 ปี',
    'EMA200 ใช้ตัดสินแนวโน้ม คะแนน และคำแนะนำ หุ้นที่อยู่ใกล้เส้นจึงอาจถูกจัดกลุ่มต่างจากเดิม (หน้าเช็กหุ้น สแกนเนอร์ โอกาสการลงทุน หน้าพอร์ต และการวิเคราะห์รอบอัตโนมัติ)',
  ],
  notes: [
    'ไม่มี SQL; ช่วง 52 สัปดาห์ แนวรับ แนวต้าน แนวรับสำคัญ และผลตอบแทนย้อนหลังยังใช้จำนวนวันเท่าเดิม',
    'แหล่งราคาสำรอง Stooq เก็บ 756 แท่ง (เดิม 260)',
    'รวมการอัปเดต minimatch เป็น 11.0.31 ซึ่งใช้เฉพาะเครื่องมือพัฒนา (PR #381)',
    'เพิ่มเวลาขึ้นระบบของ v1.47.3 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

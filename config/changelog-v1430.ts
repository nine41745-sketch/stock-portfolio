import { changelog as previousChangelog } from './changelog-v1426'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.43.0',
  date: 'Development History — Feature commit 2026-12-12 13:16:06 +07:00 (ไม่ใช่ Production)',
  changes: [
    'งบเติมเงินต่อเดือน: ตั้งได้ที่หน้าคำแนะนำวันนี้ ระบบนับเงินพร้อมช้อน = เงินใน Dime + งบเดือนนี้ที่ยังไม่ได้เติม (ค่าเริ่มต้น 0 = ทำงานเหมือนเดิม)',
    'เมื่อเงินใน Dime ไม่พอแต่รวมงบแล้วพอ คำแนะนำยังเป็น "ช้อนเพิ่ม" พร้อมป้าย "ต้องเติม $X" แทนการเปลี่ยนเป็นรอเงิน',
    'หักงบสะสมทุกตัวในรอบเดียวกัน ไม่นับงบซ้ำ; ยอดเติมทุนที่บันทึกในเดือนนี้ (เวลาไทย) หักออกจากงบอัตโนมัติ',
    'เพดานสัดส่วนหุ้นต่อพอร์ตและด่านอื่นยังทำงานเหมือนเดิม; ไม่ใช่คำแนะนำให้ซื้อ',
  ],
  notes: [
    'SQL: migration_topup_budget_v1.43.0.sql เพิ่มคอลัมน์ user_settings.monthly_topup_budget (ค่าเริ่มต้น 0) ไม่แตะสิทธิ์หรือ RLS; โค้ดถือว่างบ 0 ถ้ายังไม่รัน',
    'AI prompt ไม่เปลี่ยน (ยังเห็นเฉพาะเงินใน Dime); หุ้นที่ AI เสนอซื้อได้เงินตามลำดับสัดส่วนในพอร์ตน้อยก่อน แล้วตามชื่อหุ้น',
    'เพิ่มเวลาขึ้นระบบของ v1.42.6 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

import { changelog as previousChangelog } from './changelog-v1476'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.47.7',
  date: 'Development History — Feature commit 2027-01-01 18:53:49 +07:00 (ไม่ใช่ Production)',
  changes: [
    'การล็อก PIN หลังใส่ผิด 5 ครั้งนับครบทุกครั้งแล้ว แม้มีหลายคำขอเข้ามาพร้อมกัน ทั้งหน้าใส่ PIN และหน้าเปลี่ยน PIN',
    'PIN เดิม จำนวน 5 ครั้ง และเวลาล็อก 5 นาที ไม่เปลี่ยน',
  ],
  notes: [
    'ไม่มี SQL; ระบบนับครั้งในฐานข้อมูลก่อนตรวจ PIN แล้วล้างตัวนับเมื่อใส่ถูก เดิมตรวจก่อนนับ',
    'เพิ่มเวลาขึ้นระบบของ v1.47.6 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

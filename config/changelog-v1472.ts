import { changelog as previousChangelog } from './changelog-v1471'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.47.2',
  date: 'Development History — Feature commit 2026-12-27 15:58:01 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หลังกดออกจากระบบหรือกดล็อก หน้าจอไม่ส่งสัญญาณว่ายังใช้งานอยู่ตามไปอีก',
    'ถ้าออกจากระบบไม่สำเร็จ หน้าจอจะไปที่หน้า PIN พร้อมข้อความแจ้ง ไม่เปิดหน้าพอร์ตค้างไว้',
  ],
  notes: [
    'ไม่มี SQL และไม่เปลี่ยนข้อมูลที่บันทึกไว้',
    'กฎล็อก PIN เมื่อไม่ใช้งาน 15 นาทีเหมือนเดิม',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

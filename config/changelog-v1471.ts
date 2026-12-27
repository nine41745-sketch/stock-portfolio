import { changelog as previousChangelog } from './changelog-v1470'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.47.1',
  date: 'Development History — Feature commit 2026-12-27 10:56:39 +07:00 (ไม่ใช่ Production)',
  changes: [
    'มูลค่าพอร์ตสูงสุดนับเงินฝากและถอนช่วงเที่ยงคืนถึงก่อน 7 โมงเช้าเป็นวันที่ตามเวลาไทย เดิมนับเป็นวันก่อนหน้า',
    'การแจ้งเซิร์ฟเวอร์ว่ายังใช้งานอยู่ไม่ค้างในเบราว์เซอร์แล้ว',
  ],
  notes: [
    'ไม่มี SQL และไม่เปลี่ยนข้อมูลที่บันทึกไว้',
    'กฎล็อก PIN เมื่อไม่ใช้งาน 15 นาทีเหมือนเดิม',
    'อัปเดตเทสต์ 2 ชุดที่ตามโค้ดไม่ทัน และให้ CI รันชุดตรวจการแยกฐานข้อมูลทุกครั้ง',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

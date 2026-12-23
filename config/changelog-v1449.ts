import { changelog as previousChangelog } from './changelog-v1448'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.44.9',
  date: 'Development History — Feature commit 2026-12-23 02:53:19 +07:00 (ไม่ใช่ Production)',
  changes: [
    'ความปลอดภัย: เตรียมชุดปรับสิทธิ์ฐานข้อมูล ให้แต่ละตารางเหลือเฉพาะสิทธิ์ที่แอปใช้จริง',
    'หน้าจอและวิธีใช้งานเหมือนเดิมทุกหน้า',
  ],
  notes: [
    'มี SQL 1 ชุด (ไม่แตะข้อมูลในตาราง) ต้องรันแยกและได้รับอนุมัติก่อน แอปเวอร์ชันนี้ใช้ได้ทั้งก่อนและหลังรัน',
    'เพิ่มเทสต์กันโค้ดเรียกใช้เกินสิทธิ์ และเวลาขึ้นระบบของ v1.44.8 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

import { changelog as previousChangelog } from './changelog-v1434'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.43.5',
  date: 'Development History — Feature commit 2026-12-15 01:57:55 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าใส่ PIN: ช่องกรอกเป็น 6 กล่องแยก พิมพ์ต่อเนื่อง ลบย้อน และวางรหัส 6 หลักได้ทีเดียว; ปุ่มแสดง/ซ่อน PIN ย้ายไปมุมขวาบนของกลุ่มช่อง',
    'ตัดปุ่มใหญ่ "เข้าสู่พอร์ต" ออก (ระบบตรวจเองเมื่อครบ 6 หลัก) — ระหว่างตรวจล็อกช่องและขึ้นวงหมุนเล็ก "กำลังตรวจสอบ..." ใต้ช่อง; PIN ผิดกล่องเป็นสีแดงและสั่นเบา ๆ แล้วล้างให้พิมพ์ใหม่จากช่องแรก',
    'หัวหน้าใช้ไอคอนกราฟแทนอีโมจิ, พื้นหลังโทนเข้มมีแสงจางหลังการ์ด, อีเมลและ "ออกจากระบบ" ย้ายไปแถบล่างของการ์ด; หน้าตั้ง PIN และหน้าล็อกใช้การ์ดแบบเดียวกัน',
  ],
  notes: [
    'ปรับหน้าตาอย่างเดียว: การตรวจ PIN, ส่งตรวจอัตโนมัติ, กันส่งซ้ำ, ล็อกหลังผิด 5 ครั้ง และ API ไม่เปลี่ยน; ไม่มี SQL',
    'เพิ่มเวลาขึ้นระบบของ v1.43.4 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

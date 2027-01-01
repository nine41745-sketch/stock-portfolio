import { changelog as previousChangelog } from './changelog-v1475'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.47.6',
  date: 'Development History — Feature commit 2027-01-01 18:00:49 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าเช็กหุ้นบอกว่า "โหลดไม่สำเร็จ" เมื่อดึงวันประกาศงบไม่ได้ เดิมขึ้น "ไม่พบใน 60 วัน" เหมือนไม่มีงบใกล้ประกาศ',
    'ปุ่มวิเคราะห์ใหม่ในหน้าคำแนะนำวันนี้บอกสาเหตุของหุ้นแต่ละตัวที่ไม่สำเร็จ และบอกว่าต้องรอนานแค่ไหนเมื่อโควตา AI เต็ม',
    'หน้า PIN แจ้งเมื่อออกจากระบบไม่สำเร็จ เดิมกดแล้วไม่มีข้อความบอก',
  ],
  notes: [
    'ไม่มี SQL; เปลี่ยนเฉพาะข้อความที่แสดง ไม่เปลี่ยนคำแนะนำ กฎซื้อขาย หรือการตรวจ PIN',
    'เพิ่มเวลาขึ้นระบบของ v1.47.5 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

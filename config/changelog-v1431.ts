import { changelog as previousChangelog } from './changelog-v1430'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.43.1',
  date: 'Development History — Feature commit 2026-12-12 15:38:58 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หน้าใส่ PIN: พิมพ์หรือวางครบ 6 หลักแล้วระบบตรวจให้ทันที รหัสถูกเข้าพอร์ตได้เลยไม่ต้องกดปุ่ม "เข้าสู่พอร์ต" อีกรอบ (ปุ่มยังกดเองได้)',
    'รหัสผิดยังแสดงข้อความเดิมและล้างช่องให้พิมพ์ใหม่ ไม่ส่งรหัสเดิมซ้ำ; ใส่ผิดครบ 5 ครั้งยังล็อกเหมือนเดิม',
  ],
  notes: [
    'แสดงผลอย่างเดียว: ส่งตรวจจากการพิมพ์เท่านั้น ไม่ส่งซ้ำระหว่างรอผล (ช่องเป็น readOnly); /api/pin/verify, การนับครั้งผิดและล็อกฝั่งเซิร์ฟเวอร์ไม่เปลี่ยน',
    'เพิ่มเวลาขึ้นระบบของ v1.43.0 ในประวัติการอัปเดต',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

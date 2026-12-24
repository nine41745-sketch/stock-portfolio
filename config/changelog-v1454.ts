import { changelog as previousChangelog } from './changelog-v1453'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.45.4',
  date: 'Development History — Feature commit 2026-12-25 03:39:25 +07:00 (ไม่ใช่ Production)',
  changes: [
    'หุ้นที่ต้องงดซื้อเพราะใกล้ประกาศงบ ย้ายไปอยู่กลุ่ม “ถือต่อ” และนับรวมกับกลุ่มนั้น เดิมยังนับเป็นช้อนเพิ่ม',
    'หน้าค้นหาหุ้น แผนเทรด ผลงาน แจ้งเตือน ตรวจหุ้น และนำเข้าข้อมูล ใช้คำไทยมากขึ้น คำเฉพาะอย่าง RSI, ATH, Breakout ยังคงเดิม',
    'หน้า “สแกนหุ้น” ใช้ชื่อ “ค้นหาหุ้น” ให้ตรงกับเมนู',
    'ตัวหนังสือขนาดเล็กที่สุดใหญ่ขึ้นเป็น 12 px และตัวกรองทุกช่องมีชื่อสำหรับโปรแกรมอ่านหน้าจอ',
    'ป้ายเวอร์ชันไม่ล้นขอบบนจอแคบมาก และหน้าพอร์ตไม่ล้มถ้าข้อมูลงบที่เก็บไว้ไม่มีวันที่',
  ],
  notes: [
    'ไม่มี SQL ไม่เปลี่ยนกฎซื้อขาย คำสั่งที่ส่งให้ AI หรือเวลาของรอบอัตโนมัติ',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

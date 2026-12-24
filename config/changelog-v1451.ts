import { changelog as previousChangelog } from './changelog-v1450'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.45.1',
  date: 'Development History — Feature commit 2026-12-24 13:51:12 +07:00 (ไม่ใช่ Production)',
  changes: [
    'การ์ดความแม่นยำของ AI: ตัดข้อความ “ถือจึงถูกง่ายกว่า” ออก เพราะไม่ตรงกับผลจริง (ตัวเลขเดิมถูกต้องอยู่แล้ว)',
    'ถ้าแหล่งข้อมูลราคา ข่าว หรือวันประกาศงบไม่ตอบภายใน 5 วินาที ระบบจะข้ามคำขอนั้น ไม่ปล่อยให้หน้าเว็บหรือรอบวิเคราะห์อัตโนมัติค้าง',
    'หน้าแจ้งเตือนและปฏิทินขอวันประกาศงบหลังได้ราคา ลดโอกาสที่บางตัวโหลดไม่สำเร็จ',
  ],
  notes: [
    'ไม่มี SQL และไม่เปลี่ยนเกณฑ์วิเคราะห์หรือเวลาของรอบอัตโนมัติ',
    'การหาวันประกาศงบของหุ้นหลายตัวจะไม่เริ่มกลุ่มใหม่หลังผ่านไป 15 วินาที ตัวที่ยังไม่ได้ถามจะขึ้นว่าโหลดไม่สำเร็จ',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

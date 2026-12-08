import { changelog as previousChangelog } from './changelog-v14173'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.41.74',
  date: 'Development History — Feature commit 2026-12-08 13:05:00 +07:00 (ไม่ใช่ Production)',
  changes: [
    'เมนูหลัก: รวม "สแกนหุ้น" กับ "ค้นหาโอกาส" เป็นแท็บเดียว "ค้นหาหุ้น" แล้วสลับ 2 โหมดในหน้า (สแกน/ติดตาม | ค้นหาโอกาส) ทั้งสองหน้าเดิมยังเข้าได้ ไม่มี route ถูกลบ',
    'เอาแท็บ "วิเคราะห์ตลาด" ออกจากเมนูหลัก ย้ายสรุปอารมณ์ตลาดจากข่าว (คะแนน 7 และ 30 วัน) มาเป็นการ์ดในหน้า "คำแนะนำวันนี้" พร้อมลิงก์ไปหน้าวิเคราะห์ตลาดเต็ม',
    'ไม่เปลี่ยนสูตรคำนวณ ไม่เรียก AI เพิ่ม ไม่มี SQL',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

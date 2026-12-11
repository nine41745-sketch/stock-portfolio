import { changelog as previousChangelog } from './changelog-v1422'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.42.3',
  date: 'Development History — Feature commit 2026-12-11 (ไม่ใช่ Production)',
  changes: [
    'หน้าค้นหาโอกาสลงทุน (Discovery): หัวข้อ "โอกาสที่มีแนวโน้มเด่น" เป็นแถวสั้น (ชื่อหุ้น วงแหวนและคะแนน) กดแล้วเลื่อนไปที่การ์ดเต็มในผลสำรวจด้านล่าง เดิมแสดงการ์ดเต็มซ้ำสองที่ เช่น META และ PLTR',
    'ผลสำรวจด้านล่างยังแสดงครบทุกตัว เกณฑ์คัดหุ้นเด่นและตัวเลขสรุปไม่เปลี่ยน',
  ],
  notes: [
    'แสดงผลอย่างเดียว ไม่มี SQL ไม่แตะ API/prompt/cron ไม่เพิ่ม dependency',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

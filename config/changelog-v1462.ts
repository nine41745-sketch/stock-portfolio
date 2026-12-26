import { changelog as previousChangelog } from './changelog-v1461'
import type { ChangelogEntry } from './changelog'

const current: ChangelogEntry = {
  version: 'v1.46.2',
  date: 'Development History — Feature commit 2026-12-27 02:57:54 +07:00 (ไม่ใช่ Production)',
  changes: [
    'AI ได้ข่าวใหม่ที่สุดของบริษัทนั้นจริง ๆ จากข่าวทั้งหมดใน 3 วันล่าสุด (เดิมดูแค่ 8 ข่าวแรก) และไม่นับข่าวซ้ำ',
    'EOSE, RKLB, VRT และ WDC ตัดข่าวที่ไม่ได้พูดถึงบริษัทออกแล้ว เดิมรับทุกข่าว',
  ],
  notes: [
    'ไม่มี SQL และไม่เปลี่ยนกฎซื้อขายหรือข้อความคำสั่งที่ส่งให้ AI',
    'ยังส่งให้ AI สูงสุด 2 ข่าวต่อหุ้น และขอข่าวจากผู้ให้บริการเท่าเดิม',
    'ข่าวที่ส่งเปลี่ยนไป ผลวิเคราะห์จึงอาจต่างจากเดิม',
    'หุ้นที่ยังไม่มีชื่อบริษัทในรายการยังรับทุกข่าวเหมือนเดิม',
  ],
}

export const changelog: ChangelogEntry[] = [current, ...previousChangelog]
export const CURRENT_VERSION = changelog[0]?.version ?? 'v1.0.0'

import { describeFundamentalFlags } from '@/lib/fundamental-flags'
import type { FundamentalFlags } from '@/types'

// v1.47.0: ป้ายเตือนจากงบและราคาที่ลงแรง — เป็นข้อมูลประกอบ ไม่เปลี่ยนคำแนะนำ
export function FundamentalFlagBadges({ flags }: { flags: FundamentalFlags | null | undefined }) {
  if (!flags) return null
  return describeFundamentalFlags(flags).badges.map(badge => (
    <span key={badge} className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300" data-testid="fundamental-flag">
      ⚠ {badge}
    </span>
  ))
}

export function FundamentalFlagNote({ flags }: { flags: FundamentalFlags | null | undefined }) {
  if (!flags) return null
  return (
    <div className="text-xs text-gray-400" data-testid="fundamental-flag-note">
      {describeFundamentalFlags(flags).lines.map(line => <p key={line}>{line}</p>)}
      <p className="mt-1 text-[11px] text-gray-500">ข้อมูลประกอบ ณ ตอนวิเคราะห์ ไม่ได้ส่งให้ AI และไม่ได้เปลี่ยนคำแนะนำ</p>
    </div>
  )
}

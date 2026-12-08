'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

// v1.41.74: "สแกนหุ้น" และ "ค้นหาโอกาส" รวมเป็นแท็บเดียว ("ค้นหาหุ้น") แล้วสลับ 2 โหมดในหน้า
// ทั้งสองหน้า/route เดิมยังอยู่ครบ (ไม่ลบ route) โหมดเป็นลิงก์ระหว่าง /scanner และ /discovery
const MODES = [
  { href: '/scanner', label: '🔎 สแกน / ติดตาม' },
  { href: '/discovery', label: '🧭 ค้นหาโอกาส' },
] as const

export default function ScanModeSwitch() {
  const pathname = usePathname()
  return (
    <nav aria-label="โหมดค้นหาหุ้น" className="mb-3 inline-flex rounded-lg border border-gray-800 bg-gray-900/60 p-0.5" data-testid="scan-mode-switch">
      {MODES.map(mode => {
        const active = pathname === mode.href || pathname.startsWith(`${mode.href}/`)
        return (
          <Link
            key={mode.href}
            href={mode.href}
            aria-current={active ? 'page' : undefined}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              active ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-100'
            }`}
          >
            {mode.label}
          </Link>
        )
      })}
    </nav>
  )
}

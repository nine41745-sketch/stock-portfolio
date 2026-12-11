'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePathname } from 'next/navigation'
import { getMarketStatus, MarketStatus } from '@/lib/market-status'
import { changelog, CURRENT_VERSION } from '@/config/changelog'
import { describeChangelogTime, type ChangelogTimeTone } from '@/lib/changelog-date'
import { PRODUCTION_RELEASED_AT } from '@/config/production-releases'
import { useCurrency } from '@/lib/currency-store'

// Pages whose numbers can be shown in THB. Every other page stays USD-only and says so.
// v1.41.79: amount-only pages convert money totals/budgets/P&L; per-share prices stay USD (they match Dime orders)
const AMOUNT_ONLY_THB_PAGES = ['/daily-actions', '/command-center', '/transactions', '/trade-plan', '/risk']
const THB_PAGES = ['/dashboard', '/performance', ...AMOUNT_ONLY_THB_PAGES]

// Badge สถานะตลาด US real-time — อัปเดตทุกนาทีด้วย setInterval (คำนวณฝั่ง client ล้วนๆ ไม่ยิง API)
export function MarketStatusBadge() {
  const [status, setStatus] = useState<MarketStatus | null>(null)

  useEffect(() => {
    const first = setTimeout(() => setStatus(getMarketStatus()), 0)
    const timer = setInterval(() => setStatus(getMarketStatus()), 60_000)
    return () => { clearTimeout(first); clearInterval(timer) }
  }, [])

  if (!status) return null

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium rounded-full px-2.5 py-1 border ${
      status.isOpen
        ? 'bg-green-500/15 text-green-400 border-green-500/30'
        : 'bg-red-500/15 text-red-400 border-red-500/30'
    }`}>
      {status.isOpen ? '🟢 ตลาดเปิด' : '🔴 ตลาดปิด'} · {status.countdownText}
      {status.isHoliday && ' (วันหยุดตลาด)'}
      {status.isEarlyClose && ' · ปิดเร็ว 13:00 ET'}
    </span>
  )
}

export function VersionBadge() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="ดูประวัติการอัปเดตระบบ"
        className="inline-flex items-center text-xs font-medium rounded-full px-2.5 py-1 border bg-gray-800 text-gray-400 border-gray-700 hover:text-white hover:border-gray-600 transition-colors"
      >
        {CURRENT_VERSION}
      </button>
      <ChangelogModal isOpen={open} onClose={() => setOpen(false)} />
    </>
  )
}

// v1.42.6: newest versions first, each with its real Production time when recorded
const CHANGELOG_PAGE_SIZE = 10
const CHANGELOG_TONE_CLASS: Record<ChangelogTimeTone, string> = {
  production: 'text-green-300',
  pending: 'text-amber-300',
  development: 'text-gray-500',
}

function ChangelogModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [shown, setShown] = useState(CHANGELOG_PAGE_SIZE)
  if (!isOpen) return null
  const remaining = changelog.length - shown
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl bg-gray-900 border border-gray-700 shadow-2xl p-4 sm:p-6">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-lg font-bold text-white">📋 ประวัติการอัปเดตระบบ</h2>
          <button onClick={onClose} aria-label="ปิด" className="text-gray-500 hover:text-white text-sm">✕</button>
        </div>
        <p className="mb-4 text-xs text-gray-500">เวลาเป็นเวลาไทย · “ขึ้นระบบ” คือเวลาที่เวอร์ชันนั้นเริ่มใช้งานจริง</p>
        <div className="space-y-3" data-testid="changelog-list">
          {changelog.slice(0, shown).map((entry, index) => {
            const time = describeChangelogTime(entry.date, PRODUCTION_RELEASED_AT[entry.version], index === 0)
            return (
              <section key={entry.version} className="rounded-xl border border-gray-800 bg-gray-950/50 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className="text-sm font-bold text-purple-300">{entry.version}</span>
                  <span className={`text-xs ${CHANGELOG_TONE_CLASS[time.tone]}`}>{time.label}</span>
                </div>
                <ul className="mt-2 space-y-1.5">
                  {entry.changes.map((c, i) => (
                    <li key={i} className="text-sm text-gray-200 leading-relaxed flex gap-2">
                      <span className="shrink-0 text-gray-500">•</span><span className="min-w-0 [overflow-wrap:anywhere]">{c}</span>
                    </li>
                  ))}
                </ul>
                {entry.notes && entry.notes.length > 0 && (
                  <p className="mt-2 text-[11px] leading-relaxed text-gray-500 [overflow-wrap:anywhere]">{entry.notes.join(' · ')}</p>
                )}
              </section>
            )
          })}
        </div>
        {remaining > 0 && (
          <button
            type="button"
            onClick={() => setShown(n => n + CHANGELOG_PAGE_SIZE)}
            className="mt-4 w-full rounded-lg border border-gray-700 py-2 text-xs text-gray-300 hover:bg-gray-800"
          >
            แสดงเวอร์ชันเก่ากว่า ({remaining} เวอร์ชัน)
          </button>
        )}
      </div>
    </div>
  )
}

export function CurrencyToggle() {
  const pathname = usePathname()
  const { currency, setCurrency, exchangeRate, exchangeRateSource } = useCurrency()
  const onPage = (page: string) => pathname === page || pathname.startsWith(`${page}/`)
  const supportsThb = THB_PAGES.some(onPage)
  const amountOnly = AMOUNT_ONLY_THB_PAGES.some(onPage)
  const rateText = `${exchangeRate.toFixed(2)}${exchangeRateSource === 'live' ? '' : ' (ประมาณ)'}`

  return (
    <div className="flex items-center gap-2" data-testid="currency-toggle">
      <div role="group" aria-label="สกุลเงินที่แสดง" className="flex rounded-lg border border-gray-700 bg-gray-950 p-0.5">
        {(['usd', 'thb'] as const).map(code => (
          <button
            key={code}
            type="button"
            onClick={() => setCurrency(code)}
            aria-pressed={currency === code}
            className={`min-h-8 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
              currency === code ? 'bg-gray-700 text-white' : 'text-gray-500 hover:text-gray-300'
            }`}
          >
            {code.toUpperCase()}
          </button>
        ))}
      </div>
      <span
        className="whitespace-nowrap text-xs font-medium text-gray-400"
        title={exchangeRateSource === 'live' ? 'อัตรา USD/THB สด' : 'อัตรา USD/THB สำรอง (ประมาณ) ระบบไม่ยอมบันทึกยอดที่กรอกเป็น THB จนกว่าจะได้เรทสด'}
      >
        {rateText}
      </span>
      {amountOnly && currency === 'thb' && (
        <span className="whitespace-nowrap rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-200" data-testid="thb-amount-only-note" title="ยอดเงินแปลงจาก USD ด้วยเรทวันนี้ ไม่ใช่เรท ณ วันที่ซื้อขายจริง">
          ยอดเงินเป็นบาทโดยประมาณ · ราคาหุ้นยังเป็น USD
        </span>
      )}
      {!supportsThb && currency === 'thb' && (
        <span className="whitespace-nowrap rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-200" data-testid="usd-only-note">
          หน้านี้แสดง USD เท่านั้น
        </span>
      )}
    </div>
  )
}

export const HEADER_ACTIONS_ID = 'app-header-actions'

// Page-specific buttons render in the page but appear in the shared sub-header bar.
export function HeaderActions({ children }: { children: ReactNode }) {
  const slot = useSyncExternalStore(
    () => () => {},
    () => document.getElementById(HEADER_ACTIONS_ID),
    () => null
  )
  return slot ? createPortal(children, slot) : null
}

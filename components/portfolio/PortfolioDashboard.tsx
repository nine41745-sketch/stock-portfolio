'use client'


import React, { useState, useCallback, useEffect, useMemo } from 'react'
import { HoldingWithPrice, DetailedAnalysisResult, HoldingFormData, NewsItem } from '@/types'
import { adjustTrackRecordSummary, withoutPausedAnalyses, type SplitPauseKind } from '@/lib/stock-splits'
import StockSplitNotice from './StockSplitNotice'
import { fetchRecordedSplits, fetchSplitState, NO_SPLIT_STATE } from './useRecordedSplits'
import { createClient } from '@/lib/supabase/client'
import { forgetTabUnlock } from '@/lib/pin-presence-client'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import HoldingModal from './HoldingModal'
import CapitalHistoryPanel from './CapitalHistoryPanel'
import Skeleton from './Skeleton'
import TrendMark from './TrendMark'
import NumberTicker from '@/components/magicui/NumberTicker'
import CircularProgress from '@/components/magicui/CircularProgress'
import TradingViewChart from './TradingViewChart'
import { AUTO_LOGOUT_MS, AUTO_LOGOUT_WARN_MS, FALLBACK_USD_THB_RATE } from '@/lib/constants'
import { refreshExchangeRate, useCurrency } from '@/lib/currency-store'
import { HeaderActions } from '@/components/navigation/HeaderParts'
import { staleBarNotice } from '@/lib/market-status'
import { getAthState } from '@/lib/ath'
import { isAwaitCashHold, PLAN_GROUP_LABEL } from '@/lib/action-plan'
import { EARNINGS_BLOCK_DAYS } from '@/lib/buy-rule-checklist'
import { FundamentalFlagBadges, FundamentalFlagNote } from './FundamentalFlags'
import { daysUntilDate } from '@/lib/earnings-status'
import { peKindHint, peKindLabel } from '@/lib/pe-kind'
import { getImportantSupportState } from '@/lib/important-support'
import { MIN_SIGNALS_FOR_CONCLUSION, scoreSignals, splitTrackRecord, type TrackRecordSignal } from '@/lib/track-record-summary'

interface Props {
  holdings: HoldingWithPrice[]
}

interface AthSnapshot {
  allTimeHigh: number | null
  asOf: string | null
}

interface ImportantSupportSnapshot {
  importantSupport: number | null
  touches: number
}

const SIGNAL_STYLE: Record<string, string> = {
  BUY:          'bg-green-500/15 text-green-400 border-green-500/30',
  HOLD:         'bg-yellow-500/15 text-yellow-400 border-yellow-500/30',
  SELL_PARTIAL: 'bg-orange-500/15 text-orange-400 border-orange-500/30',
  SELL_ALL:     'bg-red-500/15 text-red-400 border-red-500/30',
}
const SIGNAL_LABEL: Record<string, string> = {
  BUY: `🟢 ${PLAN_GROUP_LABEL.BUY}`, HOLD: '🟡 ถือต่อ', SELL_PARTIAL: '🟠 ขายบางส่วน', SELL_ALL: '🔴 ขายทั้งหมด',
}
// v1.47.5: HOLD ที่เกิดจากด่านเงินสด (BUY_CASH) ขึ้นป้าย "ช้อนเพิ่ม" เหมือนหน้าคำแนะนำวันนี้ (คำสั่งสุทธิยังเป็น HOLD และแผงผลยังบอกว่าเงินไม่พอ)
function displayAction(analysis: DetailedAnalysisResult): string {
  return isAwaitCashHold(analysis) ? 'BUY' : analysis.recommendation?.action
}
// v1.45.3: ผลวิเคราะห์อาจค้างข้ามวันจนเข้าช่วงงดซื้อก่อนงบ จึงนับวันใหม่ทุกครั้งที่แสดง (เดิมใช้จำนวนวันที่บันทึกไว้ตอนวิเคราะห์)
const EARNINGS_PAUSE_LABEL = '🟡 งดซื้อก่อนงบ'
function earningsWithinBlock(analysis: DetailedAnalysisResult, now = new Date()): number | null {
  if (typeof analysis.earnings?.date !== 'string') return null
  const days = daysUntilDate(analysis.earnings.date, now)
  return days >= 0 && days <= EARNINGS_BLOCK_DAYS ? days : null
}
function isBuyPausedForEarnings(analysis: DetailedAnalysisResult, now = new Date()): boolean {
  return (analysis.recommendation?.action === 'BUY' || isAwaitCashHold(analysis)) && earningsWithinBlock(analysis, now) !== null
}
function latestActionLabel(analysis: DetailedAnalysisResult): string {
  if (analysis.error) return '⚠️ วิเคราะห์ไม่สำเร็จ'
  if (isBuyPausedForEarnings(analysis)) return EARNINGS_PAUSE_LABEL
  return SIGNAL_LABEL[displayAction(analysis)] ?? 'ผลล่าสุด'
}
// v1.41.48 (decision trace): ป้ายบอกว่า guard ตัวไหนเปลี่ยนคำแนะนำของ AI
const DECISION_GUARD_LABEL: Record<string, string> = {
  SELL_ALL_EVIDENCE: 'ไม่มีหลักฐานว่าพื้นฐานบริษัทเสียจริง (กฎ SELL_ALL)',
  BUY_CASH: 'เงินที่พร้อมใช้ไม่พอไม้ขั้นต่ำ',
  BUY_CAPACITY: 'ชนเพดานสัดส่วนหุ้นในพอร์ต',
  BUY_CAPACITY_UNKNOWN: 'ราคาหุ้นบางตัวโหลดไม่ได้ จึงตรวจเพดานสัดส่วนไม่ได้',
  EXECUTION_GUARD: 'เพิ่งขายไปใน 24 ชั่วโมง (Execution Guard)',
  SCALE_IN_GUARD: 'ด่านกันซื้อซ้ำ (Scale-in Guard)',
  EARNINGS_SOON: 'ใกล้ประกาศงบภายใน 7 วัน',
}
const ANALYSIS_MODE_LABEL: Record<string, string> = {
  DAILY_POST_CLOSE: 'รอบหลังตลาดปิด',
  PREMARKET_TRIGGER: 'รอบก่อนตลาดเปิด',
  MANUAL: 'วิเคราะห์เอง',
}
const IMPACT_BADGE: Record<string, string> = {
  NEGATIVE: 'bg-red-500/20 text-red-400 border border-red-500/30',
  POSITIVE: 'bg-green-500/20 text-green-400 border border-green-500/30',
  NEUTRAL:  'bg-yellow-500/20 text-yellow-400 border border-yellow-500/30',
  LOW:      'bg-gray-500/20 text-gray-400 border border-gray-700',
}
const IMPACT_BG: Record<string, string> = {
  NEGATIVE: 'bg-red-500/8 hover:bg-red-500/12',
  POSITIVE: 'bg-green-500/8 hover:bg-green-500/12',
  NEUTRAL:  'hover:bg-gray-900/40',
  LOW:      'hover:bg-gray-900/40',
}
const IMPACT_LABEL: Record<string, string> = {
  NEGATIVE: '🔴 ข่าวร้าย',
  POSITIVE: '🟢 ข่าวดี',
  NEUTRAL:  '🟡 ทั่วไป',
  LOW:      '⬜ เบา',
}

const BANGKOK_TIME_ZONE = 'Asia/Bangkok'
// v1.41.39: ต้องตรงกับ AI_INPUT_NOT_PROVIDED ใน lib/groq.ts (ไม่ import มาเพราะไฟล์นั้นเป็นโค้ดฝั่งเซิร์ฟเวอร์; มีเทสต์ล็อกไว้)
const AI_INPUT_NOT_PROVIDED = 'งบการเงิน รายได้ กำไรสุทธิ หนี้สิน กระแสเงินสด'

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', timeZone: BANGKOK_TIME_ZONE })
}
function fmtDateTime(iso: string) {
  const d = new Date(iso)
  return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: BANGKOK_TIME_ZONE }) +
    ' เวลา ' + d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: BANGKOK_TIME_ZONE }) + ' น.'
}
function fmtNewsTime(ts: number) {
  const diffH = Math.floor((Date.now() - ts * 1000) / 3600000)
  if (diffH < 1) return 'เมื่อกี้'
  if (diffH < 24) return `${diffH} ชม.ที่แล้ว`
  return `${Math.floor(diffH / 24)} วันที่แล้ว`
}
function fmtPct(n: number | null) {
  if (n === null) return '—'
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`
}

async function requireOk(response: Response, fallback: string): Promise<Response> {
  if (response.ok) return response
  let message = fallback
  try {
    const payload = await response.clone().json() as { error?: unknown }
    if (typeof payload.error === 'string' && payload.error.trim()) message = payload.error
  } catch {
    // use fallback
  }
  throw new Error(message)
}

// Tooltip component
function Tooltip({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <span className="relative group cursor-help inline-block">
      {children}
      <span style={{zIndex:9999}} className="absolute top-full left-1/2 -translate-x-1/2 mt-2 w-56 bg-gray-900 border border-gray-600 text-gray-100 text-xs rounded-lg px-3 py-2 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none leading-relaxed normal-case font-normal tracking-normal whitespace-pre-wrap shadow-xl">
        {text}
      </span>
    </span>
  )
}


const DONUT_COLORS = ['#3b82f6','#10b981','#f59e0b','#ef4444','#8b5cf6','#06b6d4','#f97316','#84cc16','#ec4899','#6b7280']

function DonutChart({ holdings, analyses }: { holdings: HoldingWithPrice[], analyses: Record<string, DetailedAnalysisResult> }) {
  const [donutView, setDonutView] = useState<'stock' | 'sector'>('stock')
  const total = holdings.reduce((s, h) => s + (h.market_value ?? 0), 0)
  if (total <= 0) return null

  // group by sector if toggled
  let items: { symbol: string; pct: number; color: string }[]
  if (donutView === 'sector') {
    const sectorMap: Record<string, number> = {}
    holdings.filter(h => (h.market_value ?? 0) > 0).forEach(h => {
      const sec = analyses[h.symbol]?.sector ?? 'ไม่ระบุ'
      sectorMap[sec] = (sectorMap[sec] ?? 0) + (h.market_value ?? 0)
    })
    items = Object.entries(sectorMap)
      .sort((a, b) => b[1] - a[1])
      .map(([sec, val], i) => ({ symbol: sec, pct: val / total, color: DONUT_COLORS[i % DONUT_COLORS.length] }))
  } else {
    items = holdings
      .filter(h => (h.market_value ?? 0) > 0)
      .sort((a, b) => (b.market_value ?? 0) - (a.market_value ?? 0))
      .map((h, i) => ({ symbol: h.symbol, pct: (h.market_value ?? 0) / total, color: DONUT_COLORS[i % DONUT_COLORS.length] }))
  }
  const cx = 65, cy = 65, R = 57, r = 35
  const legend = (
    <div className="flex-1 min-w-0">
      {(() => {
        const hasSector = Object.values(analyses).some(a => a.sector)
        return (
          <div className="flex gap-1 mb-2 items-center">
            <button onClick={() => setDonutView('stock')} className={`text-xs px-2.5 py-1 rounded-md transition-colors ${donutView === 'stock' ? 'bg-gray-700 text-white' : 'text-gray-500 hover:text-gray-300'}`}>แยกตามหุ้น</button>
            <button
              onClick={() => hasSector && setDonutView('sector')}
              className={`text-xs px-2.5 py-1 rounded-md transition-colors ${donutView === 'sector' ? 'bg-gray-700 text-white' : hasSector ? 'text-gray-500 hover:text-gray-300' : 'text-gray-700 cursor-not-allowed'}`}
              title={hasSector ? '' : 'รอผลวิเคราะห์ของหุ้นแต่ละตัวก่อน (ดูที่หน้า คำแนะนำวันนี้)'}
            >แยกตาม sector{!hasSector && ' 🔒'}</button>
          </div>
        )
      })()}
      {donutView === 'sector' && items.every(i => i.symbol === 'ไม่ระบุ') && (
        <p className="text-gray-600 text-xs mb-2">ยังไม่มีผลวิเคราะห์ของหุ้นแต่ละตัว จึงยังไม่แสดง sector (วิเคราะห์ใหม่ได้ที่หน้า คำแนะนำวันนี้)</p>
      )}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
        {items.map(p => (
          <div key={p.symbol} className="flex items-center gap-1.5 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
            <span className="text-gray-300 text-xs font-medium truncate">{p.symbol}</span>
            <span className="text-gray-500 text-xs ml-auto shrink-0">{(p.pct * 100).toFixed(1)}%</span>
          </div>
        ))}
      </div>
    </div>
  )
  // กรณีหุ้นตัวเดียว → วาด circle แทน arc (arc start=end จะ degenerate)
  if (items.length === 1) {
    return (
      <div className="flex items-center gap-5">
        <svg width="130" height="130" className="shrink-0">
          <circle cx={cx} cy={cy} r={R} fill={items[0].color} opacity={0.9} />
          <circle cx={cx} cy={cy} r={r} fill="#030712" />
        </svg>
        {legend}
      </div>
    )
  }
  let angle = 0
  const paths = items.map(item => {
    // ป้องกัน arc degenerate: ถ้า pct ≥ 1 ให้ clamp ไว้ที่ 0.9999
    const safePct = Math.min(item.pct, 0.9999)
    const s = angle, e = angle + safePct * 2 * Math.PI
    angle = e
    const px = (a: number, rad: number) => cx + rad * Math.cos(a - Math.PI / 2)
    const py = (a: number, rad: number) => cy + rad * Math.sin(a - Math.PI / 2)
    const lg = safePct > 0.5 ? 1 : 0
    const d = `M${px(s,R)},${py(s,R)} A${R},${R} 0 ${lg},1 ${px(e,R)},${py(e,R)} L${px(e,r)},${py(e,r)} A${r},${r} 0 ${lg},0 ${px(s,r)},${py(s,r)} Z`
    return { ...item, d }
  })
  return (
    <div className="flex flex-col sm:flex-row items-center gap-4 sm:gap-5">
      <svg width="130" height="130" className="shrink-0">
        {paths.map(p => <path key={p.symbol} d={p.d} fill={p.color} opacity={0.9} />)}
      </svg>
      {legend}
    </div>
  )
}

interface TrackRecordData {
  days: number
  overall: { total: number; correct: number; winRatePct: number | null }
  bySymbol: { symbol: string; total: number; correct: number; winRatePct: number }[]
  rows?: TrackRecordSignal[]
  guardOverrides?: { traced: number; overridden: number; byGuard: Record<string, number> } | null
}

// การ์ด Track Record — เทียบสัญญาณ AI ที่เคยแนะนำ vs ราคาจริงที่เกิดขึ้นภายหลัง (win rate %)
function TrackRecordCard() {
  const [days, setDays] = useState<7 | 30>(7)
  const [data, setData] = useState<TrackRecordData | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError(false)
    // v1.46.0: ผลที่คร่อมวันแตกพาร์ต้องเทียบราคาในหน่วยเดียวกัน ไม่อย่างนั้น AI จะถูกนับว่าผิด
    Promise.all([
      fetch(`/api/track-record?days=${days}`)
        .then(r => requireOk(r, 'โหลด Track Record ไม่สำเร็จ'))
        .then(r => r.json()),
      fetchRecordedSplits(),
    ])
      .then(([d, splits]) => { if (!cancelled) setData(adjustTrackRecordSummary(d, splits)) })
      .catch(() => {
        if (!cancelled) {
          setData(null)
          setLoadError(true)
        }
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [days])

  // v1.45.0: ตัวเลขหลักนับเฉพาะสัญญาณซื้อ/ขาย; “ถือ” ใช้เกณฑ์คนละแบบ จึงแยกบรรทัด
  const signals = splitTrackRecord(data?.rows ?? [])
  const winRate = signals.trades.pct
  const winColor = winRate === null ? 'text-gray-400' : winRate >= 60 ? 'text-green-400' : winRate >= 40 ? 'text-yellow-400' : 'text-red-400'

  return (
    <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-4">
      <div className="flex items-center justify-between mb-3">
        <p className="text-gray-400 text-xs uppercase tracking-wider font-semibold">🎯 Track Record AI</p>
        <div className="flex gap-1">
          <button onClick={() => setDays(7)} className={`text-xs px-2.5 py-1 rounded-md transition-colors ${days === 7 ? 'bg-gray-700 text-white' : 'text-gray-500 hover:text-gray-300'}`}>7 วัน</button>
          <button onClick={() => setDays(30)} className={`text-xs px-2.5 py-1 rounded-md transition-colors ${days === 30 ? 'bg-gray-700 text-white' : 'text-gray-500 hover:text-gray-300'}`}>30 วัน</button>
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-16 w-full" label="กำลังโหลด Track Record" />
      ) : loadError ? (
        <p className="text-red-400 text-sm">โหลด Track Record ไม่สำเร็จ — ข้อมูลเดิมไม่ได้ถูกลบ กรุณาลองใหม่ภายหลัง</p>
      ) : !data || data.overall.total === 0 ? (
        <p className="text-gray-600 text-sm">
          ยังไม่มีข้อมูลย้อนหลังพอ ({days} วัน) — Track Record ใช้รอบ Post-close ราว 13:00–15:00 น. ของวันทำการตลาดสหรัฐ (หลังตลาดปิด) เป็น baseline และเก็บข้อมูลสะสมไปเรื่อยๆ
        </p>
      ) : (
        <>
          <div className="flex items-center gap-2 mb-3">
            {winRate !== null && <CircularProgress value={winRate} colorClassName={winColor} />}
            {winRate !== null && <span className={`text-2xl font-bold ${winColor}`}>{winRate}%</span>}
            <span className="text-gray-500 text-xs">
              {winRate === null ? 'ยังไม่มีสัญญาณซื้อ/ขายที่ครบเวลาวัดผล' : `ความแม่นยำของสัญญาณซื้อ/ขาย (ถูก ${signals.trades.correct} จาก ${signals.trades.total} ครั้ง)`}
            </span>
          </div>
          <div className="mb-3 space-y-1 text-xs text-gray-400" data-testid="track-record-by-action">
            {signals.trades.total > 0 && signals.trades.total < MIN_SIGNALS_FOR_CONCLUSION && <p className="text-amber-300">⚠️ มีสัญญาณซื้อ/ขายแค่ {signals.trades.total} ครั้ง ยังน้อยเกินกว่าจะสรุปได้</p>}
            <p>ซื้อ: ถูก {signals.buy.correct} จาก {signals.buy.total} ครั้ง · ขาย: ถูก {signals.sell.correct} จาก {signals.sell.total} ครั้ง · ถือ: ถูก {signals.hold.correct} จาก {signals.hold.total} ครั้ง{signals.hold.pct !== null && ` (${signals.hold.pct}%)`}</p>
            <p className="text-gray-500">เกณฑ์ (เทียบราคาหลังวิเคราะห์ราว {days} วัน): ซื้อถูก = ราคาสูงขึ้น · ขายถูก = ราคาต่ำลง · ถือถูก = ราคาขยับไม่เกิน ±5% (คนละเกณฑ์ จึงไม่รวมในตัวเลขใหญ่) · ไม่ใช่ผลกำไรจริง</p>
          </div>
          <p className="mb-2 text-xs text-gray-500">แยกตามหุ้น (รวมซื้อ ขาย และถือ)</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {data.bySymbol.map(s => {
              const c = s.winRatePct >= 60 ? 'text-green-400' : s.winRatePct >= 40 ? 'text-yellow-400' : 'text-red-400'
              const symbolRows = (data.rows ?? []).filter(row => row.symbol === s.symbol)
              const holds = scoreSignals(symbolRows.filter(row => row.action === 'HOLD'))
              return (
                <div key={s.symbol} className="flex items-center justify-between gap-2 rounded-lg bg-gray-950/50 border border-gray-800 px-3 py-2">
                  <div>
                    <p className="text-gray-300 text-xs font-semibold">{s.symbol}</p>
                    <p className={`text-sm font-bold ${c}`}>{s.winRatePct}%</p>
                    <p className="text-gray-500 text-[10px]">ซื้อ/ขาย {s.correct - holds.correct}/{s.total - holds.total} · ถือ {holds.correct}/{holds.total}</p>
                  </div>
                  <CircularProgress value={s.winRatePct} colorClassName={c} sizeClassName="h-8 w-8" />
                </div>
              )
            })}
          </div>
        </>
      )}
      {!loading && !loadError && data?.guardOverrides && data.guardOverrides.traced > 0 && (
        <div className="mt-3 rounded-lg border border-gray-800 bg-gray-950/50 px-3 py-2 text-xs text-gray-400" data-testid="track-record-guard-overrides">
          <p>
            🤖 AI เสนอ vs ระบบสั่ง (ผลวิเคราะห์ {days} วันล่าสุด): ระบบเปลี่ยนคำแนะนำของ AI {data.guardOverrides.overridden} จาก {data.guardOverrides.traced} ผล
          </p>
          {Object.entries(data.guardOverrides.byGuard).length > 0 && (
            <p className="mt-1 text-gray-500">
              {Object.entries(data.guardOverrides.byGuard)
                .sort((a, b) => b[1] - a[1])
                .map(([guard, count]) => `${DECISION_GUARD_LABEL[guard] ?? guard} ${count} ครั้ง`)
                .join(' · ')}
            </p>
          )}
          <p className="mt-1 text-gray-600">นับเฉพาะผลรอบหลังตลาดปิดตั้งแต่ v1.41.48 ที่บันทึกที่มาของคำแนะนำ · เป็นคนละชุดกับ % ความแม่นยำด้านบน (ซึ่งเทียบราคาหลังวิเคราะห์ {days} วัน)</p>
        </div>
      )}
    </div>
  )
}

function DCACalculator({ holding }: { holding: HoldingWithPrice }) {
  const [addAmt, setAddAmt] = useState('')
  const add = parseFloat(addAmt) || 0
  const price = holding.current_price ?? 0
  const addShares = add > 0 && price > 0 ? add / price : 0
  const newTotal = holding.shares + addShares
  const oldCost = holding.cost_basis ?? 0
  const newCost = newTotal > 0 ? (holding.shares * oldCost + add) / newTotal : oldCost
  const diff = oldCost > 0 ? ((newCost - oldCost) / oldCost * 100) : 0
  return (
    <div className="rounded-lg border border-gray-700 bg-gray-950/60 p-3">
      <p className="text-xs font-semibold text-gray-300 mb-2">🧮 คำนวณ DCA — ถ้าซื้อเพิ่ม</p>
      <div className="flex gap-2 mb-3">
        <span className="text-gray-500 text-sm self-center">$</span>
        <input type="number" value={addAmt} onChange={e => setAddAmt(e.target.value)}
          placeholder="จำนวนเงินที่จะซื้อเพิ่ม" min="0"
          className="flex-1 bg-gray-800 border border-gray-700 rounded px-2.5 py-1.5 text-sm text-white focus:outline-none focus:border-blue-500" />
      </div>
      {add > 0 && price > 0 ? (
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="bg-gray-800/60 rounded-lg p-2.5 text-center">
            <p className="text-gray-500 mb-1">ต้นทุนใหม่/หุ้น</p>
            <p className="text-white font-bold text-sm">${newCost.toFixed(2)}</p>
            <p className={`mt-0.5 text-xs ${diff < 0 ? 'text-green-400' : diff > 0 ? 'text-red-400' : 'text-gray-500'}`}>
              {diff < 0 ? `↓${Math.abs(diff).toFixed(1)}%` : diff > 0 ? `↑${diff.toFixed(1)}%` : '±0%'}
            </p>
          </div>
          <div className="bg-gray-800/60 rounded-lg p-2.5 text-center">
            <p className="text-gray-500 mb-1">หุ้นทั้งหมด</p>
            <p className="text-white font-bold text-sm">{newTotal.toFixed(3)}</p>
            <p className="text-gray-500 mt-0.5 text-xs">+{addShares.toFixed(3)}</p>
          </div>
          <div className="bg-gray-800/60 rounded-lg p-2.5 text-center">
            <p className="text-gray-500 mb-1">ต้นทุนรวม</p>
            <p className="text-white font-bold text-sm">${(holding.shares * oldCost + add).toFixed(0)}</p>
            <p className="text-gray-500 mt-0.5 text-xs">+${add.toFixed(0)}</p>
          </div>
        </div>
      ) : (
        <p className="text-gray-600 text-xs text-center py-1">ใส่จำนวนเงินเพื่อดูผลการคำนวณ</p>
      )}
    </div>
  )
}

export default function PortfolioDashboard({ holdings: initialHoldings }: Props) {
  const [holdings, setHoldings] = useState<HoldingWithPrice[]>(initialHoldings)
  const [analyses, setAnalyses] = useState<Record<string, DetailedAnalysisResult>>({})
  // v1.41.48: วันที่ของผลวิเคราะห์ล่าสุดต่อหุ้น และสถานะโหลดไม่สำเร็จ เพื่อไม่ให้ผลเก่าแสดงเงียบๆ
  const [analysisDates, setAnalysisDates] = useState<Record<string, string>>({})
  const [analysisLoadFailed, setAnalysisLoadFailed] = useState(false)
  const [latestDailyAnalysisDate, setLatestDailyAnalysisDate] = useState<string | null>(null)
  // v1.46.0: หุ้นที่พักคำแนะนำไว้เพราะแตกพาร์
  const [splitPauses, setSplitPauses] = useState<Record<string, SplitPauseKind>>({})
  const [splitCheckFailed, setSplitCheckFailed] = useState(false)
  const [splitInfo, setSplitInfo] = useState<{ unchecked: string[]; unusual: string[] }>({ unchecked: [], unusual: [] })
  const [latestDailyCronRun, setLatestDailyCronRun] = useState<{ run_date: string; status: string; processed: number; failed: number; rate_limited: number } | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [modalHolding, setModalHolding] = useState<HoldingWithPrice | null | undefined>(undefined)
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)
  // v1.41.73: สกุลเงินและเรท USD/THB ใช้ร่วมกันทุกหน้า (ปุ่มใน Header) การคำนวณยังเป็น USD แล้วแปลงตอนแสดงผล
  const { currency, exchangeRate, exchangeRateSource } = useCurrency()
  const [viewMode, setViewMode] = useState<'desktop' | 'mobile'>('desktop')
  const [cashBalanceUSD, setCashBalanceUSD] = useState(0)
  const [dimeBalanceUSD, setDimeBalanceUSD] = useState(0)
  const [initialCapital, setInitialCapital] = useState(0)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [athBySymbol, setAthBySymbol] = useState<Record<string, AthSnapshot>>({})
  const [importantSupportBySymbol, setImportantSupportBySymbol] = useState<Record<string, ImportantSupportSnapshot>>({})

  const [dimeUpdatedAt, setDimeUpdatedAt] = useState<string | null>(null)
  const [capitalUpdatedAt, setCapitalUpdatedAt] = useState<string | null>(null)
  const [editingCash, setEditingCash] = useState(false)
  const [editingDime, setEditingDime] = useState(false)
  const [editingCapital, setEditingCapital] = useState(false)
  const [cashInput, setCashInput] = useState('0')
  const [dimeInput, setDimeInput] = useState('0')
  const [capitalInput, setCapitalInput] = useState('0')
  // v1.41.62: true เมื่อติดตั้งประวัติเติมทุนแล้ว → ทุนแก้ผ่านประวัติเท่านั้น
  const [capitalLedger, setCapitalLedger] = useState(false)
  // v1.41.65: 'deposit' = เปิดฟอร์มเติมทุนทันที, 'history' = เปิดรายการประวัติ
  const [capitalPanel, setCapitalPanel] = useState<null | 'history' | 'deposit'>(null)
  const [news, setNews] = useState<NewsItem[]>([])
  const [newsLoading, setNewsLoading] = useState(false)
  const [lastUpdate, setLastUpdate] = useState<string | null>(null)
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null)
  const [expandedAnalysisSymbol, setExpandedAnalysisSymbol] = useState<string | null>(null)
  const [inactiveWarn, setInactiveWarn] = useState(false)
  // v1.41.40: default order is biggest position (market value) first; clicking a column header still changes it
  const [sortField, setSortField] = useState<string | null>('market_value')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const router = useRouter()
  const holdingSymbolsKey = useMemo(
    () => holdings.map(h => h.symbol.toUpperCase()).sort().join(','),
    [holdings],
  )

  // Auto-logout หลัง 30 นาที ไม่มีการใช้งาน
  useEffect(() => {
    const TIMEOUT = AUTO_LOGOUT_MS
    const WARN    = AUTO_LOGOUT_WARN_MS
    let logoutTimer: ReturnType<typeof setTimeout>
    let warnTimer:   ReturnType<typeof setTimeout>

    function reset() {
      setInactiveWarn(false)
      clearTimeout(logoutTimer)
      clearTimeout(warnTimer)
      warnTimer   = setTimeout(() => setInactiveWarn(true), WARN)
      logoutTimer = setTimeout(async () => {
        // PIN Lock: auto-logout จาก inactivity ต้องลบ PIN session ด้วยเหมือนปุ่ม "ออกจากระบบ" ปกติ
        try { await fetch('/api/pin/lock', { method: 'POST' }) } catch { /* best-effort */ }
        forgetTabUnlock()
        const supabase = createClient()
        await supabase.auth.signOut()
        router.push('/login')
      }, TIMEOUT)
    }

    const events = ['mousemove','keydown','mousedown','touchstart','scroll']
    events.forEach(e => window.addEventListener(e, reset, { passive: true }))
    reset()

    return () => {
      clearTimeout(logoutTimer)
      clearTimeout(warnTimer)
      events.forEach(e => window.removeEventListener(e, reset))
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!holdingSymbolsKey) {
      setAthBySymbol({})
      setImportantSupportBySymbol({})
      return
    }
    let cancelled = false
    fetch(`/api/ath?symbols=${encodeURIComponent(holdingSymbolsKey)}`, { cache: 'no-store' })
      .then(r => requireOk(r, 'โหลด All-Time High ไม่สำเร็จ'))
      .then(r => r.json())
      .then((data: { items?: Record<string, AthSnapshot> }) => {
        if (!cancelled) setAthBySymbol(data.items ?? {})
      })
      .catch(() => {
        if (!cancelled) setAthBySymbol({})
      })
    return () => { cancelled = true }
  }, [holdingSymbolsKey])

  useEffect(() => {
    if (!holdingSymbolsKey) return
    let cancelled = false
    fetch(`/api/important-support?symbols=${encodeURIComponent(holdingSymbolsKey)}`, { cache: 'no-store' })
      .then(r => requireOk(r, 'โหลดแนวรับสำคัญไม่สำเร็จ'))
      .then(r => r.json())
      .then((data: { items?: Record<string, ImportantSupportSnapshot> }) => {
        if (!cancelled) setImportantSupportBySymbol(data.items ?? {})
      })
      .catch(() => {
        if (!cancelled) setImportantSupportBySymbol({})
      })
    return () => { cancelled = true }
  }, [holdingSymbolsKey])

  // Auto-detect ขนาดจอตอนเปิดหน้าเว็บครั้งแรก — จอมือถือ (< 768px) จะสลับไปโหมด Card Layout ให้อัตโนมัติ
  // ทำแค่ครั้งเดียวตอน mount เท่านั้น (ไม่ผูกกับ resize event) เพื่อไม่ไปแย่งค่าที่ user เลือกเองภายหลังด้วยปุ่ม 💻/📱
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setViewMode('mobile')
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    fetch('/api/user-settings')
      .then(r => requireOk(r, 'โหลดข้อมูลเงินไม่สำเร็จ'))
      .then(r => r.json())
      .then(d => {
        if (cancelled) return
        const usd = d.cash_balance ?? 0
        setCashBalanceUSD(usd)
        setCashInput(currency === 'thb' ? String(Math.round(usd * exchangeRate)) : String(usd))

        const dime = d.dime_balance ?? 0
        setDimeBalanceUSD(dime)
        setDimeInput(currency === 'thb' ? String(Math.round(dime * exchangeRate)) : String(dime))

        const cap = d.initial_capital ?? 0
        setInitialCapital(cap)
        setCapitalInput(currency === 'thb' ? String(Math.round(cap * exchangeRate)) : String(cap))

        setDimeUpdatedAt(d.dime_updated_at ?? null)
        setCapitalUpdatedAt(d.capital_updated_at ?? null)
        setCapitalLedger(d.capital_ledger === true)
        setSettingsLoaded(true)
      })
      .catch(() => { if (!cancelled) setSettingsLoaded(false) })
    return () => { cancelled = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!holdings.length) return
    setNewsLoading(true)
    fetch(`/api/news?symbols=${holdings.map(h => h.symbol).join(',')}`)
      .then(r => r.json()).then(d => setNews(d.news ?? [])).catch(() => {})
      .finally(() => setNewsLoading(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // โหลดผลล่าสุด: Post-close ~13:00–15:00 ICT (เลื่อนไปหลังเที่ยงคืน ET ใน v1.41.57) หรือ Pre-market trigger update ที่ใหม่กว่า — โชว์ทันทีไม่ต้องกดเอง
  useEffect(() => {
    // v1.46.0: รอผลตรวจการแตกพาร์ก่อนแสดงคำแนะนำ ตัวที่ยังไม่ยืนยันจะไม่ถูกแสดงแม้ชั่วครู่
    Promise.all([fetch('/api/daily-analyses/today').then(r => {
      if (!r.ok) throw new Error(`daily analyses ${r.status}`)
      return r.json()
    }), fetchSplitState()]).then(([payload, splits]) => {
      const d = { ...payload, ...withoutPausedAnalyses(payload.analyses ?? {}, payload.analysisDates ?? {}, payload.heldSymbols ?? [], splits ?? NO_SPLIT_STATE) }
      setAnalysisLoadFailed(false)
      setSplitCheckFailed(splits === null)
      if (d.analysisDates && typeof d.analysisDates === 'object') setAnalysisDates(prev => ({ ...d.analysisDates, ...prev })) // วันที่ของผลที่กดวิเคราะห์เองระหว่าง session ทับเหมือน analyses
      if (typeof d.latestDailyAnalysisDate === 'string') setLatestDailyAnalysisDate(d.latestDailyAnalysisDate)
      setSplitPauses(d.splitPauses)
      setSplitInfo({ unchecked: d.splitUnchecked, unusual: d.splitUnusual })
      if (d.latestDailyCronRun && typeof d.latestDailyCronRun === 'object' && typeof d.latestDailyCronRun.status === 'string') setLatestDailyCronRun(d.latestDailyCronRun)
      if (d.analyses && Object.keys(d.analyses).length) {
        setAnalyses(prev => ({ ...d.analyses, ...prev })) // ผลที่กดวิเคราะห์เองระหว่าง session สดกว่า ให้ทับ cron
      }
    }).catch(() => setAnalysisLoadFailed(true))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // หุ้นที่ผลที่แสดงอยู่เก่ากว่ารอบ cron รายวันล่าสุดที่หุ้นตัวอื่นมี = รอบล่าสุดอาจวิเคราะห์ตัวนั้นไม่สำเร็จ
  // เกณฑ์ใช้วันที่ของ cron รายวันเท่านั้น (ผล premarket/วิเคราะห์เองที่ใหม่กว่าไม่ทำให้ตัวอื่นถูกเตือน) และไม่ใช้ปฏิทินตลาด จึงไม่เตือนผิดวันหยุด
  // v1.41.49: นับเฉพาะหุ้นที่ยังถืออยู่ (หุ้นที่ขายระหว่าง session ไม่ค้างในแบนเนอร์) และบอกหุ้นที่ถืออยู่แต่ยังไม่มีผลเลย
  const latestAnalysisDate = latestDailyAnalysisDate
  // หุ้นที่ shares = 0 ไม่ถูกวิเคราะห์โดย cron/route (กรอง shares > 0) จึงไม่นับ
  const heldAnalysisSymbols = new Set(holdings.filter(h => Number(h.shares) > 0).map(h => h.symbol.toUpperCase()))
  const staleAnalysisSymbols = latestAnalysisDate
    ? Object.entries(analysisDates).filter(([symbol, date]) => heldAnalysisSymbols.has(symbol.toUpperCase()) && date && date < latestAnalysisDate).map(([symbol]) => symbol).sort()
    : []
  const missingAnalysisSymbols = latestAnalysisDate
    ? [...heldAnalysisSymbols].filter(symbol => !splitPauses[symbol] && !Object.keys(analysisDates).some(s => s.toUpperCase() === symbol)).sort()
    : []

  // sync cashInput เมื่อเปลี่ยน currency
  useEffect(() => {
    if (!editingCash && settingsLoaded) {
      setCashInput(currency === 'thb'
        ? String(Math.round(cashBalanceUSD * exchangeRate))
        : String(cashBalanceUSD))
    }
  }, [currency, exchangeRate, settingsLoaded]) // eslint-disable-line react-hooks/exhaustive-deps

  function showToast(msg: string, ok = true) {
    setToast({ msg, ok }); setTimeout(() => setToast(null), 3500)
  }

  function canSaveCurrentCurrency(): boolean {
    if (currency !== 'thb') return true
    if (exchangeRateSource === 'live') return true
    showToast('ยังไม่มีอัตรา USD/THB แบบสด — ป้องกันการบันทึกยอดเงินบาทด้วยเรทประมาณ', false)
    return false
  }

  // format ตามสกุลเงิน
  function fmtAmt(n: number | null, dec = 2): string {
    if (n === null || n === undefined) return '—'
    const val = currency === 'thb' ? n * exchangeRate : n
    const sym = currency === 'thb' ? '฿' : '$'
    const abs = Math.abs(val)
    return currency === 'thb'
      ? sym + Math.round(abs).toLocaleString('th-TH')
      : sym + abs.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })
  }
  function fmtPnl(n: number | null): string {
    if (n === null) return '—'
    const val = currency === 'thb' ? n * exchangeRate : n
    const sym = currency === 'thb' ? '฿' : '$'
    const abs = Math.abs(val)
    const sign = val >= 0 ? '+' : '-'
    return currency === 'thb'
      ? sign + sym + Math.round(abs).toLocaleString('th-TH')
      : sign + sym + abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  }

  // Summary
  const totalCost   = holdings.reduce((s, h) => s + (h.total_cost   ?? 0), 0)
  const totalValue  = holdings.reduce((s, h) => s + (h.market_value ?? 0), 0)
  const totalPnl    = totalValue - totalCost
  const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0
  const winners = holdings.filter(h => (h.pnl ?? 0) > 0).length
  const losers  = holdings.filter(h => (h.pnl ?? 0) < 0).length
  const winPct  = holdings.length > 0 ? (winners / holdings.length) * 100 : 0
  // v1.41.65: เงินสดของพอร์ต = เงินสด Dime อย่างเดียว (สูตรเดียวกับ Risk/Performance); เงินในธนาคารอยู่นอกพอร์ต
  const cashRatioPct = settingsLoaded && (totalValue + dimeBalanceUSD) > 0
    ? ((dimeBalanceUSD / (totalValue + dimeBalanceUSD)) * 100).toFixed(1)
    : '—'

  // Refresh prices + metrics + exchange rate
  async function handleRefresh() {
    setRefreshing(true)
    try {
      await refreshExchangeRate()
      const symbols = holdings.map(h => h.symbol).join(',')
      const res = await fetch(`/api/prices?symbols=${symbols}`)
      await requireOk(res, 'รีเฟรชราคาไม่สำเร็จ')
      const { prices, metrics } = await res.json()

      setHoldings(prev => prev.map(h => {
        const cp = prices[h.symbol] ?? h.current_price
        const mv = cp !== null ? cp * h.shares : null
        const tc = h.cost_basis !== null ? h.cost_basis * h.shares : null
        const pnl = mv !== null && tc !== null ? mv - tc : null
        const pnl_pct = pnl !== null && tc !== null && tc > 0 ? (pnl / tc) * 100 : null
        const m = metrics?.[h.symbol] ?? {}
        return { ...h, current_price: cp, market_value: mv, total_cost: tc, pnl, pnl_pct,
          dayChange: m.dayChange !== undefined ? m.dayChange : h.dayChange,
          pe: m.pe !== undefined ? m.pe : h.pe, peKind: m.peKind !== undefined ? m.peKind : h.peKind, week52High: m.week52High !== undefined ? m.week52High : h.week52High, week52Low: m.week52Low !== undefined ? m.week52Low : h.week52Low }
      }))
      setLastUpdate(new Date().toISOString())
    } catch {
      showToast('รีเฟรชราคาไม่สำเร็จ', false)
    } finally {
      setRefreshing(false)
    }
  }

  // Save cash — แปลง input → USD ก่อนบันทึก
  async function handleSaveCash() {
    if (!settingsLoaded || !canSaveCurrentCurrency()) return
    const inputVal = parseFloat(cashInput) || 0
    const usdVal = currency === 'thb' ? inputVal / exchangeRate : inputVal
    try {
      const res = await fetch('/api/user-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cash_balance: usdVal }),
      })
      await requireOk(res, 'บันทึกข้อมูลเงินไม่สำเร็จ')
      setCashBalanceUSD(usdVal)
      setEditingCash(false)
      showToast('บันทึกเงินในธนาคารแล้ว')
    } catch {
      showToast('บันทึกไม่สำเร็จ', false)
    }
  }

  async function handleSaveDime() {
    if (!settingsLoaded || !canSaveCurrentCurrency()) return
    const inputVal = parseFloat(dimeInput) || 0
    const usdVal = currency === 'thb' ? inputVal / exchangeRate : inputVal
    try {
      const res = await fetch('/api/user-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dime_balance: usdVal }) })
      await requireOk(res, 'บันทึกข้อมูลเงินไม่สำเร็จ')
      setDimeBalanceUSD(usdVal); setDimeUpdatedAt(new Date().toISOString()); setEditingDime(false); showToast('บันทึกเงินใน Dime แล้ว')
    } catch { showToast('บันทึกไม่สำเร็จ', false) }
  }

  async function handleSaveCapital() {
    if (!settingsLoaded || !canSaveCurrentCurrency()) return
    const inputVal = parseFloat(capitalInput) || 0
    const usdVal = currency === 'thb' ? inputVal / exchangeRate : inputVal
    try {
      const res = await fetch('/api/user-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ initial_capital: usdVal }) })
      await requireOk(res, 'บันทึกข้อมูลเงินไม่สำเร็จ')
      setInitialCapital(usdVal); setCapitalUpdatedAt(new Date().toISOString()); setEditingCapital(false); showToast('บันทึกเงินต้นจริงแล้ว')
    } catch { showToast('บันทึกไม่สำเร็จ', false) }
  }

  const handleSave = useCallback(async (data: HoldingFormData, id?: string) => {
    const payload = {
      symbol: data.symbol.toUpperCase().trim(),
      shares: data.shares ? Number(data.shares) : 0,
      cost_basis: data.cost_basis ? Number(data.cost_basis) : null,
      notes: data.notes || null,
    }
    let res: Response
    if (id) {
      res = await fetch(`/api/holdings/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    } else {
      res = await fetch('/api/holdings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    }
    // v1.8.2: อ่าน response body ครั้งเดียว ใช้ได้ทั้ง error message และ (กรณี POST) UUID จริงของ holding ใหม่
    const resBody = await res.json().catch(() => ({} as any))
    if (!res.ok) { throw new Error(resBody?.error ?? 'บันทึกไม่สำเร็จ') }
    showToast(id ? `อัปเดต ${payload.symbol} แล้ว` : `เพิ่ม ${payload.symbol} แล้ว`)
    // ไม่เรียก router.refresh() ซ้ำ — อัปเดต local state ด้านล่างเป็น optimistic UI ที่สมบูรณ์แล้ว
    // (เดิมเรียกทั้งคู่ซึ่งซ้ำซ้อน ทำให้ fetch ข้อมูลจาก server สองรอบโดยไม่จำเป็น)
    if (!id) {
      // v1.8.2: แก้บั๊ก ID ปลอม — เดิมใช้ Date.now().toString() ทำให้กดแก้/ลบหุ้นที่เพิ่งเพิ่มทันที
      // (ยังไม่รีเฟรชหน้า) พังเพราะ backend คาด UUID จริง ตอนนี้ใช้ UUID จริงจาก response ของ POST แทน
      const realId: string | undefined = resBody?.holding?.id
      let prices: Record<string, number> = {}
      let metrics: Record<string, any> = {}
      try {
        const priceRes = await fetch(`/api/prices?symbols=${payload.symbol}`)
        if (priceRes.ok) {
          const priceBody = await priceRes.json()
          prices = priceBody.prices ?? {}
          metrics = priceBody.metrics ?? {}
        }
      } catch {
        // holding บันทึก DB สำเร็จแล้ว; provider ราคาเสียไม่ควรเปลี่ยน save success เป็น error
      }
      const cp = prices[payload.symbol] ?? null
      const mv = cp !== null ? cp * payload.shares : null
      const tc = payload.cost_basis != null ? payload.cost_basis * payload.shares : null
      const pnl = mv !== null && tc !== null ? mv - tc : null
      const pnl_pct = pnl !== null && tc !== null && tc > 0 ? (pnl / tc) * 100 : null
      setHoldings(prev => {
        const exists = prev.find(h => h.symbol === payload.symbol)
        const nm = metrics?.[payload.symbol] ?? {}
        if (exists) return prev.map(h => h.symbol === payload.symbol ? { ...h, ...payload, cost_basis: payload.cost_basis ?? null, current_price: cp, market_value: mv, total_cost: tc, pnl, pnl_pct, dayChange: nm.dayChange ?? null, pe: nm.pe ?? null, peKind: nm.peKind ?? null, week52High: nm.week52High ?? null, week52Low: nm.week52Low ?? null } : h)
        return [...prev, { id: realId ?? Date.now().toString(), user_id: '', symbol: payload.symbol, shares: payload.shares, cost_basis: payload.cost_basis ?? null, notes: payload.notes, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), current_price: cp, market_value: mv, total_cost: tc, pnl, pnl_pct, dayChange: nm.dayChange ?? null, pe: nm.pe ?? null, peKind: nm.peKind ?? null, week52High: nm.week52High ?? null, week52Low: nm.week52Low ?? null }]
      })
    } else {
      // v1.8.2: แก้บั๊ก market_value ค้างค่าเก่า — เดิมแก้ shares แล้วยังใช้ h.market_value ตัวเก่ามาคำนวณ P&L
      // ทำให้ตัวเลขเพี้ยนจนกว่าจะรีเฟรช ตอนนี้คำนวณ market_value ใหม่จาก current_price x shares ใหม่ทันที
      setHoldings(prev => prev.map(h => {
        if (h.id !== id) return h
        const mv = h.current_price !== null ? h.current_price * payload.shares : null
        const tc = payload.cost_basis != null ? payload.cost_basis * payload.shares : null
        const pnl = mv !== null && tc !== null ? mv - tc : null
        const pnl_pct = pnl !== null && tc !== null && tc > 0 ? (pnl / tc) * 100 : null
        return { ...h, shares: payload.shares, cost_basis: payload.cost_basis ?? null, notes: payload.notes, market_value: mv, total_cost: tc, pnl, pnl_pct }
      }))
    }
  }, [])

  const handleDelete = useCallback(async (id: string) => {
    const res = await fetch(`/api/holdings/${id}`, { method: 'DELETE' })
    if (!res.ok) { const err = await res.json(); throw new Error(err.error ?? 'ลบไม่สำเร็จ') }
    setHoldings(prev => prev.filter(h => h.id !== id))
    showToast('ลบหุ้นแล้ว')
  }, [])

  // Analysis card — compact hierarchy: summary first, secondary evidence collapsed by default.
  function AnalysisCard({ analysis }: { analysis: DetailedAnalysisResult }) {
    const action = analysis.recommendation.action
    const t = analysis.technical
    const staleBarNoticeText = staleBarNotice(t)

    if (analysis.error) {
      return (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-200">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="font-bold">⚠️ วิเคราะห์ไม่สำเร็จ</span>
            <button onClick={() => setExpandedAnalysisSymbol(null)} className="text-xs opacity-60 hover:opacity-100">ยุบ</button>
          </div>
          <p className="text-xs leading-relaxed opacity-90">{analysis.summary}</p>
          <Link href="/daily-actions" className="mt-3 inline-block rounded-md bg-amber-500/20 px-3 py-1.5 text-xs font-medium hover:bg-amber-500/30">
            ไปหน้า คำแนะนำวันนี้ เพื่อวิเคราะห์ใหม่
          </Link>
        </div>
      )
    }

    const techChips: Array<{ label: string; value: string }> = [
      t.trend !== 'UNKNOWN' ? { label: 'แนวโน้ม', value: t.trend === 'UPTREND' ? '📈 ขาขึ้น' : t.trend === 'DOWNTREND' ? '📉 ขาลง' : '➖ Sideways' } : null,
      t.ema50 != null ? { label: 'EMA50', value: `$${t.ema50}` } : null,
      t.ema100 != null ? { label: 'EMA100', value: `$${t.ema100}` } : null,
      t.ema200 != null ? { label: 'EMA200', value: `$${t.ema200}` } : null,
      t.rsi14 != null ? { label: 'RSI Day', value: `${t.rsi14}` } : null,
      t.weeklyRsi14 != null ? { label: 'RSI Week', value: `${t.weeklyRsi14}` } : null,
      t.macd.histogram != null ? { label: 'MACD', value: `${t.macd.histogram}` } : null,
      t.bollinger.upper != null ? { label: 'BB', value: `$${t.bollinger.upper} / $${t.bollinger.lower}` } : null,
      t.support != null ? { label: 'แนวรับ', value: `$${t.support}` } : null,
      t.resistance != null ? { label: 'แนวต้าน', value: `$${t.resistance}` } : null,
      t.volumeRatio != null ? { label: 'Volume', value: `${t.volumeRatio}x${t.volumeRatio > 1.5 ? ' 🔥' : ''}` } : null,
    ].filter((x): x is { label: string; value: string } => x !== null)

    const earningsInDays = earningsWithinBlock(analysis)
    const buyPaused = isBuyPausedForEarnings(analysis)
    const MODEL_LABELS: Record<string, string> = {
      'openai/gpt-oss-120b': 'GPT-OSS 120B',
      'openai/gpt-oss-20b': 'GPT-OSS 20B',
    }
    const modelLabel = analysis.usedModel ? (MODEL_LABELS[analysis.usedModel] ?? analysis.usedModel) : null
    // key numbers shown right under the summary; they come from data the panel already has, nothing is generated
    const usedNewsCount = analysis.usedNews?.length ?? 0
    const dataBasisNews = usedNewsCount > 0 ? `ข่าว ${usedNewsCount} ชิ้น` : 'ไม่ได้รับข่าวล่าสุด (อาจดึงไม่สำเร็จ ไม่ได้แปลว่าไม่มีข่าว)'
    // v1.41.48: แสดงเฉพาะเมื่อ guard เปลี่ยน action จริง (ผลเก่าที่ไม่มี trace ไม่แสดง)
    const decisionSteps = analysis.decisionTrace?.steps ?? []
    const isPremarketPrice = typeof analysis.priceSource === 'string' && /pre-?market/i.test(analysis.priceSource)
    const keyFacts: Array<{ label: string; value: string }> = [
      typeof analysis.usedPrice === 'number' ? { label: isPremarketPrice ? 'ราคาก่อนตลาดเปิด' : 'ราคาที่ใช้วิเคราะห์', value: `$${analysis.usedPrice.toFixed(2)}` } : null,
      t.support != null ? { label: 'แนวรับ', value: `$${t.support}` } : null,
      t.resistance != null ? { label: 'แนวต้าน', value: `$${t.resistance}` } : null,
    ].filter((x): x is { label: string; value: string } => x !== null)

    return (
      <div className="rounded-xl border border-gray-800 bg-gray-950/80 p-4 text-gray-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-semibold ${SIGNAL_STYLE[buyPaused ? 'HOLD' : displayAction(analysis)]}`} data-testid="analysis-action">
              {buyPaused ? EARNINGS_PAUSE_LABEL : SIGNAL_LABEL[displayAction(analysis)]}
            </span>
            {action === 'BUY' && !buyPaused && analysis.sizing?.action === 'BUY' && typeof analysis.sizing.topUpUsd === 'number' && analysis.sizing.topUpUsd > 0 && (
              <span className="inline-flex items-center whitespace-nowrap rounded-md border border-teal-500/30 bg-teal-500/10 px-2 py-0.5 text-[11px] font-semibold text-teal-200" data-testid="analysis-topup-badge">
                💵 ต้องเติม ${analysis.sizing.topUpUsd.toFixed(2)}
              </span>
            )}
            {analysis.analysedAt && (
              <span className="text-[11px] text-gray-500" data-testid="analysis-run-meta">
                {ANALYSIS_MODE_LABEL[analysis.analysisMode ?? 'MANUAL'] ?? 'วิเคราะห์เอง'} · {fmtDateTime(analysis.analysedAt)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button onClick={() => setExpandedAnalysisSymbol(null)} className="rounded-md px-2 py-1 text-xs text-gray-500 hover:bg-gray-900 hover:text-gray-200">ยุบ</button>
          </div>
        </div>

        {analysis.summary && <p className="mt-3 text-sm font-medium leading-relaxed text-gray-100">{analysis.summary}</p>}
        {keyFacts.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-400" data-testid="analysis-key-facts">
            {keyFacts.map(k => <span key={k.label}>{k.label}: <span className="font-semibold text-gray-100">{k.value}</span></span>)}
          </div>
        )}
        <p className="mt-1 text-[11px] leading-relaxed text-gray-500" data-testid="analysis-data-basis">
          ข้อมูลที่ AI ได้รับ: ราคา · ตัวชี้วัดเทคนิค · P/E และ 52W (ถ้ามี) · {dataBasisNews} | ไม่ได้รับ: {AI_INPUT_NOT_PROVIDED}
        </p>
        {decisionSteps.length > 0 && analysis.decisionTrace && (
          <p className="mt-2 rounded-md border border-sky-500/20 bg-sky-500/5 px-2.5 py-1.5 text-xs text-sky-200" data-testid="analysis-decision-trace">
            🤖 AI เสนอ: {SIGNAL_LABEL[analysis.decisionTrace.aiProposedAction] ?? analysis.decisionTrace.aiProposedAction} → ระบบสั่งสุทธิ: {SIGNAL_LABEL[action]} เพราะ {decisionSteps.map(step => DECISION_GUARD_LABEL[step.guard] ?? step.guard).join(' แล้ว ')}
          </p>
        )}

        {analysis.analysisMode === 'PREMARKET_TRIGGER' && (
          <div className="mt-3 rounded-lg border border-purple-500/20 bg-purple-500/5 p-3">
            <p className="text-xs font-semibold text-purple-300">🌆 Pre-market Update</p>
            {analysis.baselineAction && <p className="mt-1 text-[11px] text-gray-500">แผนก่อนเปิดตลาด: {SIGNAL_LABEL[analysis.baselineAction] ?? analysis.baselineAction}</p>}
            {analysis.triggerReasons?.length ? <p className="mt-1 text-[11px] text-gray-500">Trigger: {analysis.triggerReasons.join(' · ')}</p> : null}
          </div>
        )}

        {earningsInDays !== null && (
          <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3">
            <p className="text-xs font-semibold text-red-300">🚨 ประกาศงบ{earningsInDays === 0 ? 'วันนี้' : `ในอีก ${earningsInDays} วัน`} ({analysis.earnings!.date}) · ราคาอาจผันผวนสูง{buyPaused && ' · งดซื้อก่อน รอคำแนะนำรอบใหม่'}</p>
          </div>
        )}

        {analysis.earningsStatus === 'unknown' && (
          <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200" data-testid="analysis-earnings-unknown">📅 รอบนี้โหลดวันประกาศงบไม่สำเร็จ ยังไม่รู้ว่าใกล้ประกาศงบหรือไม่ ตรวจก่อนซื้อ</p>
        )}

        {analysis.fundamentalFlags && (
          <div className="mt-3 space-y-2 rounded-lg border border-gray-800 bg-gray-900/60 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-semibold text-gray-300">🏢 งบและราคา 20 วัน</p>
              <FundamentalFlagBadges flags={analysis.fundamentalFlags} />
            </div>
            <FundamentalFlagNote flags={analysis.fundamentalFlags} />
          </div>
        )}

        {(analysis.sector || analysis.business) && (
          <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-gray-500">
            {analysis.sector && <span className="rounded-md border border-gray-800 bg-gray-900/60 px-2 py-1">Sector: <span className="text-gray-300">{analysis.sector}</span></span>}
            {analysis.business && <span className="rounded-md border border-gray-800 bg-gray-900/60 px-2 py-1">Business: <span className="text-gray-300">{analysis.business}</span></span>}
          </div>
        )}

        {staleBarNoticeText && (
          <p role="note" className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200">⚠️ {staleBarNoticeText}</p>
        )}

        {analysis.technicalSummary && (
          <div className="mt-3 rounded-lg border border-gray-800 bg-gray-900/60 p-3">
            <p className="mb-1.5 text-xs font-semibold text-blue-300">📊 ภาพรวมเทคนิคัล</p>
            <p className="text-xs leading-relaxed text-gray-300">{analysis.technicalSummary}</p>
            {techChips.length > 0 && (
              <details className="mt-2">
                <summary className="cursor-pointer text-[11px] font-medium text-gray-500 hover:text-gray-300">ดูตัวเลขเทคนิคทั้งหมด ({techChips.length})</summary>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {techChips.map((c, i) => (
                    <span key={i} className="whitespace-nowrap rounded bg-gray-950/80 px-2 py-0.5 text-[10px] text-gray-400">
                      {c.label}: <span className="font-medium text-gray-200">{c.value}</span>
                    </span>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}

        {((analysis.recommendation.buyConditions && !buyPaused) || analysis.recommendation.sellConditions) && (
          <div className="mt-3 rounded-lg border border-gray-800 bg-gray-900/60 p-3">
            <p className="mb-2 text-xs font-semibold text-gray-300">📌 แผนการเทรด</p>
            {analysis.recommendation.buyConditions && !buyPaused && <p className="text-xs leading-relaxed text-gray-300"><span className="font-medium text-green-400">ซื้อเพิ่ม: </span>{analysis.recommendation.buyConditions}</p>}
            {analysis.recommendation.sellConditions && <p className="mt-1 text-xs leading-relaxed text-gray-300"><span className="font-medium text-red-400">ขาย / Cut Loss: </span>{analysis.recommendation.sellConditions}</p>}
          </div>
        )}

        {(analysis.risksAndOpportunities.caution || analysis.risksAndOpportunities.opportunity || analysis.risks.length > 0) && (
          <div className="mt-3 rounded-lg border border-gray-800 bg-gray-900/60 p-3" data-testid="analysis-watch-card">
            <p className="mb-2 text-xs font-semibold text-gray-300">👀 สิ่งที่ต้องจับตา</p>
            <div className="space-y-2">
              {analysis.risksAndOpportunities.caution && <p className="text-xs leading-relaxed text-gray-300"><span className="font-medium text-orange-300">⚠️ ข้อควรระวัง: </span>{analysis.risksAndOpportunities.caution}</p>}
              {analysis.risksAndOpportunities.opportunity && <p className="text-xs leading-relaxed text-gray-300"><span className="font-medium text-green-300">🌱 โอกาส: </span>{analysis.risksAndOpportunities.opportunity}</p>}
              {analysis.risks.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-red-300">🚩 ความเสี่ยงหลัก</p>
                  <ul className="mt-1 space-y-1">
                    {analysis.risks.map((r, i) => <li key={i} className="flex gap-2 text-xs leading-relaxed text-gray-400"><span className="shrink-0">•</span><span>{r}</span></li>)}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}

        {settingsLoaded && dimeBalanceUSD > 0 && action === 'BUY' && !buyPaused && (
          <p className="mt-3 text-xs text-gray-600">💰 เงินสด Dime {fmtAmt(dimeBalanceUSD)} · สัดส่วนเงินสด {cashRatioPct}%</p>
        )}

        {analysis.newsImpact.length > 0 && (
          <details className="mt-3 border-t border-gray-800 pt-3">
            <summary className="cursor-pointer text-xs font-medium text-gray-500 hover:text-gray-300">📰 ผลกระทบจากข่าว ({analysis.newsImpact.length})</summary>
            <ul className="mt-2 space-y-1">
              {analysis.newsImpact.map((n, i) => <li key={i} className="flex gap-2 text-xs leading-relaxed text-gray-400"><span className="shrink-0">•</span><span>{n}</span></li>)}
            </ul>
          </details>
        )}

        <details className="mt-3 border-t border-gray-800 pt-3">
          <summary className="cursor-pointer text-xs font-medium text-gray-600 hover:text-gray-300">📊 ข้อมูลอ้างอิง</summary>
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              <span className="rounded bg-gray-900 px-2 py-0.5 text-[10px] text-gray-500">💹 ราคา ${analysis.usedPrice?.toFixed(2) ?? '—'} · {analysis.priceSource ?? 'Finnhub'}</span>
              <span className="rounded bg-gray-900 px-2 py-0.5 text-[10px] text-gray-500">📈 Technical · Yahoo Finance</span>
              {modelLabel && <span className="rounded bg-gray-900 px-2 py-0.5 text-[10px] text-gray-500">🤖 {modelLabel}</span>}
            </div>
            {analysis.usedNews.length > 0 && (
              <div className="space-y-1">
                {analysis.usedNews.map((n, i) => (
                  <div key={i} className="flex items-start gap-2 rounded bg-gray-900/60 p-2">
                    <span className="shrink-0 text-xs">{n.impact === 'NEGATIVE' ? '🔴' : n.impact === 'POSITIVE' ? '🟢' : n.impact === 'NEUTRAL' ? '🟡' : '⬜'}</span>
                    <span className="text-xs leading-relaxed text-gray-500">{n.headlineTh || n.headline}</span>
                  </div>
                ))}
              </div>
            )}
            {analysis.analysedAt && <p className="text-[10px] text-gray-600">🕐 วิเคราะห์ล่าสุด {fmtDateTime(analysis.analysedAt)}</p>}
          </div>
        </details>

        {(analysis.disclaimer || modelLabel) && (
          <div className="mt-3 space-y-1 border-t border-gray-800 pt-3" data-testid="analysis-footer">
            {analysis.disclaimer && <p className="text-[11px] italic text-gray-500">⚠️ {analysis.disclaimer}</p>}
            {modelLabel && <p className="text-[10px] text-gray-600">วิเคราะห์โดย {modelLabel}</p>}
          </div>
        )}
      </div>
    )
  }

  const sortedHoldings = useMemo(() => {
    if (!sortField) return holdings
    return [...holdings].sort((a, b) => {
      let av: number | string, bv: number | string
      switch (sortField) {
        case 'symbol': av = a.symbol; bv = b.symbol; break
        case 'current_price': av = a.current_price ?? -Infinity; bv = b.current_price ?? -Infinity; break
        case 'cost_basis': av = a.cost_basis ?? -Infinity; bv = b.cost_basis ?? -Infinity; break
        case 'shares': av = a.shares; bv = b.shares; break
        case 'market_value': av = a.market_value ?? -Infinity; bv = b.market_value ?? -Infinity; break
        case 'pnl': av = a.pnl ?? -Infinity; bv = b.pnl ?? -Infinity; break
        case 'pnl_pct': av = a.pnl_pct ?? -Infinity; bv = b.pnl_pct ?? -Infinity; break
        case 'dayChange': av = a.dayChange ?? -Infinity; bv = b.dayChange ?? -Infinity; break
        case 'pe': av = a.pe ?? -Infinity; bv = b.pe ?? -Infinity; break
        case 'week52High': av = a.week52High ?? -Infinity; bv = b.week52High ?? -Infinity; break
        case 'week52Low': av = a.week52Low ?? -Infinity; bv = b.week52Low ?? -Infinity; break
        default: return 0
      }
      if (typeof av === 'string') return sortDir === 'asc' ? av.localeCompare(bv as string) : (bv as string).localeCompare(av)
      return sortDir === 'asc' ? (av as number) - (bv as number) : (bv as number) - (av as number)
    })
  }, [holdings, sortField, sortDir])

  function SortTh({ field, label, tooltip, align = 'right' }: { field: string; label: string; tooltip?: string; align?: 'left' | 'right' }) {
    const active = sortField === field
    const icon = active ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ' ↕'
    const btn = (
      <button
        onClick={() => {
          if (sortField === field) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
          else { setSortField(field); setSortDir('desc') }
        }}
        className={`flex items-center gap-0.5 hover:text-white transition-colors ${align === 'right' ? 'ml-auto' : ''}`}
      >
        {label}<span className={`text-xs ${active ? 'text-blue-400' : 'text-gray-600'}`}>{icon}</span>
      </button>
    )
    return (
      <th className={`px-3 py-2.5 ${align === 'right' ? 'text-right' : ''}`}>
        {tooltip ? <Tooltip text={tooltip}>{btn}</Tooltip> : btn}
      </th>
    )
  }

  return (
    <div className="max-w-7xl mx-auto space-y-4">

      {toast && (
        <div role="status" aria-live="polite" className={`fixed bottom-4 right-4 z-50 max-w-[min(24rem,calc(100vw-2rem))] rounded-lg px-4 py-3 text-sm font-medium shadow-lg ${toast.ok ? 'bg-green-600 text-white' : 'bg-red-600 text-white'}`}>
          {toast.msg}
        </div>
      )}

      {inactiveWarn && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 bg-yellow-500 text-black rounded-lg px-5 py-3 text-sm font-medium shadow-xl flex items-center gap-3">
          ⚠️ จะออกจากระบบใน 1 นาที เนื่องจากไม่มีการใช้งาน
          <button onClick={() => setInactiveWarn(false)} className="underline text-xs">ยังอยู่นะ</button>
        </div>
      )}

      {exchangeRateSource === 'fallback' && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          ⚠️ USD/THB สดยังใช้ไม่ได้ ตอนนี้แสดงเงินบาทด้วยเรทสำรอง {exchangeRate.toFixed(2)} เท่านั้น และระบบจะไม่ยอมบันทึกยอดที่กรอกเป็น THB จนกว่าจะได้เรทสด
        </div>
      )}

      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-2xl font-bold text-white">📈 ภาพรวมพอร์ต</h1>
          </div>
          <p className="mt-1 text-xs text-gray-400">
            {lastUpdate
              ? `อัปเดตล่าสุด ${fmtDateTime(lastUpdate)}`
              : 'ราคายังไม่ได้รีเฟรช'}
          </p>
          {analysisLoadFailed && (
            <p className="mt-1 text-xs text-amber-300" data-testid="analysis-load-failed">⚠️ โหลดผลวิเคราะห์ล่าสุดไม่สำเร็จ ลองรีเฟรชหน้าอีกครั้ง</p>
          )}
          {staleAnalysisSymbols.length > 0 && (
            <p className="mt-1 text-xs text-amber-300" data-testid="analysis-stale-banner">
              ⚠️ ผลวิเคราะห์ของ {staleAnalysisSymbols.join(', ')} ยังเป็นของรอบก่อน (รอบวิเคราะห์รายวันล่าสุดคือ {latestAnalysisDate}) อาจเพราะรอบล่าสุดวิเคราะห์ตัวนี้ไม่สำเร็จ
            </p>
          )}
          {latestDailyCronRun && ['failed', 'partial', 'rate_limited'].includes(latestDailyCronRun.status) && (
            <p className="mt-1 text-xs text-amber-300" data-testid="analysis-cron-run-banner">
              ⚠️ รอบวิเคราะห์รายวัน {latestDailyCronRun.run_date} วิเคราะห์ไม่สำเร็จ {Number(latestDailyCronRun.failed) + Number(latestDailyCronRun.rate_limited)} ตัว (สำเร็จ {Number(latestDailyCronRun.processed)} ตัว)
              {Number(latestDailyCronRun.rate_limited) > 0 ? ' เพราะโควตา AI เต็มบางส่วน' : ''} ผลของตัวที่ไม่สำเร็จยังเป็นของรอบก่อน วิเคราะห์ใหม่ได้ที่หน้า <Link href="/daily-actions" className="underline">คำแนะนำวันนี้</Link>
            </p>
          )}
          <StockSplitNotice pauses={splitPauses} checkFailed={splitCheckFailed} unchecked={splitInfo.unchecked} unusual={splitInfo.unusual} />
          {missingAnalysisSymbols.length > 0 && (
            <p className="mt-1 text-xs text-amber-300" data-testid="analysis-missing-banner">
              ⚠️ {missingAnalysisSymbols.join(', ')} ยังไม่มีผลวิเคราะห์ (เพิ่งเพิ่มเข้าพอร์ต หรือรอบวิเคราะห์รายวันยังไม่ได้วิเคราะห์ตัวนี้) วิเคราะห์ใหม่ได้ที่หน้า <Link href="/daily-actions" className="underline">คำแนะนำวันนี้</Link>
            </p>
          )}
        </div>
      </div>

      <HeaderActions>
        <div className="flex bg-gray-900 border border-gray-800 rounded-lg p-0.5 gap-0.5">
          <button onClick={() => setViewMode('desktop')} className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${viewMode === 'desktop' ? 'bg-gray-700 text-white' : 'text-gray-500 hover:text-gray-300'}`}>💻 คอม</button>
          <button onClick={() => setViewMode('mobile')} className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${viewMode === 'mobile' ? 'bg-gray-700 text-white' : 'text-gray-500 hover:text-gray-300'}`}>📱 มือถือ</button>
        </div>
        <button onClick={handleRefresh} disabled={refreshing}
          className="rounded-lg bg-gray-800 border border-gray-700 px-3 py-1.5 text-xs font-semibold text-gray-300 hover:bg-gray-700 disabled:opacity-50 transition-colors">
          {refreshing ? '⏳ กำลังอัปเดต...' : '🔄 รีเฟรชราคา'}
        </button>
        <button onClick={() => setModalHolding(null)}
          className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 transition-colors">
          + เพิ่มหุ้น
        </button>
      </HeaderActions>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard label="มูลค่าพอร์ต" value={fmtAmt(totalValue)} />
        <SummaryCard label="ต้นทุนรวม" value={fmtAmt(totalCost)} />
        <SummaryCard label="กำไร/ขาดทุนหุ้นที่ถืออยู่" value={fmtPnl(totalPnl)} sub={`${fmtPct(totalPnlPct)} เทียบต้นทุน · ยังไม่ขาย`} color={totalPnl >= 0 ? 'text-green-400' : 'text-red-400'} />
        <div className="min-h-[92px] rounded-xl border border-gray-800 bg-gray-900 p-4">
          <p className="mb-1 text-xs uppercase tracking-wide text-gray-500">สถานะหุ้น · {holdings.length} ตัว</p>
          <div className="mb-2 flex items-center gap-2">
            <span className="text-sm font-bold text-green-400">{winners} กำไร</span>
            <span className="text-gray-700">·</span>
            <span className="text-sm font-bold text-red-400">{losers} ขาดทุน</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-gray-800">
            <div className="h-full rounded-full bg-green-500" style={{ width: `${winPct}%` }} />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {/* v1.41.65: เลิกใช้เงินในธนาคาร — แสดงการ์ดเฉพาะเมื่อยังมียอดค้าง เพื่อให้ย้ายไปรวมในเงินสด Dime แล้วตั้งเป็น 0 */}
        {settingsLoaded && (cashBalanceUSD > 0 || editingCash) && (
        <div className="relative min-h-[108px] rounded-xl border border-amber-500/30 bg-gray-900 p-4">
          <p className="mb-1 text-xs uppercase tracking-wide text-gray-500">เงินในธนาคาร <span className="normal-case text-amber-400/80">(เลิกใช้ · ไม่นับในพอร์ต)</span></p>
          {!settingsLoaded ? (
            <Skeleton className="my-2 h-7 w-28" />
          ) : editingCash ? (
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <span className="text-sm text-gray-500">{currency === 'thb' ? '฿' : '$'}</span>
                <input type="number" value={cashInput} onChange={e => setCashInput(e.target.value)}
                  className="w-0 flex-1 rounded border border-gray-700 bg-gray-800 px-2 py-1 text-sm text-white focus:border-blue-500 focus:outline-none" />
                <button onClick={handleSaveCash} className="rounded bg-green-600 px-2 py-1 text-xs text-white hover:bg-green-500">✓</button>
                <button onClick={() => setEditingCash(false)} className="rounded bg-gray-700 px-2 py-1 text-xs text-gray-300">✕</button>
              </div>
              <p className="text-xs text-gray-500">กรอกเป็น {currency === 'thb' ? 'บาท (฿)' : 'ดอลลาร์ ($)'}</p>
            </div>
          ) : (
            <>
              <p className="text-lg font-bold text-white"><NumberTicker value={cashBalanceUSD} format={n => fmtAmt(n)} /></p>
              <p className="text-xs text-amber-200/80">ยอดนี้ไม่ถูกนับแล้ว ถ้าเงินอยู่ใน Dime ให้รวมไว้ในเงินสด Dime แล้วแก้ช่องนี้เป็น 0 (การ์ดจะหายไป)</p>
              <button
                onClick={() => { setEditingCash(true); setCashInput(currency === 'thb' ? String(Math.round(cashBalanceUSD * exchangeRate)) : String(cashBalanceUSD)) }}
                className="absolute right-3 top-3 rounded-md p-1.5 text-xs text-gray-500 transition-colors hover:bg-gray-800 hover:text-white"
                title="แก้ไขเงินในธนาคาร"
              >✏️</button>
            </>
          )}
        </div>
        )}

        <div className="relative min-h-[108px] rounded-xl border border-gray-800 bg-gray-900 p-4">
          <p className="mb-1 text-xs uppercase tracking-wide text-gray-500">เงินสด DIME</p>
          {!settingsLoaded ? (
            <Skeleton className="my-2 h-7 w-28" />
          ) : editingDime ? (
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <span className="text-sm text-gray-500">{currency === 'thb' ? '฿' : '$'}</span>
                <input type="number" value={dimeInput} onChange={e => setDimeInput(e.target.value)}
                  className="w-0 flex-1 rounded border border-gray-700 bg-gray-800 px-2 py-1 text-sm text-white focus:border-blue-500 focus:outline-none" />
                <button onClick={handleSaveDime} className="rounded bg-green-600 px-2 py-1 text-xs text-white hover:bg-green-500">✓</button>
                <button onClick={() => setEditingDime(false)} className="rounded bg-gray-700 px-2 py-1 text-xs text-gray-300">✕</button>
              </div>
              <p className="text-xs text-gray-500">กรอกเป็น {currency === 'thb' ? 'บาท (฿)' : 'ดอลลาร์ ($)'}</p>
              <p className="text-xs leading-relaxed text-amber-400/90">⚠️ การบันทึกยอดนี้จะเขียนทับยอด DIME ปัจจุบันที่ Auto Sync คำนวณไว้</p>
            </div>
          ) : (
            <>
              <p className="text-lg font-bold text-white"><NumberTicker value={dimeBalanceUSD} format={n => fmtAmt(n)} /></p>
              <p className="text-xs text-gray-500">เงินสดคงเหลือ / Buying Power ใน DIME</p>
              {dimeUpdatedAt && <p className="mt-1 text-xs text-gray-600">🕐 อัปเดตล่าสุด {fmtDateTime(dimeUpdatedAt)}</p>}
              <button
                onClick={() => { setEditingDime(true); setDimeInput(currency === 'thb' ? String(Math.round(dimeBalanceUSD * exchangeRate)) : String(dimeBalanceUSD)) }}
                className="absolute right-3 top-3 rounded-md p-1.5 text-xs text-gray-500 transition-colors hover:bg-gray-800 hover:text-white"
                title="แก้ไขเงินสด DIME"
              >✏️</button>
            </>
          )}
        </div>

        <div className="relative min-h-[108px] rounded-xl border border-gray-800 bg-gray-900 p-4">
          <p className="mb-1 text-xs uppercase tracking-wide text-gray-500">เงินลงทุนสะสม</p>
          {!settingsLoaded ? (
            <Skeleton className="my-2 h-7 w-28" />
          ) : editingCapital ? (
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <span className="text-sm text-gray-500">{currency === 'thb' ? '฿' : '$'}</span>
                <input type="number" value={capitalInput} onChange={e => setCapitalInput(e.target.value)}
                  className="w-0 flex-1 rounded border border-gray-700 bg-gray-800 px-2 py-1 text-sm text-white focus:border-blue-500 focus:outline-none" />
                <button onClick={handleSaveCapital} className="rounded bg-green-600 px-2 py-1 text-xs text-white hover:bg-green-500">✓</button>
                <button onClick={() => setEditingCapital(false)} className="rounded bg-gray-700 px-2 py-1 text-xs text-gray-300">✕</button>
              </div>
              <p className="text-xs text-gray-500">กรอกเป็น {currency === 'thb' ? 'บาท (฿)' : 'ดอลลาร์ ($)'}</p>
            </div>
          ) : (
            <>
              <p className="text-lg font-bold text-white"><NumberTicker value={initialCapital} format={n => fmtAmt(n)} /></p>
              {capitalLedger ? (
                <>
                  <p className="text-xs text-gray-500">รวมจากประวัติเติมทุน · ยอดซื้อหุ้นไม่นับเพิ่ม</p>
                  {capitalUpdatedAt && <p className="mt-1 text-xs text-gray-600">🕐 อัปเดตล่าสุด {fmtDateTime(capitalUpdatedAt)}</p>}
                  <div className="mt-2 flex gap-1.5">
                    <button onClick={() => setCapitalPanel('deposit')} className="rounded-md bg-green-600/90 px-2 py-1 text-xs font-semibold text-white hover:bg-green-500">+ เติมทุน</button>
                    <button onClick={() => setCapitalPanel('history')} className="rounded-md bg-gray-800 px-2 py-1 text-xs text-gray-300 hover:bg-gray-700">ประวัติ</button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs text-gray-500">คีย์เองเมื่อโอนเงินเข้า Dime · ยอดซื้อหุ้นไม่นับเพิ่ม</p>
                  {capitalUpdatedAt && <p className="mt-1 text-xs text-gray-600">🕐 แก้ไขล่าสุด {fmtDateTime(capitalUpdatedAt)}</p>}
                  <button
                    onClick={() => { setEditingCapital(true); setCapitalInput(currency === 'thb' ? String(Math.round(initialCapital * exchangeRate)) : String(initialCapital)) }}
                    className="absolute right-3 top-3 rounded-md p-1.5 text-xs text-gray-500 transition-colors hover:bg-gray-800 hover:text-white"
                    title="แก้ไขเงินลงทุนสะสม"
                  >✏️</button>
                </>
              )}
            </>
          )}
        </div>

        {capitalPanel && (
          <CapitalHistoryPanel
            currency={currency}
            exchangeRate={exchangeRate}
            initialType={capitalPanel === 'deposit' ? 'DEPOSIT' : undefined}
            onClose={() => setCapitalPanel(null)}
            onTotalsChanged={totals => {
              const now = new Date().toISOString()
              setInitialCapital(totals.initial_capital)
              setCapitalUpdatedAt(now)
              setDimeBalanceUSD(totals.dime_balance)
              setDimeUpdatedAt(now)
            }}
          />
        )}

        {(() => {
          const totalAll = (totalValue ?? 0) + dimeBalanceUSD
          const realPnl = initialCapital > 0 ? totalAll - initialCapital : null
          const realPct = realPnl !== null && initialCapital > 0 ? (realPnl / initialCapital) * 100 : null
          const pos = (realPnl ?? 0) >= 0
          return (
            <div className={`min-h-[108px] rounded-xl border bg-gray-900 p-4 ${realPnl === null ? 'border-gray-800' : pos ? 'border-green-500/25' : 'border-red-500/25'}`}>
              <p className="mb-1 text-xs uppercase tracking-wide text-gray-500">ผลตอบแทนจากเงินลงทุน</p>
              {!settingsLoaded ? (
                <Skeleton className="my-2 h-7 w-28" />
              ) : realPnl === null || realPct === null ? (
                <>
                  <p className="text-lg font-bold text-gray-500">—</p>
                  <p className="text-xs text-gray-500">ตั้งค่าเงินลงทุนสะสมก่อน</p>
                </>
              ) : (
                <>
                  <p className={`text-lg font-bold ${pos ? 'text-green-400' : 'text-red-400'}`}><NumberTicker value={realPnl} format={n => `${n >= 0 ? '+' : ''}${fmtAmt(n)}`} /></p>
                  <p className={`text-sm font-medium ${pos ? 'text-green-400' : 'text-red-400'}`}>{pos ? '+' : ''}{realPct.toFixed(2)}%</p>
                  <p className="mt-1 text-xs text-gray-500" data-testid="capital-return-basis">หุ้น + เงินสด Dime เทียบเงินลงทุนสะสม · เป็นคนละตัวกับ “P/L รวม” ใน<Link href="/performance" className="underline hover:text-gray-300">หน้าผลงาน</Link> ซึ่งนับเฉพาะรายการที่บันทึกในแอป</p>
                </>
              )}
            </div>
          )
        })()}
      </div>

      {holdings.some(h => h.market_value != null && h.market_value > 0) && (
        <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-4">
          <p className="text-gray-400 text-xs uppercase tracking-wider font-semibold mb-3">📊 สัดส่วนพอร์ต</p>
          <DonutChart holdings={holdings} analyses={analyses} />
        </div>
      )}

      <TrackRecordCard />

      {viewMode === 'desktop' && (
        <div className="rounded-xl border border-gray-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="bg-gray-900 text-left text-xs uppercase tracking-wide text-gray-400">
                  <SortTh field="symbol" label="หุ้น" align="left" />
                  <SortTh field="current_price" label="ราคาปัจจุบัน" />
                  <SortTh field="cost_basis" label="ต้นทุน/หุ้น" />
                  <SortTh field="shares" label="จำนวนหุ้น" />
                  <SortTh field="market_value" label="มูลค่า" />
                  <SortTh field="pnl" label="กำไร/ขาดทุน" />
                  <SortTh field="pnl_pct" label="P/L %" />
                  <SortTh field="dayChange" label="วันนี้" tooltip="% เปลี่ยนแปลงราคาเทียบกับวันปิดตลาดก่อนหน้า" />
                  <SortTh field="pe" label="P/E" tooltip="ใช้ประเมินความถูกหรือแพงของหุ้น เมื่อเทียบกับกำไรต่อหุ้น ค่าสูง = แพง" />
                  <SortTh field="week52High" label="52W High" tooltip="ราคาสูงสุดในรอบ 52 สัปดาห์ที่ผ่านมา" />
                  <SortTh field="week52Low" label="52W Low" tooltip="ราคาต่ำสุดในรอบ 52 สัปดาห์ที่ผ่านมา" />
                  <th className="px-3 py-2.5 text-right" title="วันที่แก้ไขรายการหุ้นนี้ล่าสุด (ไม่ใช่เวลาของราคา)">แก้ไขล่าสุด</th>
                  <th className="px-3 py-2.5 text-center">เครื่องมือ</th>
                </tr>
              </thead>
              <tbody>
                {sortedHoldings.length === 0 && (
                  <tr><td colSpan={13} className="text-center py-12 text-gray-600">ยังไม่มีหุ้นในพอร์ต — กด &quot;+ เพิ่มหุ้น&quot;</td></tr>
                )}
                {sortedHoldings.map(h => {
                  const analysis = analyses[h.symbol]
                  const pnlPos = (h.pnl ?? 0) >= 0
                  const pnlColor = h.pnl === null ? 'text-gray-500' : pnlPos ? 'text-green-400' : 'text-red-400'
                  const athSnapshot = athBySymbol[h.symbol]
                  const athState = getAthState(h.current_price, athSnapshot?.allTimeHigh)
                  const importantSupportSnapshot = importantSupportBySymbol[h.symbol]
                  const importantSupportState = getImportantSupportState(h.current_price, importantSupportSnapshot?.importantSupport)
                  return (
                    <React.Fragment key={h.id}>
                      <tr className="border-t border-gray-800 bg-gray-900/40 hover:bg-gray-900/80 transition-colors">
                        <td className="min-w-[180px] px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-white tracking-wide">{h.symbol}</span>
                            {athState.status === 'ATH' && <span className="inline-flex whitespace-nowrap rounded-md border border-yellow-500/20 bg-yellow-500/10 px-1.5 py-0.5 text-[10px] font-medium text-yellow-300">🏆 ATH</span>}
                            {athState.status === 'NEAR_ATH' && <span className="inline-flex whitespace-nowrap rounded-md border border-green-500/20 bg-green-500/10 px-1.5 py-0.5 text-[10px] font-medium text-green-400">ใกล้ ATH -{athState.distancePct?.toFixed(1)}%</span>}
                            {importantSupportState.status === 'NEAR' && <span title={`ใกล้แนวรับสำคัญ +${importantSupportState.distancePct?.toFixed(1)}%`} className="inline-flex whitespace-nowrap rounded-md border border-cyan-500/20 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300">🛡 แนวรับ +{importantSupportState.distancePct?.toFixed(1)}%</span>}
                            {importantSupportState.status === 'BROKEN' && <span title={`หลุดแนวรับสำคัญ ${importantSupportState.distancePct?.toFixed(1)}%`} className="inline-flex whitespace-nowrap rounded-md border border-red-500/20 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-300">⚠ หลุดแนวรับ {importantSupportState.distancePct?.toFixed(1)}%</span>}
                          </div>
                          {h.notes && <p className="text-gray-500 text-xs mt-0.5">{h.notes}</p>}
                        </td>
                        <td className="px-3 py-2.5 text-right text-white font-mono">{fmtAmt(h.current_price)}</td>
                        <td className="px-3 py-2.5 text-right text-gray-300 font-mono">{fmtAmt(h.cost_basis)}</td>
                        <td className="px-3 py-2.5 text-right text-gray-300">{h.shares > 0 ? h.shares.toLocaleString('en-US', { maximumFractionDigits: 4 }) : '—'}</td>
                        <td className="px-3 py-2.5 text-right text-gray-300 font-mono">{fmtAmt(h.market_value)}</td>
                        <td className={`px-3 py-2.5 text-right font-mono font-medium ${pnlColor}`}>{fmtPnl(h.pnl)}</td>
                        <td className={`px-3 py-2.5 text-right font-medium ${pnlColor}`}><TrendMark value={h.pnl_pct} />{fmtPct(h.pnl_pct)}</td>
                        <td className={`px-3 py-2.5 text-right font-mono font-medium ${h.dayChange == null ? 'text-gray-600' : h.dayChange >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                          {h.dayChange != null ? `${h.dayChange >= 0 ? '+' : ''}${h.dayChange.toFixed(2)}%` : <span className="text-gray-600">N/A</span>}
                        </td>
                        <td className="px-3 py-2.5 text-right text-gray-300 font-mono">{h.pe != null ? <span title={peKindHint(h.peKind)}>{h.pe.toFixed(1)}{peKindLabel(h.peKind) && <span className="ml-1 text-[10px] text-gray-500">{peKindLabel(h.peKind)}</span>}</span> : <span className="text-gray-600">N/A</span>}</td>
                        <td className="px-3 py-2.5 text-right text-gray-400 font-mono text-xs">{h.week52High != null ? `$${h.week52High.toFixed(2)}` : <span className="text-gray-600">N/A</span>}</td>
                        <td className="px-3 py-2.5 text-right text-gray-400 font-mono text-xs">{h.week52Low  != null ? `$${h.week52Low.toFixed(2)}`  : <span className="text-gray-600">N/A</span>}</td>
                        <td className="px-3 py-2.5 text-right text-gray-600 text-xs">{fmtDate(h.updated_at)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-center">
                          <button
                            onClick={() => {
                              setExpandedSymbol(prev => prev === h.symbol ? null : h.symbol)
                              setExpandedAnalysisSymbol(null)
                            }}
                            className={`mr-1 rounded-lg border px-2.5 py-1 text-xs transition-colors ${expandedSymbol === h.symbol ? 'border-blue-500/40 bg-blue-500/10 text-blue-300' : 'border-gray-700 bg-gray-900 text-gray-400 hover:bg-gray-800 hover:text-gray-200'}`}
                          >
                            กราฟ
                          </button>
                          {analysis ? (
                            <button
                              onClick={() => {
                                setExpandedAnalysisSymbol(prev => prev === h.symbol ? null : h.symbol)
                                setExpandedSymbol(null)
                              }}
                              className="mr-2 rounded-lg border border-purple-500/30 bg-purple-500/10 px-2.5 py-1 text-xs font-medium text-purple-300 transition-colors hover:bg-purple-500/20"
                              data-testid="holding-latest-action"
                            >
                              {latestActionLabel(analysis)}
                            </button>
                          ) : (
                            <span className="mr-2 text-[11px] text-gray-600" data-testid="holding-no-analysis">ยังไม่มีผลวิเคราะห์</span>
                          )}
                          <button onClick={() => setModalHolding(h)} className="rounded-md p-1 text-xs text-gray-500 transition-colors hover:bg-gray-800 hover:text-white" title="แก้ไขหุ้น">✏️</button>
                        </td>
                      </tr>
                      {expandedSymbol === h.symbol && (
                        <tr key={`${h.id}-chart`} className="border-t border-gray-800 bg-gray-950/80">
                          <td colSpan={13} className="px-4 py-4 space-y-3">
                            <TradingViewChart symbol={h.symbol} />
                            {h.cost_basis != null && <DCACalculator holding={h} />}
                          </td>
                        </tr>
                      )}
                      {analysis && expandedAnalysisSymbol === h.symbol && (
                        <tr key={`${h.id}-ai`} className="border-t border-gray-800 bg-gray-950">
                          <td colSpan={13} className="px-3 py-3"><AnalysisCard analysis={analysis} /></td>
                        </tr>
                      )}
                    </React.Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {viewMode === 'mobile' && (
        <div className="space-y-3">
          {holdings.length === 0 && <div className="text-center py-12 text-gray-600">ยังไม่มีหุ้นในพอร์ต</div>}
          {sortedHoldings.map(h => {
            const pnlPos = (h.pnl ?? 0) >= 0
            const pnlColor = pnlPos ? 'text-green-400' : 'text-red-400'
            const pctBadge = pnlPos ? 'bg-green-500/15 text-green-400 border-green-500/20' : 'bg-red-500/15 text-red-400 border-red-500/20'
            const analysis = analyses[h.symbol]
            const athSnapshot = athBySymbol[h.symbol]
            const athState = getAthState(h.current_price, athSnapshot?.allTimeHigh)
            const importantSupportSnapshot = importantSupportBySymbol[h.symbol]
            const importantSupportState = getImportantSupportState(h.current_price, importantSupportSnapshot?.importantSupport)
            return (
              <div key={h.id} className="rounded-xl border border-gray-800 bg-gray-900/40 p-4">
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <span className="font-bold text-white text-base tracking-wide">{h.symbol}</span>
                    {athState.status === 'ATH' && <span className="ml-2 inline-flex whitespace-nowrap rounded-md border border-yellow-500/20 bg-yellow-500/10 px-1.5 py-0.5 text-[10px] text-yellow-300">🏆 ATH</span>}
                    {athState.status === 'NEAR_ATH' && <span className="ml-2 inline-flex whitespace-nowrap rounded-md border border-green-500/20 bg-green-500/10 px-1.5 py-0.5 text-[10px] text-green-400">ใกล้ ATH -{athState.distancePct?.toFixed(1)}%</span>}
                    {importantSupportState.status === 'NEAR' && <span title={`ใกล้แนวรับสำคัญ +${importantSupportState.distancePct?.toFixed(1)}%`} className="ml-2 inline-flex whitespace-nowrap rounded-md border border-cyan-500/20 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-300">🛡 แนวรับ +{importantSupportState.distancePct?.toFixed(1)}%</span>}
                    {importantSupportState.status === 'BROKEN' && <span title={`หลุดแนวรับสำคัญ ${importantSupportState.distancePct?.toFixed(1)}%`} className="ml-2 inline-flex whitespace-nowrap rounded-md border border-red-500/20 bg-red-500/10 px-1.5 py-0.5 text-[10px] text-red-300">⚠ หลุดแนวรับ {importantSupportState.distancePct?.toFixed(1)}%</span>}
                    {h.notes && <span className="text-gray-500 text-xs ml-2">{h.notes}</span>}
                    <p className="text-gray-600 text-xs mt-0.5">แก้ไข {fmtDate(h.updated_at)}</p>
                  </div>
                  <span className={`text-xs font-medium rounded-full border px-2 py-0.5 ${pctBadge}`}><TrendMark value={h.pnl_pct} />{fmtPct(h.pnl_pct)}</span>
                </div>
                <div className="grid grid-cols-3 gap-3 mb-2">
                  <div><p className="text-gray-600 text-xs mb-0.5">ราคา</p><p className="text-white text-sm font-medium font-mono">{fmtAmt(h.current_price)}</p></div>
                  <div><p className="text-gray-600 text-xs mb-0.5">มูลค่า</p><p className="text-gray-300 text-sm font-medium font-mono">{fmtAmt(h.market_value)}</p></div>
                  <div><p className="text-gray-600 text-xs mb-0.5">{pnlPos ? 'กำไร' : 'ขาดทุน'}</p><p className={`text-sm font-medium font-mono ${pnlColor}`}>{fmtPnl(h.pnl)}</p></div>
                </div>
                <div className="grid grid-cols-3 gap-3 mb-3">
                  <div><p className="text-gray-600 text-xs mb-0.5">P/E</p><p className="text-gray-300 text-xs font-mono" title={peKindHint(h.peKind)}>{h.pe != null ? h.pe.toFixed(1) : 'N/A'}{h.pe != null && peKindLabel(h.peKind) && <span className="ml-1 text-[10px] text-gray-500">{peKindLabel(h.peKind)}</span>}</p></div>
                  <div><p className="text-gray-600 text-xs mb-0.5">52W</p><p className="text-gray-500 text-xs font-mono">{h.week52Low != null ? `$${h.week52Low.toFixed(0)}` : '—'}–{h.week52High != null ? `$${h.week52High.toFixed(0)}` : '—'}</p></div>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      setExpandedSymbol(prev => prev === h.symbol ? null : h.symbol)
                      setExpandedAnalysisSymbol(null)
                    }}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${expandedSymbol === h.symbol ? 'border-blue-500/40 bg-blue-500/10 text-blue-300' : 'border-gray-700 bg-gray-900 text-gray-400'}`}
                  >
                    📊
                  </button>
                  {analysis ? (
                    <button
                      onClick={() => {
                        setExpandedAnalysisSymbol(prev => prev === h.symbol ? null : h.symbol)
                        setExpandedSymbol(null)
                      }}
                      className="flex-1 rounded-lg border border-purple-500/30 bg-purple-500/10 py-2 text-xs font-medium text-purple-300 transition-colors"
                      data-testid="holding-latest-action"
                    >
                      {latestActionLabel(analysis)}
                    </button>
                  ) : (
                    <span className="flex flex-1 items-center justify-center text-[11px] text-gray-600" data-testid="holding-no-analysis">ยังไม่มีผลวิเคราะห์</span>
                  )}
                  <button onClick={() => setModalHolding(h)} className="rounded-lg bg-gray-800 border border-gray-700 px-4 py-2 text-gray-400 text-xs hover:text-white transition-colors">✏️ แก้ไข</button>
                </div>
                {expandedSymbol === h.symbol && (
                  <div className="mt-3 space-y-3">
                    <TradingViewChart symbol={h.symbol} />
                    {h.cost_basis != null && <DCACalculator holding={h} />}
                  </div>
                )}
                {analysis && expandedAnalysisSymbol === h.symbol && <div className="mt-3"><AnalysisCard analysis={analysis} /></div>}
              </div>
            )
          })}
        </div>
      )}

      <div className="rounded-xl border border-gray-800 overflow-hidden">
        <div className="bg-gray-900 px-4 py-3 flex items-center gap-2">
          <span className="text-sm font-semibold text-white">📰 ข่าววันนี้</span>
          <span className="text-gray-600 text-xs">{new Date().toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: BANGKOK_TIME_ZONE })}</span>
          {newsLoading && <span className="text-gray-600 text-xs ml-auto animate-pulse">กำลังโหลด...</span>}
        </div>
        {!newsLoading && news.length === 0 ? (
          <div className="px-4 py-6 text-center text-gray-600 text-sm">ไม่มีข่าวในช่วงนี้</div>
        ) : (
          <div className="divide-y divide-gray-800">
            {news.map((item, i) => (
              <div key={i} className={`px-4 py-3 flex items-start gap-3 transition-colors ${IMPACT_BG[item.impact] ?? 'hover:bg-gray-900/40'}`}>
                <div className="flex flex-col items-start gap-1 shrink-0 mt-0.5">
                  <span className="text-xs font-semibold bg-blue-500/15 text-blue-400 border border-blue-500/20 rounded px-2 py-0.5">{item.symbol}</span>
                  <span className={`text-xs rounded px-1.5 py-0.5 ${IMPACT_BADGE[item.impact] ?? IMPACT_BADGE.LOW}`}>
                    {IMPACT_LABEL[item.impact] ?? '⬜ เบา'}
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <a href={item.url} target="_blank" rel="noopener noreferrer" className="text-sm text-white hover:text-blue-400 font-medium line-clamp-2 leading-snug block">
                    {item.headlineTh || item.headline}
                  </a>
                  {item.headlineTh && item.headlineTh !== item.headline && (
                    <p className="text-gray-600 text-xs mt-0.5 line-clamp-1">{item.headline}</p>
                  )}
                  <p className="text-gray-600 text-xs mt-1">{item.source} · {fmtNewsTime(item.datetime)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <p className="text-center text-gray-700 text-xs pb-4">
        ข้อมูลราคาจาก Finnhub · วิเคราะห์โดย Groq AI · ไม่ใช่คำแนะนำการลงทุน
      </p>

      {modalHolding !== undefined && (
        <HoldingModal holding={modalHolding} onClose={() => setModalHolding(undefined)} onSave={handleSave} onDelete={modalHolding ? handleDelete : undefined} />
      )}

    </div>
  )
}

function SummaryCard({ label, value, sub, color = 'text-white' }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div className="min-h-[92px] rounded-xl border border-gray-800 bg-gray-900 p-4">
      <p className="mb-1 text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`text-lg font-bold ${color}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-gray-500">{sub}</p>}
    </div>
  )
}

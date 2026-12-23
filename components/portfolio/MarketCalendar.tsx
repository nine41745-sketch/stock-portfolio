'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { getMacroCoverageWarnings, type MarketCalendarEvent, type CalendarEventType } from '@/lib/market-calendar'

interface CalendarResponse {
  generatedAt: string
  trackedSymbols: string[]
  events: MarketCalendarEvent[]
  earningsWithoutDate: string[]
  warnings: string[]
  calendarMetadata: {
    macroScheduleVerifiedAt: string
    cpiCoverageThrough: string
    fomcCoverageThrough: string
    note: string
  }
}

const WINDOWS = [30, 60, 90, 120] as const

function daysBetween(fromDate: string, toDate: string): number {
  const from = Date.parse(`${fromDate}T00:00:00Z`)
  const to = Date.parse(`${toDate}T00:00:00Z`)
  return Math.round((to - from) / 86400000)
}

function typeStyle(type: CalendarEventType): string {
  if (type === 'FOMC') return 'border-purple-500/40 bg-purple-500/10 text-purple-200'
  if (type === 'CPI') return 'border-orange-500/40 bg-orange-500/10 text-orange-200'
  return 'border-blue-500/40 bg-blue-500/10 text-blue-200'
}

function thaiDate(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`)
  return new Intl.DateTimeFormat('th-TH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(parsed)
}

// v1.41.40 (thai labels): Thai text for the calendar is made here, at display time. The data in lib/market-calendar.ts stays English
// (its tests pin it); text that is not recognised is shown exactly as it came, so nothing is ever hidden.
const TYPE_LABEL_TH: Record<CalendarEventType, string> = {
  FOMC: 'ประชุมเฟด',
  CPI: 'ดัชนีราคาผู้บริโภค (เงินเฟ้อสหรัฐ)',
  EARNINGS: 'ประกาศงบ',
}

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MONTHS_TH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']

const NOTE_TH: Record<string, string> = {
  'Official BLS release schedule; schedule may change.': 'ตารางประกาศอย่างเป็นทางการของ BLS ซึ่งอาจเปลี่ยนแปลงได้',
  'Two-day meeting; SEP meeting.': 'ประชุมสองวัน และเป็นรอบที่เฟดประกาศประมาณการเศรษฐกิจ (SEP)',
  'Two-day meeting.': 'ประชุมสองวัน',
  'Tentative until confirmed by the preceding meeting.': 'วันประชุมยังไม่ยืนยัน จะยืนยันในการประชุมครั้งก่อนหน้า',
  'SEP meeting; tentative until confirmed.': 'รอบที่เฟดประกาศประมาณการเศรษฐกิจ (SEP) วันประชุมยังไม่ยืนยัน',
  'Tentative until confirmed.': 'วันประชุมยังไม่ยืนยัน',
  'Policy strategy discussion; no rate decision is scheduled.': 'หารือกลยุทธ์นโยบายการเงิน ไม่มีกำหนดประกาศดอกเบี้ย วันประชุมยังไม่ยืนยัน',
  'Company earnings calendar; verify close to the event because schedules can change.': 'วันประกาศงบจากปฏิทินบริษัท ควรตรวจอีกครั้งใกล้วันจริง เพราะตารางอาจเปลี่ยน',
  'Macro dates are a static snapshot of official published schedules; re-check official sources before acting.': 'วันที่ FOMC และ CPI เป็นภาพที่บันทึกไว้จากตารางทางการ ควรตรวจแหล่งทางการอีกครั้งก่อนตัดสินใจ',
}

const EARNINGS_TIMING_TH: Record<string, string> = {
  'Before market open': 'ก่อนตลาดเปิด',
  'After market close': 'หลังตลาดปิด',
  'During market hours': 'ระหว่างตลาดเปิด',
}

function noteTh(note: string | null): string | null {
  if (!note) return null
  return NOTE_TH[note] ?? note
}

function eventTitleTh(event: { type: string; title: string }): string {
  if (event.type === 'EARNINGS') return 'ประกาศงบ'
  if (event.title === 'FOMC Strategy Meeting') return 'ประชุม FOMC เรื่องกลยุทธ์ (ไม่ประกาศดอกเบี้ย)'
  if (event.type === 'FOMC') return 'ประชุม FOMC (นโยบายดอกเบี้ยของเฟด)'
  const cpi = /^US CPI — ([A-Za-z]+) (\d{4})$/.exec(event.title)
  const monthIndex = cpi ? MONTHS_EN.indexOf(cpi[1]) : -1
  if (cpi && monthIndex >= 0) return `ดัชนีราคาผู้บริโภคสหรัฐ (CPI) เดือน${MONTHS_TH[monthIndex]} ${Number(cpi[2]) + 543}`
  return event.title
}

function newYorkOffsetMinutes(utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(utcMs))
  const part = (type: string) => Number(parts.find(p => p.type === type)?.value)
  const wallAsUtc = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'))
  return Math.round((wallAsUtc - Math.floor(utcMs / 60000) * 60000) / 60000)
}

// New York wall-clock time (daylight saving aware) -> Thai time (UTC+7, no daylight saving)
function newYorkToThai(date: string, hour: number, minute: number): { date: string; time: string } {
  const [year, month, day] = date.split('-').map(Number)
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  const utc = wall - newYorkOffsetMinutes(wall - newYorkOffsetMinutes(wall) * 60000) * 60000
  const thai = new Date(utc + 7 * 3600000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    date: `${thai.getUTCFullYear()}-${pad(thai.getUTCMonth() + 1)}-${pad(thai.getUTCDate())}`,
    time: `${pad(thai.getUTCHours())}:${pad(thai.getUTCMinutes())}`,
  }
}

function timingTh(event: { type: string; date: string; endDate: string | null; timing: string | null }): string | null {
  if (!event.timing) return null
  if (EARNINGS_TIMING_TH[event.timing]) return EARNINGS_TIMING_TH[event.timing]
  const match = /(\d{1,2}):(\d{2}) ET/.exec(event.timing)
  if (!match) return event.timing
  // for FOMC the decision is announced on the last day of the meeting
  const eventDate = event.type === 'FOMC' ? (event.endDate ?? event.date) : event.date
  const thai = newYorkToThai(eventDate, Number(match[1]), Number(match[2]))
  const label = event.timing.startsWith('Decision') ? 'ประกาศผลเวลา' : 'เวลา'
  return `${label} ${match[1].padStart(2, '0')}:${match[2]} น. ตามเวลานิวยอร์ก (ET) ตรงกับ ${thaiDate(thai.date)} เวลา ${thai.time} น. ตามเวลาไทย`
}
// end v1.41.40 (thai labels)

export default function MarketCalendar() {
  const [data, setData] = useState<CalendarResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [windowDays, setWindowDays] = useState<(typeof WINDOWS)[number]>(60)

  const reload = () => {
    setLoading(true)
    setError(null)
    setReloadKey(key => key + 1)
  }

  useEffect(() => {
    let cancelled = false

    fetch('/api/calendar', { cache: 'no-store' })
      .then(async response => {
        const payload = await response.json() as CalendarResponse & { error?: string }
        if (!response.ok) throw new Error(payload.error || 'โหลด Calendar ไม่สำเร็จ')
        return payload
      })
      .then(payload => {
        if (!cancelled) setData(payload)
      })
      .catch(reason => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'โหลด Calendar ไม่สำเร็จ')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => { cancelled = true }
  }, [reloadKey])

  const today = new Date().toISOString().slice(0, 10)
  const visibleEvents = useMemo(() => {
    if (!data) return []
    return data.events.filter(event => {
      return daysBetween(today, event.endDate ?? event.date) >= 0 && daysBetween(today, event.date) <= windowDays
    })
  }, [data, today, windowDays])
  const warnings = [...(data?.warnings ?? []), ...getMacroCoverageWarnings(today, windowDays)]

  if (loading) {
    return <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-6 text-sm text-gray-400">กำลังโหลดปฏิทิน Earnings / CPI / FOMC...</div>
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-5">
        <p className="font-semibold text-red-300">โหลดปฏิทินตลาดไม่สำเร็จ</p>
        <p className="mt-1 text-sm text-gray-300">{error ?? 'ไม่พบข้อมูล'}</p>
        <button type="button" onClick={reload} className="mt-4 rounded-lg bg-gray-800 px-4 py-2 text-sm font-semibold text-white hover:bg-gray-700">ลองใหม่</button>
      </div>
    )
  }

  return (
    <main className="mx-auto max-w-6xl space-y-5">
      <section className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">📅 ปฏิทินตลาด</h1>
          <p className="mt-1 text-sm text-gray-400">Earnings ของหุ้นที่ติดตาม พร้อม US CPI และ FOMC</p>
        </div>
        <div className="flex gap-2">
          <Link href="/alerts" className="rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-xs font-semibold text-gray-300 hover:bg-gray-800">🔔 แจ้งเตือน</Link>
          <button type="button" onClick={reload} className="rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-xs font-semibold text-gray-300 hover:bg-gray-800">↻ รีเฟรช</button>
        </div>
      </section>

      <section className="flex flex-wrap gap-2 rounded-xl border border-gray-800 bg-gray-900/40 p-3">
        {WINDOWS.map(days => (
          <button
            key={days}
            type="button"
            onClick={() => setWindowDays(days)}
            className={`rounded-lg px-3 py-2 text-xs font-semibold ${windowDays === days ? 'bg-blue-600 text-white' : 'bg-gray-950 text-gray-400 hover:bg-gray-800'}`}
          >
            {days} วัน
          </button>
        ))}
      </section>

      {warnings.length > 0 && (
        <section className="rounded-xl border border-yellow-500/30 bg-yellow-500/10 p-4">
          <p className="text-sm font-semibold text-yellow-200">⚠️ คุณภาพข้อมูล</p>
          <ul className="mt-2 space-y-1 text-xs text-yellow-100/80">
            {warnings.map(warning => <li key={warning}>• {warning}</li>)}
          </ul>
        </section>
      )}

      {data.earningsWithoutDate.length > 0 && (
        <p className="text-xs text-gray-400" data-testid="calendar-earnings-without-date">
          ไม่พบวันประกาศงบใน 60 วันข้างหน้า (กองทุน ETF ไม่มีงบ): <span className="font-semibold text-gray-300">{data.earningsWithoutDate.join(', ')}</span>
        </p>
      )}

      <section className="space-y-3">
        {visibleEvents.map(event => {
          const days = daysBetween(today, event.date)
          return (
            <article key={event.id} className="rounded-xl border border-gray-800 bg-gray-900/40 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="min-w-20 rounded-lg border border-gray-800 bg-gray-950 px-3 py-2 text-center">
                    <p className="text-xs text-gray-500">{days < 0 ? 'กำลังประชุม' : days === 0 ? 'วันนี้' : `อีก ${days} วัน`}</p>
                    <p className="mt-1 text-sm font-bold text-white">{thaiDate(event.date)}</p>
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${typeStyle(event.type)}`}>{event.type} · {TYPE_LABEL_TH[event.type]}</span>
                      {event.symbol ? <span className="font-bold text-white">{event.symbol}</span> : null}
                      <h2 className="font-semibold text-gray-200">{eventTitleTh(event)}</h2>
                    </div>
                    {event.endDate ? <p className="mt-1 text-xs text-gray-500">ถึง {thaiDate(event.endDate)}</p> : null}
                    {timingTh(event) ? <p className="mt-1 text-sm text-gray-400">{timingTh(event)}</p> : null}
                    {noteTh(event.note) ? <p className="mt-1 text-xs text-gray-500">{noteTh(event.note)}</p> : null}
                  </div>
                </div>
                <p className="text-xs text-gray-500">Source: {event.source}</p>
              </div>
            </article>
          )
        })}
        {visibleEvents.length === 0 && (
          <div className="rounded-xl border border-gray-800 bg-gray-900/30 p-8 text-center">
            <p className="font-semibold text-gray-300">ไม่มีเหตุการณ์ในช่วง {windowDays} วันข้างหน้า</p>
            <p className="mt-1 text-xs text-gray-500">Earnings จะแสดงเมื่อ Finnhub มีวันที่ประกาศในช่วงที่รองรับ</p>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-gray-800 bg-gray-900/30 p-4 text-xs text-gray-500">
        <p className="font-semibold text-gray-300">แหล่งข้อมูลปฏิทิน</p>
        <p className="mt-2">Earnings: Finnhub · CPI: BLS · FOMC: Federal Reserve</p>
        <p className="mt-1">Macro schedule snapshot ตรวจล่าสุด {data.calendarMetadata.macroScheduleVerifiedAt}; CPI ครอบคลุมถึง {data.calendarMetadata.cpiCoverageThrough}, FOMC ถึง {data.calendarMetadata.fomcCoverageThrough}</p>
        <p className="mt-1">{noteTh(data.calendarMetadata.note)}</p>
        <p className="mt-1">หน้าปฏิทินเป็นแบบอ่านอย่างเดียว และไม่สร้างคำสั่งซื้อขายอัตโนมัติ</p>
      </section>
    </main>
  )
}

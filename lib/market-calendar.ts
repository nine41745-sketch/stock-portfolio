export type CalendarEventType = 'EARNINGS' | 'CPI' | 'FOMC'

export interface MarketCalendarEvent {
  id: string
  type: CalendarEventType
  date: string
  endDate: string | null
  title: string
  symbol: string | null
  timing: string | null
  importance: 'HIGH' | 'MEDIUM'
  source: 'Finnhub' | 'BLS' | 'Federal Reserve'
  note: string | null
}

const MACRO_EVENTS: MarketCalendarEvent[] = [
  {
    id: 'cpi-2026-09-11',
    type: 'CPI',
    date: '2026-09-11',
    endDate: null,
    title: 'US CPI — August 2026',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'fomc-2026-09-15',
    type: 'FOMC',
    date: '2026-09-15',
    endDate: '2026-09-16',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Sep 16 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'Two-day meeting; SEP meeting.',
  },
  {
    id: 'cpi-2026-10-14',
    type: 'CPI',
    date: '2026-10-14',
    endDate: null,
    title: 'US CPI — September 2026',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'fomc-2026-10-27',
    type: 'FOMC',
    date: '2026-10-27',
    endDate: '2026-10-28',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Oct 28 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'Two-day meeting.',
  },
  {
    id: 'cpi-2026-11-10',
    type: 'CPI',
    date: '2026-11-10',
    endDate: null,
    title: 'US CPI — October 2026',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'fomc-2026-12-08',
    type: 'FOMC',
    date: '2026-12-08',
    endDate: '2026-12-09',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Dec 9 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'Two-day meeting; SEP meeting.',
  },
  {
    id: 'cpi-2026-12-10',
    type: 'CPI',
    date: '2026-12-10',
    endDate: null,
    title: 'US CPI — November 2026',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'fomc-2027-01-26',
    type: 'FOMC',
    date: '2027-01-26',
    endDate: '2027-01-27',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Jan 27 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'Tentative until confirmed by the preceding meeting.',
  },
  {
    id: 'fomc-2027-03-16',
    type: 'FOMC',
    date: '2027-03-16',
    endDate: '2027-03-17',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Mar 17 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'SEP meeting; tentative until confirmed.',
  },
  {
    id: 'fomc-2027-04-27',
    type: 'FOMC',
    date: '2027-04-27',
    endDate: '2027-04-28',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Apr 28 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'Tentative until confirmed.',
  },
  {
    id: 'fomc-2027-06-08',
    type: 'FOMC',
    date: '2027-06-08',
    endDate: '2027-06-09',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Jun 9 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'SEP meeting; tentative until confirmed.',
  },
  {
    id: 'fomc-2027-07-27',
    type: 'FOMC',
    date: '2027-07-27',
    endDate: '2027-07-28',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Jul 28 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'Tentative until confirmed.',
  },
  {
    id: 'fomc-2027-09-14',
    type: 'FOMC',
    date: '2027-09-14',
    endDate: '2027-09-15',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Sep 15 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'SEP meeting; tentative until confirmed.',
  },
  {
    id: 'fomc-2027-10-26',
    type: 'FOMC',
    date: '2027-10-26',
    endDate: '2027-10-27',
    title: 'FOMC Strategy Meeting',
    symbol: null,
    timing: null,
    importance: 'MEDIUM',
    source: 'Federal Reserve',
    note: 'Policy strategy discussion; no rate decision is scheduled.',
  },
  {
    id: 'fomc-2027-11-16',
    type: 'FOMC',
    date: '2027-11-16',
    endDate: '2027-11-17',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Nov 17 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'SEP meeting; tentative until confirmed.',
  },
  {
    id: 'fomc-2028-01-25',
    type: 'FOMC',
    date: '2028-01-25',
    endDate: '2028-01-26',
    title: 'FOMC Meeting',
    symbol: null,
    timing: 'Decision Jan 26 · 14:00 ET',
    importance: 'HIGH',
    source: 'Federal Reserve',
    note: 'Tentative until confirmed.',
  },
  // BLS CPI schedule for 2027: https://www.bls.gov/schedule/news_release/cpi.htm
  {
    id: 'cpi-2027-01-13',
    type: 'CPI',
    date: '2027-01-13',
    endDate: null,
    title: 'US CPI — December 2026',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-02-11',
    type: 'CPI',
    date: '2027-02-11',
    endDate: null,
    title: 'US CPI — January 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-03-10',
    type: 'CPI',
    date: '2027-03-10',
    endDate: null,
    title: 'US CPI — February 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-04-13',
    type: 'CPI',
    date: '2027-04-13',
    endDate: null,
    title: 'US CPI — March 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-05-12',
    type: 'CPI',
    date: '2027-05-12',
    endDate: null,
    title: 'US CPI — April 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-06-10',
    type: 'CPI',
    date: '2027-06-10',
    endDate: null,
    title: 'US CPI — May 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-07-14',
    type: 'CPI',
    date: '2027-07-14',
    endDate: null,
    title: 'US CPI — June 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-08-11',
    type: 'CPI',
    date: '2027-08-11',
    endDate: null,
    title: 'US CPI — July 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-09-14',
    type: 'CPI',
    date: '2027-09-14',
    endDate: null,
    title: 'US CPI — August 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-10-14',
    type: 'CPI',
    date: '2027-10-14',
    endDate: null,
    title: 'US CPI — September 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-11-10',
    type: 'CPI',
    date: '2027-11-10',
    endDate: null,
    title: 'US CPI — October 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
  {
    id: 'cpi-2027-12-10',
    type: 'CPI',
    date: '2027-12-10',
    endDate: null,
    title: 'US CPI — November 2027',
    symbol: null,
    timing: '08:30 ET',
    importance: 'HIGH',
    source: 'BLS',
    note: 'Official BLS release schedule; schedule may change.',
  },
]

function parseDateOnly(date: string): number {
  const [year, month, day] = date.split('-').map(Number)
  return Date.UTC(year, month - 1, day)
}

export function daysBetween(fromDate: string, toDate: string): number {
  return Math.round((parseDateOnly(toDate) - parseDateOnly(fromDate)) / 86400000)
}

export function getMacroEvents(fromDate: string, windowDays = 120): MarketCalendarEvent[] {
  return MACRO_EVENTS
    .filter(event => {
      // a two-day meeting stays listed until its last day, when the decision is announced
      return daysBetween(fromDate, event.endDate ?? event.date) >= 0 && daysBetween(fromDate, event.date) <= windowDays
    })
    .map(event => ({ ...event }))
}

export function makeEarningsEvent(
  symbol: string,
  earnings: { date: string; daysUntil: number; hour: string | null },
): MarketCalendarEvent {
  const timing = earnings.hour === 'bmo'
    ? 'Before market open'
    : earnings.hour === 'amc'
      ? 'After market close'
      : earnings.hour === 'dmh'
        ? 'During market hours'
        : null

  return {
    id: `earnings-${symbol.toUpperCase()}-${earnings.date}`,
    type: 'EARNINGS',
    date: earnings.date,
    endDate: null,
    title: `${symbol.toUpperCase()} Earnings`,
    symbol: symbol.toUpperCase(),
    timing,
    importance: 'MEDIUM',
    source: 'Finnhub',
    note: 'Company earnings calendar; verify close to the event because schedules can change.',
  }
}

export function sortCalendarEvents(events: MarketCalendarEvent[]): MarketCalendarEvent[] {
  const typeOrder: Record<CalendarEventType, number> = { FOMC: 0, CPI: 1, EARNINGS: 2 }
  return [...events].sort((a, b) =>
    a.date.localeCompare(b.date)
    || typeOrder[a.type] - typeOrder[b.type]
    || (a.symbol ?? '').localeCompare(b.symbol ?? '')
  )
}

export const MARKET_CALENDAR_METADATA = {
  macroScheduleVerifiedAt: '2026-12-24',
  cpiCoverageThrough: '2027-12-10',
  fomcCoverageThrough: '2028-01-26',
  note: 'Macro dates are a static snapshot of official published schedules; re-check official sources before acting.',
} as const

// v1.44.11: the saved CPI/FOMC dates end some day. When the chosen view goes past them, say so instead of silently showing no event.
export function getMacroCoverageWarnings(today: string, windowDays: number): string[] {
  const schedules = [
    ['CPI', MARKET_CALENDAR_METADATA.cpiCoverageThrough],
    ['FOMC', MARKET_CALENDAR_METADATA.fomcCoverageThrough],
  ] as const
  return schedules
    .filter(([, through]) => daysBetween(today, through) < windowDays)
    .map(([name, through]) => `ตาราง ${name} ที่บันทึกไว้มีถึง ${through} รายการหลังจากนั้นยังไม่ขึ้นในช่วงที่เลือก`)
}

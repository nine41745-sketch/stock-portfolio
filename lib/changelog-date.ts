/** Formats known provenance labels without changing or inventing timestamps. */
export function formatChangelogDate(value: string): string {
  const match = value.match(/^Development History — (Feature commit|Preview alias) (\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?) (\+07:00|ICT) \(ไม่ใช่ Production\)$/)
  if (!match) return value
  const label = match[1] === 'Feature commit' ? 'เวลาพัฒนา' : 'เวลา Preview'
  return `${match[2]} ICT · ${label} (ไม่ใช่เวลา Production)`
}

export type ChangelogTimeTone = 'production' | 'pending' | 'development'

export interface ChangelogTime {
  label: string
  tone: ChangelogTimeTone
}

const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']

/** "2026-12-11" + optional "22:52" (already Bangkok time) -> "11 ธ.ค. 2569 22:52 น." */
function thaiDateTime(ymd: string, hm?: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const date = `${d} ${THAI_MONTHS[m - 1]} ${y + 543}`
  return hm ? `${date} ${hm} น.` : date
}

/** UTC ISO time -> Bangkok "11 ธ.ค. 2569 22:52 น." (Bangkok has no daylight saving: always UTC+7). */
function thaiFromUtc(iso: string): string | null {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  const bkk = new Date(ms + 7 * 60 * 60 * 1000).toISOString()
  return thaiDateTime(bkk.slice(0, 10), bkk.slice(11, 16))
}

/**
 * Short Thai time line for the update history. A recorded Production time wins;
 * otherwise the entry's own time is shown with what it really is (development or Preview).
 * Never invents a time: text it cannot read is returned as written.
 * isNewest: only the newest entry can still be waiting for release.
 */
export function describeChangelogTime(value: string, releasedAt?: string, isNewest = true): ChangelogTime {
  const released = releasedAt ? thaiFromUtc(releasedAt) : null
  if (released) return { label: `ขึ้นระบบ ${released}`, tone: 'production' }
  // An older entry still marked Unreleased has shipped since (newer versions exist), but its time was never recorded
  if (value.startsWith('Unreleased')) return isNewest ? { label: 'รอขึ้นระบบ', tone: 'pending' } : { label: 'ไม่มีบันทึกเวลา', tone: 'development' }
  const match = value.match(/(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2})(?::\d{2})?)?/)
  if (!match) return { label: value, tone: 'development' }
  const when = thaiDateTime(match[1], match[2])
  if (/· Production$/.test(value)) return { label: `ขึ้นระบบ ${when}`, tone: 'production' }
  if (value.includes('Preview alias')) return { label: `ขึ้น Preview ${when}`, tone: 'development' }
  if (value.startsWith('เวลาเดิมใน Changelog')) return { label: `บันทึก ${when}`, tone: 'development' }
  return { label: `พัฒนาเสร็จ ${when}`, tone: 'development' }
}

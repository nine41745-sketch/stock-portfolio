import assert from 'node:assert/strict'
import fs from 'node:fs'
import { formatChangelogDate } from '../lib/changelog-date.ts'
assert.equal(formatChangelogDate('Development History — Feature commit 2026-10-29 13:07:20 +07:00 (ไม่ใช่ Production)'), '2026-10-29 13:07:20 ICT · เวลาพัฒนา (ไม่ใช่เวลา Production)')
assert.equal(formatChangelogDate('Development History — Preview alias 2026-10-17 15:07 ICT (ไม่ใช่ Production)'), '2026-10-17 15:07 ICT · เวลา Preview (ไม่ใช่เวลา Production)')
assert.equal(formatChangelogDate('2026-10-23 03:55 ICT · Production'), '2026-10-23 03:55 ICT · Production')
assert.equal(formatChangelogDate('ข้อมูลเวลาไม่ทราบ'), 'ข้อมูลเวลาไม่ทราบ')
// v1.41.71: every release from v1.41.61 on must carry the real commit time (rule: Feature commit YYYY-MM-DD HH:MM:SS +07:00)
const timedChangelogs = fs.readdirSync('config').filter(name => /^changelog-v141(6[1-9]|[7-9]\d)\.ts$/.test(name))
assert.ok(timedChangelogs.length >= 11, 'the timed changelog files are found')
for (const name of timedChangelogs) {
  const dateLine = fs.readFileSync(`config/${name}`, 'utf8').match(/date: '([^']*)'/)?.[1] ?? ''
  assert.match(dateLine, /^Development History — Feature commit \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \+07:00 \(ไม่ใช่ Production\)$/, `${name} must show the real commit time`)
  assert.match(formatChangelogDate(dateLine), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} ICT · /, `${name} must format as a dated development time`)
}

// v1.42.6: the update history shows a short Thai time and the real Production time when recorded
const { describeChangelogTime } = await import('../lib/changelog-date.ts')
const { PRODUCTION_RELEASED_AT } = await import('../config/production-releases.ts')
assert.deepEqual(describeChangelogTime('Development History — Feature commit 2026-12-11 (ไม่ใช่ Production)', '2026-12-11T15:52:02Z'), { label: 'ขึ้นระบบ 11 ธ.ค. 2569 22:52 น.', tone: 'production' })
assert.deepEqual(describeChangelogTime('x', '2026-12-10T20:21:21Z'), { label: 'ขึ้นระบบ 11 ธ.ค. 2569 03:21 น.', tone: 'production' }, 'UTC evening rolls over to the next Bangkok day')
assert.deepEqual(describeChangelogTime('Development History — Feature commit 2026-10-29 13:07:20 +07:00 (ไม่ใช่ Production)'), { label: 'พัฒนาเสร็จ 29 ต.ค. 2569 13:07 น.', tone: 'development' })
assert.deepEqual(describeChangelogTime('Development History — Feature commit 2026-12-11 (ไม่ใช่ Production)'), { label: 'พัฒนาเสร็จ 11 ธ.ค. 2569', tone: 'development' }, 'a date without a time never gains one')
assert.deepEqual(describeChangelogTime('Development History — Preview alias 2026-10-17 15:07 ICT (ไม่ใช่ Production)'), { label: 'ขึ้น Preview 17 ต.ค. 2569 15:07 น.', tone: 'development' })
assert.deepEqual(describeChangelogTime('2026-10-23 03:55 ICT · Production'), { label: 'ขึ้นระบบ 23 ต.ค. 2569 03:55 น.', tone: 'production' })
assert.deepEqual(describeChangelogTime('2026-08-28 02:04 ICT'), { label: 'พัฒนาเสร็จ 28 ส.ค. 2569 02:04 น.', tone: 'development' })
assert.deepEqual(describeChangelogTime('Unreleased — รอเผยแพร่ Production'), { label: 'รอขึ้นระบบ', tone: 'pending' })
assert.deepEqual(describeChangelogTime('Unreleased — รอเผยแพร่ Production', undefined, false), { label: 'ไม่มีบันทึกเวลา', tone: 'development' }, 'an older entry left as Unreleased (v1.41.0, v1.41.1) is not shown as still pending')
assert.deepEqual(describeChangelogTime('ข้อมูลเวลาไม่ทราบ'), { label: 'ข้อมูลเวลาไม่ทราบ', tone: 'development' })
assert.deepEqual(describeChangelogTime('2026-08-28 02:04 ICT', 'not a time'), { label: 'พัฒนาเสร็จ 28 ส.ค. 2569 02:04 น.', tone: 'development' }, 'a bad release time falls back')
// every recorded Production time matches a Promoted line in docs/RELEASE_STATUS.md (no invented times)
const releaseStatus = fs.readFileSync('docs/RELEASE_STATUS.md', 'utf8')
for (const [version, iso] of Object.entries(PRODUCTION_RELEASED_AT)) {
  assert.match(iso, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, `${version} uses a UTC time`)
  assert.ok(releaseStatus.includes(`- Promoted: **${iso}`), `${version} time ${iso} is a recorded Promote`)
}
for (const version of ['v1.47.4', 'v1.47.3', 'v1.47.2', 'v1.47.1', 'v1.47.0', 'v1.46.2', 'v1.46.1', 'v1.46.0', 'v1.45.4', 'v1.45.3', 'v1.45.2', 'v1.45.1', 'v1.45.0', 'v1.44.11', 'v1.44.10', 'v1.44.9', 'v1.44.8', 'v1.44.7', 'v1.44.6', 'v1.44.5', 'v1.44.4', 'v1.44.3', 'v1.44.2', 'v1.44.1', 'v1.44.0', 'v1.43.10', 'v1.43.9', 'v1.43.8', 'v1.43.7', 'v1.43.6', 'v1.43.5', 'v1.43.4', 'v1.43.3', 'v1.43.2', 'v1.43.1', 'v1.43.0', 'v1.42.6', 'v1.42.5', 'v1.42.2', 'v1.41.78', 'v1.41.66']) assert.ok(PRODUCTION_RELEASED_AT[version], `${version} has its Production time`)
assert.equal(PRODUCTION_RELEASED_AT['v1.47.6'], undefined, 'the version being released has no Production time yet')
const header = fs.readFileSync('components/navigation/HeaderParts.tsx', 'utf8')
assert.ok(header.includes('describeChangelogTime(entry.date, PRODUCTION_RELEASED_AT[entry.version], index === 0)'), 'the history uses the recorded Production time and only the newest entry can be pending')
assert.ok(header.includes('<span className="min-w-0 [overflow-wrap:anywhere]">{c}</span>'), 'long words such as /api/... lists wrap instead of widening the window')
assert.ok(header.includes('changelog.slice(0, shown)') && header.includes('const CHANGELOG_PAGE_SIZE = 10'), 'the history opens with the newest 10 versions')
assert.ok(header.includes('แสดงเวอร์ชันเก่ากว่า'), 'older versions stay one click away')
assert.ok(header.includes("entry.notes.join(' · ')"), 'technical notes are shown small')
for (const n of ['1420', '1421', '1422', '1423', '1424', '1425']) {
  const text = fs.readFileSync(`config/changelog-v${n}.ts`, 'utf8')
  assert.ok(/\n  notes: \[\r?\n    'แสดงผลอย่างเดียว|\n  notes: \[\r?\n    '(ปรับจาก|ใช้วงแหวน)/.test(text), `v${n} keeps its technical lines as notes`)
}
console.log('PASS changelog date formatting')

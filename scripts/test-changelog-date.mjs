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
console.log('PASS changelog date formatting')

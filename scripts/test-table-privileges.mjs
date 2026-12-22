// v1.44.9: the database gives the signed-in role only the privileges listed in the migration.
// This test fails when app code needs one that is not granted, so the gap shows up here and not as a broken save button.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const migration = read('supabase/migration_table_privileges_v1.44.9.sql')
const verifier = read('supabase/verify_table_privileges_v1.44.9.sql')
const matrixText = migration.match(/set_config\('stock_tp\.matrix', '(\{.*?\})', true\)/)?.[1]
assert.ok(matrixText, 'the migration declares its privilege matrix')
assert.equal(verifier.match(/m jsonb := '(\{.*?\})'/)?.[1], matrixText, 'migration and verifier use the same matrix')
const matrix = JSON.parse(matrixText)
assert.equal(Object.keys(matrix).length, 12)

// The GRANT statements say the same as the matrix, and nothing is granted to anon.
const granted = Object.fromEntries(Object.keys(matrix).map(table => [table, []]))
const statements = migration.replace(/^\s*--.*$/gm, '')
for (const [, privileges, tables] of statements.matchAll(/^GRANT ([A-Z, ]+) ON TABLE ([^;]+?) TO authenticated;/gm)) {
  for (const table of tables.split(',')) granted[table.trim().replace('public.', '')].push(...privileges.split(',').map(p => p.trim()))
}
assert.deepEqual(granted, matrix, 'GRANT statements match the matrix')
assert.equal((statements.match(/^\s*GRANT /gm) ?? []).length, 5, 'no other GRANT in the migration')
const revoked = [...statements.match(/^REVOKE ALL ON TABLE([\s\S]+?)FROM PUBLIC, anon, authenticated;/m)[1].matchAll(/public\.(\w+)/g)].map(m => m[1])
assert.deepEqual(revoked.sort(), Object.keys(matrix).sort(), 'every table in the matrix is closed first')
assert.deepEqual([matrix.user_pin_security, matrix.price_cache], [[], []], 'clients never reach the PIN table')
assert.doesNotMatch(statements, /\b(?:DELETE FROM|TRUNCATE TABLE|DROP TABLE|INSERT INTO|UPDATE public)\b/, 'the migration never touches rows')

// Tables narrowed by earlier migrations: signed-in users may only read them, or not reach them at all.
const all = { ...matrix, portfolio_transactions: [], trade_plans: [], portfolio_allocation_targets: ['SELECT'], portfolio_capital_movements: ['SELECT'], portfolio_transaction_times: ['SELECT'], analysis_cron_runs: ['SELECT'] }
const NEEDS = { select: ['SELECT'], insert: ['INSERT'], update: ['SELECT', 'UPDATE'], upsert: ['SELECT', 'INSERT', 'UPDATE'], delete: ['SELECT', 'DELETE'] }
// Helpers that receive the server client as a parameter.
const SERVER_PARAMS = { 'lib/cron-run-status.ts': ['client'], 'lib/synced-trade-context.ts': ['serviceClient'] }

function problems(file, source) {
  const found = []
  const server = new Set([...(SERVER_PARAMS[file] ?? []), ...[...source.matchAll(/(?:const|let) (\w+) = (?:await )?createServiceClient\(/g)].map(m => m[1])])
  const user = new Set([...source.matchAll(/(?:const|let) (\w+) = (?:await )?createClient\(/g)].map(m => m[1]))
  for (const name of server) if (user.has(name)) found.push(`${file}: "${name}" is both a server and a user client; use two names`)
  let calls = 0
  for (const m of source.matchAll(/([\w$.]+)\s*\.from\(\s*([^)]*?)\s*\)(?:\s*\.(\w+)\()?/g)) {
    const [, client, argument, operation] = m
    if (/^(?:Array|Buffer|Object|\w+Array)$/.test(client)) continue
    const where = `${file}:${source.slice(0, m.index).split('\n').length}`
    const table = argument.match(/^['"](\w+)['"]$/)?.[1]
    if (!table) { found.push(`${where}: table name must be a plain string`); continue }
    calls++
    if (!all[table]) { found.push(`${where}: ${table} is not in the privilege list`); continue }
    if (!NEEDS[operation]) { found.push(`${where}: call select/insert/update/upsert/delete right after from('${table}')`); continue }
    if (server.has(client)) continue
    const missing = NEEDS[operation].filter(p => !all[table].includes(p))
    if (missing.length) found.push(`${where}: signed-in users have no ${missing.join('/')} on ${table}`)
  }
  return { found, calls }
}

const files = ['app', 'lib', 'components'].flatMap(dir => fs.readdirSync(dir, { recursive: true }).map(f => path.posix.join(dir, String(f).replaceAll('\\', '/')))).filter(f => /\.(?:ts|tsx)$/.test(f))
const results = files.map(f => problems(f, read(f)))
assert.deepEqual(results.flatMap(r => r.found), [], 'app code stays inside the granted privileges')
const calls = results.reduce((sum, r) => sum + r.calls, 0)
assert.ok(calls >= 60, `the scan found the app's table calls (${calls})`)

// The scan itself notices what it should.
const sample = (code, file = 'app/x.ts') => problems(file, code).found.length
assert.equal(sample("const supabase = await createClient()\nawait supabase.from('holdings').insert(row)"), 1)
assert.equal(sample("const supabase = await createClient()\nawait supabase\n  .from('user_settings')\n  .delete()"), 1)
assert.equal(sample("const db = await createClient()\nawait db.from('user_pin_security').select('*')"), 1)
assert.equal(sample("await context.supabase.from('daily_analyses').upsert(row)"), 1)
assert.equal(sample('await supabase.from(tableName).select()'), 1)
assert.equal(sample("await supabase.from('brand_new').select()"), 1)
assert.equal(sample("const service = await createServiceClient()\nawait service.from('user_pin_security').update(row)"), 0)
assert.equal(sample("await supabase.from('holdings').update(row); Array.from(rows)"), 0)

// The disposable browser-QA database gets the same privileges, after the older file.
const bootstrap = read('scripts/qa/bootstrap-local-supabase.sh')
const order = ['verify_least_privilege.sql', 'migration_table_privileges_v1.44.9.sql', 'verify_table_privileges_v1.44.9.sql'].map(f => bootstrap.lastIndexOf('< supabase/' + f))
assert.ok(order[0] >= 0 && order[1] > order[0] && order[2] > order[1], 'local bootstrap applies and verifies the table privileges last')

console.log(`✓ Table privileges: ${calls} table calls in ${files.length} files stay inside the granted privileges`)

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

// Rollback starts with the verifier's own check of what the migration changed.
const guard = verifier.match(/DO \$verify\$[\s\S]+?\n\$verify\$;\n/)?.[0]
assert.ok(guard && read('supabase/rollback_table_privileges_v1.44.9.sql').includes(guard), 'rollback guard and verifier are the same block')

// Tables narrowed by earlier migrations: signed-in users may only read them, or not reach them at all.
const all = { ...matrix, ...JSON.parse(verifier.match(/others jsonb := '(\{.*?\})'/)[1]) }
assert.equal(Object.keys(all).length, 18)
// v1.46.0: created with no client access at all; the server reads it and only two database functions write it.
const splitTable = read('supabase/migration_stock_splits_v1.46.0.sql')
assert.ok(splitTable.includes('REVOKE ALL ON TABLE public.portfolio_stock_splits FROM PUBLIC, anon, authenticated, service_role;')
  && [...splitTable.matchAll(/GRANT [\s\S]*?;/g)].map(m => m[0].replace(/\(.*\)/, '')).join('|')
    === 'GRANT SELECT ON TABLE public.portfolio_stock_splits TO service_role;|GRANT EXECUTE ON FUNCTION public.record_stock_split TO service_role;|GRANT EXECUTE ON FUNCTION public.undo_stock_split TO service_role;', 'stock splits are closed to clients')
all.portfolio_stock_splits = []
const NEEDS = { select: ['SELECT'], insert: ['INSERT'], update: ['SELECT', 'UPDATE'], upsert: ['SELECT', 'INSERT', 'UPDATE'], delete: ['SELECT', 'DELETE'] }
// Database functions the signed-in role may call; every other one is for the server client.
const USER_RPC = ['get_track_record']
// Helpers that receive the server client as a parameter; their callers must pass one.
const SERVER_HELPERS = ['recordCronRuns', 'loadLatestSyncedTrades', 'loadRecordedSplits', 'loadSplitState', 'withTradeTimes', 'loadUndatedTrades', 'savePriceJump', 'loadLatestStoredAnalyses', 'loadUncheckedJumps']
const SERVER_PARAMS = { 'lib/cron-run-status.ts': ['client'], 'lib/synced-trade-context.ts': ['serviceClient'], 'lib/stock-splits-server.ts': ['service'] }

const BUILT_IN = /^(?:Array|Buffer|Object|\w+Array)$/

// The scan reads text, not types, so database calls must keep one plain shape: client.from('table').select(...) and client.rpc('name', ...).
// Anything else is reported instead of being skipped.
function problems(file, source) {
  const found = [], params = SERVER_PARAMS[file] ?? []
  const at = index => `${file}:${source.slice(0, index).split('\n').length}`
  const server = new Set([...params, ...[...source.matchAll(/(?:const|let) (\w+) = (?:await )?createServiceClient\(/g)].map(m => m[1])])
  for (const name of server) {
    // A server client's name may not be bound to anything else in the same file.
    const created = [...source.matchAll(new RegExp(`\\b${name} = (?:await )?createServiceClient\\(`, 'g'))].length
    const assigned = [...source.matchAll(new RegExp(`(?<![.\\w])${name}\\s*=(?![=>])`, 'g'))].length
    const destructured = new RegExp(`\\{[^{}]*\\b${name}\\b[^{}]*\\}\\s*=(?![=>])`).test(source)
    const parameter = !params.includes(name) && new RegExp(`[(,]\\s*${name}\\??\\s*:\\s*(?:SupabaseClient|Awaited|ReturnType|any\\b)`).test(source)
    if (assigned !== created || destructured || parameter) found.push(`${file}: "${name}" is a server client and something else; use two names`)
  }
  let calls = 0
  const seen = new Set()
  for (const m of source.matchAll(/([\w$.]+)\s*\.from\(\s*([^)]*?)\s*\)(?:\s*\.(\w+)\()?/g)) {
    const [text, client, argument, operation] = m
    seen.add(m.index + text.indexOf('.from(', client.length))
    if (BUILT_IN.test(client)) continue
    const where = at(m.index), table = argument.match(/^['"](\w+)['"]$/)?.[1]
    if (!table) { found.push(`${where}: table name must be a plain string`); continue }
    calls++
    if (!all[table]) { found.push(`${where}: ${table} is not in the privilege list`); continue }
    if (!NEEDS[operation]) { found.push(`${where}: call select/insert/update/upsert/delete right after from('${table}')`); continue }
    if (server.has(client)) continue
    const missing = NEEDS[operation].filter(p => !all[table].includes(p))
    if (missing.length) found.push(`${where}: signed-in users have no ${missing.join('/')} on ${table}`)
  }
  for (const m of source.matchAll(/([\w$.]+)\s*\.rpc\(\s*['"](\w+)['"]/g)) {
    seen.add(m.index + m[0].indexOf('.rpc(', m[1].length))
    if (!server.has(m[1]) && !USER_RPC.includes(m[2])) found.push(`${at(m.index)}: signed-in users may not call ${m[2]}`)
  }
  // step.from is a field of the decision trace (lib/analysis-execution-guard.ts); reading it is not a call.
  for (const m of source.matchAll(/(?<!\bstep(?=\.from\b(?!\s*[(<])))\.\s*(?:from|rpc)\b/g)) if (!seen.has(m.index)) found.push(`${at(m.index)}: write it as client.from('table').operation(...) or client.rpc('name', ...)`)
  for (const m of source.matchAll(/\[\s*['"`](?:from|rpc|schema)['"`]\s*\]|\{[^{}]*\b(?:from|rpc|schema)\b[^{}]*\}\s*=(?![=>])|\.schema\(/g)) found.push(`${at(m.index)}: reach the database only through client.from and client.rpc`)
  // An embedded select ("*, other_table(*)") reads a second table that this scan would not see.
  for (const m of source.matchAll(/\.select\(\s*(?:(['"`])([^'"`]*)\1|(\w+)|([^\s)]))/g)) {
    const columns = m[1] ? m[2] : m[3] ? source.match(new RegExp(`const ${m[3]}\\s*=\\s*(['"\`])([^'"\`]*)\\1\\s*(?:;|\\n)`))?.[2] : undefined
    if (columns === undefined || /[($]/.test(columns)) found.push(`${at(m.index)}: select a plain column list from one table`)
  }
  for (const m of source.matchAll(new RegExp(`(?<!function )\\b(?:${SERVER_HELPERS.join('|')})\\(\\s*([\\w$.]*)`, 'g'))) if (!server.has(m[1])) found.push(`${at(m.index)}: pass the server client`)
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
// Shapes the scan cannot follow are reported, never skipped.
const user = 'const supabase = await createClient()\n', service = 'const service = await createServiceClient()\n'
for (const code of [
  "(await createClient()).from('holdings').insert(row)", user + "supabase?.from('holdings').insert(row)", user + "supabase!.from('holdings').insert(row)",
  user + "supabase.schema('public').from('holdings').insert(row)", user + "supabase.from<Row>('holdings').insert(row)", user + 'const { from } = supabase',
  "ctx['db'].from('holdings').insert(row)", "supabase['from']('holdings').insert(row)", user + "const table = supabase.from\ntable('holdings')",
  service + "const { service } = await context()\nservice.from('holdings').insert(row)", 'let service = await createServiceClient()\nservice = await createClient()',
  service + 'function save(service: SupabaseClient) {}', service + 'const db = service\n' + "db.from('user_pin_security').select('user_id')",
  user + "supabase.from('holdings').select('id, trade_plans(*)')", user + "supabase.from('holdings').select(COLUMNS)", user + "supabase.from('holdings').select(`id, ${more}`)",
  "step.from('holdings')",
  user + "supabase.rpc('get_decrypted_holdings', args)", user + 'supabase.rpc(name)', user + "supabase?.rpc('get_track_record')", user + 'await recordCronRuns(supabase, rows)',
]) assert.ok(sample(code) >= 1, 'the scan must report: ' + code)
for (const code of [
  'if (step.from === step.to) return { action: step.from }',
  service + "service.rpc('get_decrypted_holdings', args); await recordCronRuns(service, rows)", user + "supabase.rpc('get_track_record', args)",
  "const COLUMNS = 'id,symbol'\n" + user + "supabase\n  .from('holdings')\n  .select(COLUMNS)", "const from = new Date(); url.searchParams.get('from'); from.setDate(1); Uint8Array.from(x)",
]) assert.deepEqual(problems('app/x.ts', code).found, [], 'the scan must accept: ' + code)

// The disposable browser-QA database gets the same privileges, after the older file.
const bootstrap = read('scripts/qa/bootstrap-local-supabase.sh')
const order = ['verify_least_privilege.sql', 'migration_table_privileges_v1.44.9.sql', 'verify_table_privileges_v1.44.9.sql'].map(f => bootstrap.lastIndexOf('< supabase/' + f))
assert.ok(order[0] >= 0 && order[1] > order[0] && order[2] > order[1], 'local bootstrap applies and verifies the table privileges last')

console.log(`✓ Table privileges: ${calls} table calls in ${files.length} files stay inside the granted privileges`)

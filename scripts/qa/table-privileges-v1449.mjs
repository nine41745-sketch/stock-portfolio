// Disposable local PostgreSQL only: synthetic rows, no network, no URL or credential accepted.
// Usage (Node 22, local Docker, postgres:17 image present): node scripts/qa/table-privileges-v1449.mjs --run-local-synthetic
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { assertOwned } from './recovery-safety.mjs'
import { assertLocalDockerEndpoint } from './database-lp-safety.mjs'

assert.equal(process.versions.node.split('.')[0], '22', 'Node.js 22.x required')
assert.deepEqual(process.argv.slice(2), ['--run-local-synthetic'])
const root = fileURLToPath(new URL('../../', import.meta.url))
assert.ok(!existsSync(join(root, 'supabase/.temp/project-ref')), 'Cloud link forbidden')
assert.ok(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT, 'Docker overrides forbidden')

const run = randomUUID(), name = `stock-tp-${run}`
let endpoint, resource, stage = 'preflight', failure
const file = path => readFileSync(join(root, path), 'utf8')
function docker(args, input, allowFailure = false) {
  const r = spawnSync('docker', endpoint ? ['--host', endpoint, ...args] : args, { input, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 32 * 1024 * 1024 })
  if (!allowFailure) assert.ok(!r.error && r.status === 0, `Docker failed at ${stage}: ${r.error?.code ?? r.status}; ${r.stderr?.slice(-900)}`)
  return r
}
const psql = (user, text, allowFailure) => docker(['exec', '-i', resource.id, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', 'postgres'], '\\set VERBOSITY verbose\n' + text, allowFailure)
// As on Supabase: postgres owns the schema but is NOT a superuser.
const admin = text => psql('supabase_admin', text).stdout.trim()
const sql = text => psql('postgres', text).stdout.trim()
function refused(text, message) {
  const r = psql('postgres', text, true)
  assert.notEqual(r.status, 0, 'Expected refusal: ' + message)
  assert.match(r.stderr, message)
}
const pass = label => console.log('PASS ' + label)

const FULL = ['DELETE', 'INSERT', 'MAINTAIN', 'REFERENCES', 'SELECT', 'TRIGGER', 'TRUNCATE', 'UPDATE']
// Client privileges read from the Production catalog on 2026-12-23 (metadata only).
const OPEN_TO_BOTH = ['daily_analyses', 'holdings', 'manual_latest_analyses', 'price_cache', 'scratchpad_notes', 'user_pin_security', 'user_settings', 'watchlist']
const OPEN_TO_SIGNED_IN = ['portfolios', 'portfolio_investment_rules', 'portfolio_watchlist_collections', 'portfolio_watchlist_items']
const OTHER = { portfolio_transactions: [], trade_plans: [], portfolio_allocation_targets: ['SELECT'], portfolio_capital_movements: ['SELECT'], portfolio_transaction_times: ['SELECT'], analysis_cron_runs: ['SELECT'] }
const TARGET = {
  daily_analyses: ['SELECT'], manual_latest_analyses: ['SELECT'], watchlist: ['SELECT'], holdings: ['DELETE', 'SELECT', 'UPDATE'],
  user_settings: ['INSERT', 'SELECT', 'UPDATE'], scratchpad_notes: ['INSERT', 'SELECT', 'UPDATE'], portfolios: ['INSERT', 'SELECT'],
  portfolio_investment_rules: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], portfolio_watchlist_collections: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
  portfolio_watchlist_items: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], user_pin_security: [], price_cache: [],
}
const snapshot = () => JSON.parse(sql(file('supabase/snapshot_table_privileges_v1.44.9.sql')))
const matrix = role => JSON.parse(sql(`SELECT jsonb_object_agg(c.relname, (SELECT coalesce(jsonb_agg(p ORDER BY p), '[]') FROM unnest(ARRAY['${FULL.join("','")}']) p WHERE has_table_privilege('${role}', c.oid, p)))
  FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`))
const rows = () => sql(Object.keys({ ...TARGET, ...OTHER }).map(t => `SELECT '${t}', count(*), md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM public.${t} x;`).join('\n'))

const A = 'a1350000-0000-4000-8000-000000000001', B = 'a1350000-0000-4000-8000-000000000002'
const PA = 'b1350000-0000-4000-8000-000000000001', PB = 'b1350000-0000-4000-8000-000000000003'
// Runs statements as a client role and always undoes them. Result: "ok:<rows>" or "<SQLSTATE>:<message>".
const PROBE = `CREATE FUNCTION pg_temp.probe(who text, uid text, stmt text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint; BEGIN
  PERFORM set_config('request.jwt.claim.sub', uid, true), set_config('role', who, true);
  EXECUTE stmt; GET DIAGNOSTICS n = ROW_COUNT;
  RAISE EXCEPTION USING ERRCODE = 'P0999', MESSAGE = n::text;
EXCEPTION WHEN SQLSTATE 'P0999' THEN RETURN 'ok:' || SQLERRM; WHEN OTHERS THEN RETURN SQLSTATE || ':' || SQLERRM; END $$;
`
const lit = value => `'${value.replaceAll("'", "''")}'`
const probe = cases => {
  const out = sql(PROBE + cases.map(([who, uid, stmt]) => `SELECT pg_temp.probe(${lit(who)}, ${lit(uid)}, ${lit(stmt)});`).join('\n')).split('\n')
  assert.equal(out.length, cases.length)
  return out
}
const expectAll = cases => {
  const out = probe(cases)
  cases.forEach(([who, , stmt, expected], i) => assert.match(out[i], expected, `${who}: ${stmt} -> ${out[i]}`))
  return cases.length
}
const DENIED = /^42501:permission denied for table/, FOREIGN = /^42501:new row violates row-level security/

const bootstrap = ['schema.sql', 'migration_rpc_hardening.sql', 'migration_daily_analyses.sql', 'migration_scratchpad_notes.sql', 'migration_latest_analysis_wins_v1.15.0.sql',
  'migration_security_data_integrity_v1.15.1.sql', 'migration_analysis_freshness_v1.16.0.sql', 'migration_watchlist_v1.18.0.sql', 'migration_transactions_v1.21.0.sql',
  'migration_trade_plan_v1.23.0.sql', 'migration_pin_security.sql', 'migration_multi_portfolio_v1.27.0.sql', 'migration_transaction_autosync_v1.27.1.sql',
  'migration_trade_plan_autosync_v1.30.0.sql', 'migration_allocation_targets_v1.31.0.sql', 'migration_bootstrap_repairs_v1.33.0.sql', 'verify_bootstrap_security.sql',
  'test_portfolio_watchlist_fixtures_v1.35.0.sql', 'migration_portfolio_watchlist_v1.35.0.sql', 'verify_portfolio_watchlist_v1.35.0.sql',
  '20261023074534_atomic_trade_correction.sql', 'migration_analysis_cron_runs_v1.41.50.sql', 'migration_capital_ledger_v1.41.62.sql',
  'migration_share_precision_v1.41.63.sql', 'migration_analysis_cron_runs_privileges_v1.41.67.sql', 'migration_topup_budget_v1.43.0.sql']
const forward = file('supabase/migration_table_privileges_v1.44.9.sql')
const verify = file('supabase/verify_table_privileges_v1.44.9.sql')
const rollback = file('supabase/rollback_table_privileges_v1.44.9.sql')

try {
  endpoint = assertLocalDockerEndpoint(JSON.parse(docker(['context', 'inspect']).stdout)[0].Endpoints.docker.Host)
  const image = JSON.parse(docker(['image', 'inspect', 'postgres:17']).stdout)[0]
  const id = docker(['create', '--name', name, '--label', `stock-portfolio.qa.run=${run}`, '--label', 'stock-portfolio.qa.purpose=recovery-v1370', '--network', 'none', '--read-only',
    '--tmpfs', '/var/lib/postgresql/data:rw', '--tmpfs', '/var/run/postgresql:rw', '--tmpfs', '/tmp:rw', '--memory', '512m', '--pids-limit', '128',
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_USER=supabase_admin', '-e', 'POSTGRES_DB=postgres', image.Id, 'postgres', '-c', 'listen_addresses=', '-c', 'statement_timeout=15000']).stdout.trim()
  resource = { id, name }
  assertOwned(JSON.parse(docker(['inspect', id]).stdout)[0], { ...resource, run })
  docker(['start', id])
  // The image starts a temporary server first; wait for the final one.
  let ready = false
  for (let i = 0; i < 150 && !ready; i++) {
    ready = /PostgreSQL init process complete/.test(docker(['logs', id]).stdout) && docker(['exec', id, 'pg_isready', '-U', 'supabase_admin'], undefined, true).status === 0
    if (!ready) await new Promise(r => setTimeout(r, 200))
  }
  assert.ok(ready, 'PostgreSQL did not start')

  stage = 'bootstrap'
  admin(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE lp_extra NOLOGIN;
    CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE CREATEDB BYPASSRLS; GRANT anon, authenticated, service_role TO postgres;
    ALTER DATABASE postgres OWNER TO postgres; ALTER SCHEMA public OWNER TO postgres;
    CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions; GRANT USAGE ON SCHEMA extensions TO PUBLIC;
    ALTER DATABASE postgres SET search_path = "$user", public, extensions;`)
  sql(file('scripts/qa/recovery-platform-fixture.sql'))
  for (const path of bootstrap) { stage = path; sql(file('supabase/' + path)) }
  stage = 'production-like-state'
  sql(`CREATE POLICY "Users can manage own settings" ON public.user_settings FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
    ALTER FUNCTION public.update_updated_at() RESET ALL;
    CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
    DECLARE cmd record; BEGIN FOR cmd IN SELECT * FROM pg_event_trigger_ddl_commands() LOOP
      IF cmd.object_type = 'table' AND cmd.schema_name = 'public' THEN EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', cmd.object_identity); END IF; END LOOP; END $$;
    GRANT EXECUTE ON FUNCTION public.rls_auto_enable() TO anon, authenticated, service_role;`)
  admin(`CREATE EVENT TRIGGER ensure_rls ON ddl_command_end WHEN TAG IN ('CREATE TABLE') EXECUTE FUNCTION public.rls_auto_enable();`)
  sql([[A, PA], [B, PB]].map(([u, p]) => `
    INSERT INTO public.holdings(user_id, portfolio_id, symbol, shares) VALUES ('${u}', '${p}', 'TEST', 1);
    INSERT INTO public.daily_analyses(user_id, portfolio_id, symbol, analysis_date, price_at_analysis, action, result) VALUES ('${u}', '${p}', 'TEST', '2026-01-05', 10, 'BUY', '{}'), ('${u}', '${p}', 'TEST', '2026-01-12', 11, 'HOLD', '{}');
    INSERT INTO public.manual_latest_analyses(user_id, portfolio_id, symbol, result, analysed_at) VALUES ('${u}', '${p}', 'TEST', '{}', now());
    INSERT INTO public.user_settings(user_id, portfolio_id, dime_balance) VALUES ('${u}', '${p}', 10) ON CONFLICT DO NOTHING;
    INSERT INTO public.scratchpad_notes(user_id, content) VALUES ('${u}', 'synthetic');
    INSERT INTO public.watchlist(user_id, symbol) VALUES ('${u}', 'TEST');
    INSERT INTO public.user_pin_security(user_id, pin_hash, pin_salt) VALUES ('${u}', 'synthetic', 'synthetic');
    INSERT INTO public.portfolio_watchlist_collections(user_id, portfolio_id, name) VALUES ('${u}', '${p}', 'synthetic');
    INSERT INTO public.portfolio_watchlist_items(user_id, portfolio_id, symbol) VALUES ('${u}', '${p}', 'TEST');
    INSERT INTO public.portfolio_investment_rules(user_id, portfolio_id, name, rule_type, symbol, threshold) VALUES ('${u}', '${p}', 'synthetic', 'PRICE_AT_OR_BELOW', 'TEST', 5);`).join('\n') + `
    INSERT INTO public.price_cache(symbol, price) VALUES ('TEST', 10);`)

  stage = 'baseline'
  const before = snapshot(), rowsBefore = rows()
  const beforeAnon = matrix('anon'), beforeSignedIn = matrix('authenticated')
  for (const t of OPEN_TO_BOTH) { assert.deepEqual(beforeAnon[t], FULL, t); assert.deepEqual(beforeSignedIn[t], FULL, t) }
  for (const t of OPEN_TO_SIGNED_IN) { assert.deepEqual(beforeAnon[t], [], t); assert.deepEqual(beforeSignedIn[t], FULL, t) }
  for (const [t, privileges] of Object.entries(OTHER)) { assert.deepEqual(beforeAnon[t], [], t); assert.deepEqual(beforeSignedIn[t], privileges, t) }
  assert.equal(Object.keys(beforeAnon).length, OPEN_TO_BOTH.length + OPEN_TO_SIGNED_IN.length + Object.keys(OTHER).length)
  refused(verify, /Wrong privilege/)
  expectAll([['anon', '', 'TRUNCATE public.user_pin_security', /^ok:/], ['authenticated', A, `DELETE FROM public.user_settings WHERE user_id = '${A}'`, /^ok:1$/]])
  pass('baseline equals the audited Production privileges on all 18 tables and reproduces the excess (rolled back)')

  stage = 'refusals'
  const drifts = [
    ['column grant', 'GRANT SELECT (user_id) ON public.user_pin_security TO authenticated;', 'REVOKE SELECT (user_id) ON public.user_pin_security FROM authenticated;', /Unexpected column grant/],
    ['PUBLIC grant', 'GRANT SELECT ON public.holdings TO PUBLIC;', 'REVOKE SELECT ON public.holdings FROM PUBLIC;', /PUBLIC grant/],
    ['RLS off', 'ALTER TABLE public.holdings DISABLE ROW LEVEL SECURITY;', 'ALTER TABLE public.holdings ENABLE ROW LEVEL SECURITY;', /RLS is off/],
    ['loose policy', 'ALTER POLICY holdings_select_own ON public.holdings USING (true);', 'ALTER POLICY holdings_select_own ON public.holdings USING (auth.uid() = user_id);', /Unexpected policy rule/],
    ['unknown policy', 'CREATE POLICY extra ON public.holdings FOR SELECT USING (auth.uid() = user_id);', 'DROP POLICY extra ON public.holdings;', /Unexpected policy:/],
    ['policy on PIN table', 'CREATE POLICY user_pin_security_select_own ON public.user_pin_security FOR SELECT USING (auth.uid() = user_id);', 'DROP POLICY user_pin_security_select_own ON public.user_pin_security;', /PIN table/],
    ['needed policy missing', 'DROP POLICY user_settings_update_own ON public.user_settings;', 'CREATE POLICY user_settings_update_own ON public.user_settings FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);', /Owner policy missing/],
    ['needed privilege missing', 'REVOKE UPDATE ON public.holdings FROM authenticated;', 'GRANT UPDATE ON public.holdings TO authenticated;', /Expected privilege already missing/],
    ['inherited privilege', 'GRANT SELECT ON public.price_cache TO lp_extra; GRANT lp_extra TO authenticated;', 'REVOKE lp_extra FROM authenticated; REVOKE SELECT ON public.price_cache FROM lp_extra;', /Wrong result/],
  ]
  admin('GRANT lp_extra TO postgres WITH ADMIN OPTION')
  for (const [label, change, undo, message] of drifts) {
    stage = 'refusal: ' + label
    sql(change); const drifted = snapshot()
    refused(forward, message); assert.deepEqual(snapshot(), drifted)
    sql(undo)
  }
  assert.deepEqual(snapshot(), before)
  stage = 'refusal: interrupted before commit'
  assert.match(forward, /\nCOMMIT;\s*$/)
  refused(forward.replace(/\nCOMMIT;\s*$/, "\nDO $$ BEGIN RAISE EXCEPTION 'injected stop'; END $$;\nCOMMIT;"), /injected stop/)
  assert.deepEqual(snapshot(), before)
  pass(`${drifts.length} unexpected states and one interruption stop the migration with nothing changed`)

  stage = 'forward'
  sql(forward); sql(verify)
  const after = snapshot(), anon = matrix('anon'), signedIn = matrix('authenticated')
  for (const t of Object.keys({ ...TARGET, ...OTHER })) {
    assert.deepEqual(anon[t], [], t)
    assert.deepEqual(signedIn[t], TARGET[t] ?? OTHER[t], t)
  }
  assert.deepEqual(matrix('service_role').user_pin_security, FULL)
  assert.equal(rows(), rowsBefore)
  sql(forward); assert.deepEqual(snapshot(), after)
  pass('migration run as non-superuser postgres: exact target privileges, server access kept, rows unchanged, second run changes nothing')

  stage = 'denied'
  const column = { price_cache: 'price' }
  const denied = []
  for (const [t, allowed] of Object.entries(TARGET)) for (const [who, uid, keep] of [['anon', '', []], ['authenticated', A, allowed]]) {
    const c = column[t] ?? 'user_id'
    const statements = { SELECT: `SELECT * FROM public.${t}`, INSERT: `INSERT INTO public.${t}(${c}) VALUES (NULL)`, UPDATE: `UPDATE public.${t} SET ${c} = NULL`, DELETE: `DELETE FROM public.${t}`, TRUNCATE: `TRUNCATE public.${t} CASCADE` }
    for (const [p, stmt] of Object.entries(statements)) if (!keep.includes(p)) denied.push([who, uid, stmt, DENIED])
  }
  pass(`${expectAll(denied)} client operations outside the matrix are refused by privilege, before RLS`)

  stage = 'app-operations'
  const own = [], mine = t => `user_id = '${A}'`, theirs = `user_id = '${B}'`
  const userTables = Object.keys(TARGET).filter(t => TARGET[t].length)
  for (const t of userTables) {
    own.push(['authenticated', A, `SELECT * FROM public.${t} WHERE ${mine(t)}`, /^ok:[1-9]/], ['authenticated', A, `SELECT * FROM public.${t} WHERE ${theirs}`, /^ok:0$/])
    if (TARGET[t].includes('UPDATE')) own.push(['authenticated', A, `UPDATE public.${t} SET updated_at = now() WHERE ${mine(t)}`, /^ok:[1-9]/], ['authenticated', A, `UPDATE public.${t} SET updated_at = now() WHERE ${theirs}`, /^ok:0$/])
    if (TARGET[t].includes('DELETE')) own.push(['authenticated', A, `DELETE FROM public.${t} WHERE ${mine(t)}`, /^ok:[1-9]/], ['authenticated', A, `DELETE FROM public.${t} WHERE ${theirs}`, /^ok:0$/])
  }
  const inserts = (u, p) => [
    `INSERT INTO public.portfolios(user_id, name) VALUES ('${u}', 'synthetic new') RETURNING id`,
    `INSERT INTO public.portfolio_watchlist_collections(user_id, portfolio_id, name) VALUES ('${u}', '${p}', 'second') RETURNING *`,
    `INSERT INTO public.portfolio_investment_rules(user_id, portfolio_id, name, rule_type, threshold) VALUES ('${u}', '${p}', 'second', 'CASH_AT_OR_BELOW', 5) RETURNING *`,
    `INSERT INTO public.portfolio_watchlist_items(user_id, portfolio_id, symbol) VALUES ('${u}', '${p}', 'TEST') ON CONFLICT (user_id, portfolio_id, symbol) DO UPDATE SET user_id = excluded.user_id, portfolio_id = excluded.portfolio_id, symbol = excluded.symbol RETURNING *`,
    `INSERT INTO public.user_settings(user_id, portfolio_id, dime_balance, monthly_topup_budget) VALUES ('${u}', '${p}', 12, 3) ON CONFLICT (user_id, portfolio_id) DO UPDATE SET user_id = excluded.user_id, portfolio_id = excluded.portfolio_id, dime_balance = excluded.dime_balance, monthly_topup_budget = excluded.monthly_topup_budget`,
  ]
  for (const stmt of inserts(A, PA)) own.push(['authenticated', A, stmt, /^ok:1$/])
  for (const stmt of inserts(B, PB)) own.push(['authenticated', A, stmt, FOREIGN])
  own.push(['authenticated', A, `UPDATE public.holdings SET user_id = '${B}' WHERE user_id = '${A}'`, FOREIGN],
    ['authenticated', A, `SELECT * FROM public.get_track_record('${A}', '${PA}', 7)`, /^ok:[1-9]/],
    ['authenticated', A, `SELECT * FROM public.get_track_record('${B}', '${PB}', 7)`, /^ok:0$/],
    ['authenticated', A, `SELECT * FROM public.record_pin_attempt('${A}', false)`, /^42501:permission denied for function/],
    ['service_role', '', `SELECT * FROM public.record_pin_attempt('${A}', false)`, /^ok:1$/],
    ['service_role', '', `UPDATE public.user_pin_security SET pin_hash = 'x' WHERE user_id = '${A}'`, /^ok:1$/],
    ['service_role', '', `INSERT INTO public.daily_analyses(user_id, portfolio_id, symbol, analysis_date, action, result) VALUES ('${A}', '${PA}', 'TEST', '2026-01-13', 'HOLD', '{}')`, /^ok:1$/])
  const count = expectAll(own)
  // First note of a new user, and the delete that cascades into a table the user cannot delete from.
  assert.equal(sql(`BEGIN; DELETE FROM public.scratchpad_notes WHERE user_id = '${A}'; SET LOCAL ROLE authenticated; SET LOCAL "request.jwt.claim.sub" = '${A}';
    INSERT INTO public.scratchpad_notes(user_id, content) VALUES ('${A}', 'first') RETURNING content;
    WITH gone AS (DELETE FROM public.holdings WHERE user_id = '${A}' RETURNING 1) SELECT count(*) FROM gone;
    SELECT count(*) FROM public.manual_latest_analyses; ROLLBACK;`), 'first\n1\n0')
  assert.equal(rows(), rowsBefore)
  pass(`${count + 3} app operations: own rows work, the other user's rows stay unreachable, server functions work`)

  stage = 'future-tables'
  assert.equal(sql(`BEGIN; CREATE TABLE public.tp_future (id int); SELECT relrowsecurity, has_table_privilege('anon', oid, 'SELECT'), has_table_privilege('authenticated', oid, 'SELECT'), has_table_privilege('service_role', oid, 'INSERT') FROM pg_class WHERE oid = 'public.tp_future'::regclass; ROLLBACK;`), 't|f|f|t')
  pass('a new table starts closed to clients, open to the server, and the RLS event trigger still fires')

  stage = 'older-files'
  for (const path of ['verify_bootstrap_security.sql', 'verify_least_privilege.sql', 'verify_portfolio_watchlist_v1.35.0.sql']) { stage = path; sql(file('supabase/' + path)) }
  pass('older security verifiers still pass')

  stage = 'rollback-drift'
  for (const [change, undo] of [['GRANT SELECT ON public.portfolios TO anon;', 'REVOKE SELECT ON public.portfolios FROM anon;'], ['GRANT INSERT ON public.holdings TO authenticated;', 'REVOKE INSERT ON public.holdings FROM authenticated;']]) {
    sql(change); const drifted = snapshot(); refused(rollback, /Wrong privilege/); assert.deepEqual(snapshot(), drifted); sql(undo)
  }
  stage = 'rollback'
  sql(rollback); assert.deepEqual(snapshot(), before); assert.equal(rows(), rowsBefore)
  refused(rollback, /Wrong privilege/); assert.deepEqual(snapshot(), before)
  sql(forward); sql(verify); assert.deepEqual(snapshot(), after)
  pass('rollback refuses a changed state, restores the exact earlier one, refuses a second run, and the migration applies again')

  stage = 'verifier-sensitivity'
  for (const [change, undo] of [['GRANT DELETE ON public.holdings TO anon;', 'REVOKE DELETE ON public.holdings FROM anon;'], ['GRANT MAINTAIN ON public.watchlist TO authenticated;', 'REVOKE MAINTAIN ON public.watchlist FROM authenticated;'],
    ['REVOKE UPDATE ON public.holdings FROM authenticated;', 'GRANT UPDATE ON public.holdings TO authenticated;'], ['GRANT SELECT (price) ON public.price_cache TO anon;', 'REVOKE SELECT (price) ON public.price_cache FROM anon;']]) {
    sql(change); refused(verify, /Wrong privilege|Column privilege/); sql(undo)
  }
  const drift = [
    ['ALTER POLICY holdings_select_own ON public.holdings USING (true);', 'ALTER POLICY holdings_select_own ON public.holdings USING (auth.uid() = user_id);', /Unexpected policy rule/],
    ['ALTER POLICY holdings_update_own ON public.holdings WITH CHECK (true);', 'ALTER POLICY holdings_update_own ON public.holdings WITH CHECK (auth.uid() = user_id);', /Unexpected policy rule/],
    ['ALTER POLICY analysis_cron_runs_select_own ON public.analysis_cron_runs USING (auth.uid() = user_id OR portfolio_id IS NULL);', `ALTER POLICY analysis_cron_runs_select_own ON public.analysis_cron_runs USING (auth.uid() = user_id AND (portfolio_id IS NULL OR EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = portfolio_id AND p.user_id = auth.uid())));`, /Unexpected policy rule/],
    ['CREATE POLICY loose ON public.portfolios FOR SELECT USING (true);', 'DROP POLICY loose ON public.portfolios;', /Unexpected policy:/],
    ['CREATE POLICY user_pin_security_select_own ON public.user_pin_security FOR SELECT USING (auth.uid() = user_id);', 'DROP POLICY user_pin_security_select_own ON public.user_pin_security;', /Unexpected policy:/],
    ['GRANT ALL ON public.trade_plans TO anon;', 'REVOKE ALL ON public.trade_plans FROM anon;', /Wrong privilege: anon trade_plans/],
    ['GRANT INSERT ON public.portfolio_capital_movements TO authenticated;', 'REVOKE INSERT ON public.portfolio_capital_movements FROM authenticated;', /Wrong privilege/],
    ['ALTER TABLE public.trade_plans DISABLE ROW LEVEL SECURITY;', 'ALTER TABLE public.trade_plans ENABLE ROW LEVEL SECURITY;', /RLS is off/],
    ['CREATE TABLE public.tp_unlisted (id int); GRANT SELECT ON public.tp_unlisted TO anon;', 'DROP TABLE public.tp_unlisted;', /Wrong privilege: anon tp_unlisted/],
    ['CREATE VIEW public.tp_view AS SELECT * FROM public.holdings; GRANT SELECT ON public.tp_view TO authenticated;', 'DROP VIEW public.tp_view;', /Wrong privilege: authenticated tp_view/],
  ]
  for (const [change, undo, message] of drift) { stage = 'verifier: ' + change; sql(change); refused(verify, message); sql(undo) }
  assert.deepEqual(snapshot(), after); sql(verify)
  pass(`verifier notices an extra privilege, a missing one, a column grant and ${drift.length} later changes to policies, older tables, new tables and views`)
} catch (error) { failure = error; console.error(`FAIL ${stage}: ${error.message}`) } finally {
  if (resource) {
    assertOwned(JSON.parse(docker(['inspect', resource.id]).stdout)[0], { ...resource, run })
    docker(['rm', '-f', resource.id])
    console.log('CLEANUP container removed')
  }
  process.exitCode = failure ? 1 : 0
}

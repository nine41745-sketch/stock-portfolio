import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  capitalCashEffect,
  capitalTotal,
  CapitalValidationError,
  mapCapitalRpcError,
  parseCapitalAmount,
  parseCapitalId,
  parseCapitalMovementInput,
  toBangkokTimestamp,
} from '../lib/capital-movement-validation.ts'
import { parseExecutedTime, parseTransactionInput } from '../lib/transaction-validation.ts'

// v1.41.62: ประวัติเติมทุน + เวลาที่ทำรายการ

// --- validation ---
assert.equal(parseCapitalAmount('100'), '100')
assert.equal(parseCapitalAmount('100.5'), '100.5')
assert.equal(parseCapitalAmount('0100.25'), '100.25', 'Leading zeros are normalized')
assert.equal(parseCapitalAmount(12.34), '12.34')
for (const bad of ['0', '0.00', '-1', '1.234', 'abc', '', '1e5', '10000000000000', null, undefined, {}]) {
  assert.throws(() => parseCapitalAmount(bad), CapitalValidationError, `Amount ${String(bad)} must be rejected`)
}
assert.equal(parseCapitalAmount('999999999999.99'), '999999999999.99', 'The column maximum is accepted')
assert.throws(() => parseCapitalAmount('1000000000000.00'), CapitalValidationError, 'Above the column maximum is rejected')

assert.equal(toBangkokTimestamp('2026-12-04', '09:05'), '2026-12-04T09:05:00+07:00')
assert.throws(() => toBangkokTimestamp('2026-02-30', '09:05'), CapitalValidationError, 'Impossible dates are rejected')
assert.throws(() => toBangkokTimestamp('2026-12-04', '24:00'), CapitalValidationError, 'Invalid times are rejected')
assert.throws(() => toBangkokTimestamp('2026-12-04', '9:05'), CapitalValidationError, 'Times must be HH:MM')

const now = new Date('2026-12-04T03:00:00Z')
const parsed = parseCapitalMovementInput({ movement_type: 'deposit', amount: '250.10', date: '2026-12-04', time: '10:00', note: '  โอนเข้า Dime  ' }, now)
assert.deepEqual(parsed, { movement_type: 'DEPOSIT', amount: '250.10', occurred_at: '2026-12-04T10:00:00+07:00', note: 'โอนเข้า Dime' })
assert.equal(parseCapitalMovementInput({ movement_type: 'OPENING', amount: '1', date: '2026-12-04', time: '10:00', note: '' }, now).note, null)
assert.throws(() => parseCapitalMovementInput({ movement_type: 'TRANSFER', amount: '1', date: '2026-12-04', time: '10:00' }, now), CapitalValidationError)
assert.throws(() => parseCapitalMovementInput({ movement_type: 'DEPOSIT', amount: '1', date: '2026-12-06', time: '10:00' }, now), CapitalValidationError, 'More than a day in the future is rejected')
assert.throws(() => parseCapitalMovementInput({ movement_type: 'DEPOSIT', amount: '1', date: '2026-12-04', time: '10:00', note: 'x'.repeat(1001) }, now), CapitalValidationError)
assert.throws(() => parseCapitalId('not-a-uuid'), CapitalValidationError)
assert.equal(parseCapitalId('3f2504e0-4f89-41d3-9a0c-0305e82c3301'), '3f2504e0-4f89-41d3-9a0c-0305e82c3301')

// --- totals match the RPC rule: OPENING + DEPOSIT - WITHDRAW; cash moves only for DEPOSIT / WITHDRAW ---
assert.equal(capitalCashEffect('DEPOSIT', 100), 100)
assert.equal(capitalCashEffect('WITHDRAW', 40), -40)
assert.equal(capitalCashEffect('OPENING', 500), 0, 'The opening capital must not move the Dime cash')
assert.equal(capitalTotal([
  { movement_type: 'OPENING', amount: 500 },
  { movement_type: 'DEPOSIT', amount: 100.1 },
  { movement_type: 'DEPOSIT', amount: 0.2 },
  { movement_type: 'WITHDRAW', amount: 50 },
]), 550.3, 'Totals are summed in cents')
assert.equal(mapCapitalRpcError('insufficient dime balance').status, 409)
assert.equal(mapCapitalRpcError('something else').status, 500)

// --- execution time on trades ---
assert.equal(parseExecutedTime(undefined, '2026-12-04'), null)
assert.equal(parseExecutedTime('', '2026-12-04'), null)
assert.equal(parseExecutedTime('21:30', '2026-12-04'), '2026-12-04T21:30:00+07:00')
assert.throws(() => parseExecutedTime('25:00', '2026-12-04'))
const trade = parseTransactionInput({ transaction_type: 'BUY', symbol: 'abc', shares: '1', price: '10', trade_date: '2026-12-04', executed_time: '22:15' })
assert.equal(trade.executed_at, '2026-12-04T22:15:00+07:00')
assert.equal(parseTransactionInput({ transaction_type: 'DEPOSIT', amount: '10', trade_date: '2026-12-04' }).executed_at, null)

// --- migration safety (static) ---
const migration = fs.readFileSync('supabase/migration_capital_ledger_v1.41.62.sql', 'utf8')
assert.match(migration, /^BEGIN;/m)
assert.match(migration, /^COMMIT;/m)
assert.ok(!/ALTER TABLE\s+public\.portfolio_transactions/i.test(migration), 'portfolio_transactions must not change: correction compares to_jsonb(row) snapshots')
for (const table of ['portfolio_capital_movements', 'portfolio_transaction_times']) {
  assert.match(migration, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`), `${table} must enable RLS`)
  assert.match(migration, new RegExp(`REVOKE ALL ON TABLE public\\.${table} FROM PUBLIC, anon, authenticated, service_role`), `${table} must drop default grants`)
  assert.ok(!new RegExp(`GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*ON TABLE public\\.${table}`).test(migration), `${table} must not be writable directly`)
}
const functionBlocks = [...migration.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\([\s\S]*?\$\$;/g)]
assert.ok(functionBlocks.length >= 7)
for (const [block, name] of functionBlocks) {
  assert.match(block, /SET search_path = ''/, `${name} must pin an empty search_path`)
  assert.match(migration, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated`), `${name} must revoke client EXECUTE`)
}
for (const name of ['apply_capital_totals', 'set_transaction_time_internal']) {
  assert.match(migration, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated, service_role;`), `${name} is internal only`)
  assert.ok(!new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\(`).test(migration), `${name} must not be granted`)
}
const save = migration.match(/FUNCTION public\.save_capital_movement\([\s\S]*?\$\$;/)[0]
assert.match(save, /FROM public\.portfolios p WHERE p\.id = p_portfolio_id AND p\.user_id = p_user_id/, 'Ownership must be checked')
assert.match(save, /FROM public\.user_settings s[\s\S]*?FOR UPDATE;/, 'The settings row must be locked like record_synced_trade')
assert.ok(save.indexOf('FOR UPDATE') < save.indexOf('INSERT INTO public.portfolio_capital_movements'), 'Lock before writing the ledger')
const remove = migration.match(/FUNCTION public\.delete_capital_movement\([\s\S]*?\$\$;/)[0]
assert.match(remove, /FOR UPDATE;/)
assert.match(remove, /-public\.capital_movement_cash_effect\(/, 'Delete must reverse the cash effect')
const totals = migration.match(/FUNCTION public\.apply_capital_totals\([\s\S]*?\$\$;/)[0]
assert.match(totals, /RAISE EXCEPTION 'insufficient dime balance'/)
// Local Postgres run showed the user_settings_dime_nonnegative CHECK fires first if the guard runs after UPDATE
assert.ok(totals.indexOf("RAISE EXCEPTION 'insufficient dime balance'") < totals.indexOf('UPDATE public.user_settings'), 'The Dime guard must run before the UPDATE')
// Re-running the migration must not add a second baseline to a portfolio that already has movements
assert.match(migration, /AND NOT EXISTS \(\s*SELECT 1 FROM public\.portfolio_capital_movements m\s*WHERE m\.user_id = s\.user_id AND m\.portfolio_id = s\.portfolio_id\s*\)/)
for (const file of ['test_capital_ledger_fixtures_v1.41.62.sql', 'test_capital_ledger_v1.41.62.sql']) {
  assert.match(fs.readFileSync(`supabase/${file}`, 'utf8'), /^-- Disposable Local only/, `${file} must be marked Disposable Local only`)
}
assert.match(totals, /RAISE EXCEPTION 'capital cannot be negative'/)
assert.match(totals, /CASE WHEN p_cash_delta <> 0 THEN v_now ELSE s\.dime_updated_at END/, 'A note-only edit must not touch dime_updated_at')
assert.match(migration, /'OPENING', s\.initial_capital/, 'The current manual capital becomes the opening row')
assert.match(migration, /AT TIME ZONE 'Asia\/Bangkok'\)::DATE <> p_trade_date/, 'Execution time must fall on the trade date')
// v1.41.66: Cloud user_settings has no created_at (schema.sql does); the first Cloud apply failed on s.created_at
assert.ok(!/\bs\.created_at\b/.test(migration), 'The OPENING backfill must not read user_settings.created_at (missing on Cloud)')
assert.match(migration, /COALESCE\(s\.capital_updated_at, s\.updated_at, NOW\(\)\)/, 'The OPENING time falls back to user_settings.updated_at')
assert.match(fs.readFileSync('supabase/test_capital_ledger_fixtures_v1.41.62.sql', 'utf8'), /ALTER TABLE public\.user_settings DROP COLUMN IF EXISTS created_at;/, 'Local fixtures must match the Cloud user_settings shape')

const rollback = fs.readFileSync('supabase/rollback_capital_ledger_v1.41.62.sql', 'utf8')
for (const [, name] of functionBlocks) assert.match(rollback, new RegExp(`DROP FUNCTION IF EXISTS public\\.${name}\\(`), `rollback must drop ${name}`)
assert.match(rollback, /DROP TABLE IF EXISTS public\.portfolio_capital_movements/)
assert.match(rollback, /DROP TABLE IF EXISTS public\.portfolio_transaction_times/)
assert.ok(fs.existsSync('supabase/verify_capital_ledger_v1.41.62.sql'))

// --- API wiring ---
const capitalRoute = fs.readFileSync('app/api/capital-movements/route.ts', 'utf8')
assert.match(capitalRoute, /\.eq\('user_id', context\.userId\)\s*\.eq\('portfolio_id', context\.portfolioId\)/, 'Reads must be scoped to the owner and portfolio')
assert.match(capitalRoute, /rpc\('save_capital_movement'/)
assert.match(capitalRoute, /rpc\('delete_capital_movement'/)
assert.ok(!/from\('portfolio_capital_movements'\)\s*\.(insert|update|delete|upsert)/.test(capitalRoute), 'No direct writes; cash must stay atomic')
const settingsRoute = fs.readFileSync('app/api/user-settings/route.ts', 'utf8')
assert.match(settingsRoute, /status: 409/, 'Manual capital edits are refused once the ledger exists')
// Review L1: only a missing table counts as "not installed"; other errors must not re-open manual edits
assert.match(settingsRoute, /\['42P01', 'PGRST205'\]\.includes\(error\.code \?\? ''\) \? 'missing' : 'unknown'/, 'Ledger detection must fail closed')
assert.match(settingsRoute, /ledger === 'unknown'[\s\S]{0,200}status: 503/, 'An unknown ledger state refuses manual capital edits')
assert.ok(!/return !error/.test(settingsRoute), 'Any error must not mean "not installed"')
// Review L2: the trade time is left blank instead of guessing the device clock
const autoTradeEntry = fs.readFileSync('components/portfolio/AutoTradeEntry.tsx', 'utf8')
assert.match(autoTradeEntry, /executed_time: '',/)
assert.ok(!/localNowTime/.test(autoTradeEntry))
// Review M2: back-dated deposits/withdrawals warn that Dime cash moves on the day of saving
const capitalPanel = fs.readFileSync('components/portfolio/CapitalHistoryPanel.tsx', 'utf8')
assert.match(capitalPanel, /const backDated = !!form && form\.date !== '' && form\.date < bangkokParts\(/)
assert.match(capitalPanel, /วันที่ย้อนหลัง/)
// v1.41.65: warnings follow the real cash effect — edits move only the difference, OPENING never moves cash
assert.match(capitalPanel, /function cashEffect\(type: MovementType, usd: number\): number \{\s+return type === 'DEPOSIT' \? usd : type === 'WITHDRAW' \? -usd : 0/, 'UI cash effect must mirror capital_movement_cash_effect')
assert.match(capitalPanel, /cashEffect\(form\.movement_type, formUsd\) - \(editingOriginal \? cashEffect\(editingOriginal\.item\.movement_type, editingOriginal\.item\.amount\) : 0\)/, 'Edits must use the difference from the stored amount')
assert.match(capitalPanel, /const movesCash = !!form && form\.movement_type !== 'OPENING' && \(cashDelta === null \? !editingId : cashDelta !== 0\)/)
assert.match(capitalPanel, /\{movesCash && backDated && \(/, 'The back-dated warning covers new entries and edits that move cash')
assert.match(capitalPanel, /\{movesCash && \(\s*<p[^>]*>บันทึกรายการนี้จะขยับเงินสด Dime/, 'The trade-correction warning shows only when cash moves')
assert.ok(!/\{!editingId && form\.movement_type !== 'OPENING'/.test(capitalPanel), 'The back-dated warning must not be limited to new entries')
assert.match(capitalPanel, /EDIT_HINTS[\s\S]{0,200}เฉพาะส่วนต่างจากยอดเดิม/, 'The edit hint must say only the difference moves Dime cash')
assert.match(capitalPanel, /if \(editingOriginal && text === editingOriginal\.amountText\) return editingOriginal\.item\.amount/, 'An unchanged amount must not drift through THB conversion')
// A failed load is not an empty history, and opening capital is not offered while the list is unknown
assert.match(capitalPanel, /loadFailed && items\.length === 0 \?/)
assert.match(capitalPanel, /!hasOpening && !loading && !loadFailed/)
// The dashboard "+ เติมทุน" opens the deposit form directly
const dashboard = fs.readFileSync('components/portfolio/PortfolioDashboard.tsx', 'utf8')
assert.match(dashboard, /setCapitalPanel\('deposit'\)\} [^>]*>\+ เติมทุน</)
assert.match(dashboard, /initialType=\{capitalPanel === 'deposit' \? 'DEPOSIT' : undefined\}/)
assert.match(capitalPanel, /useState<FormState \| null>\(\(\) => initialType \? blankForm\(initialType\) : null\)/)
const tradesRoute = fs.readFileSync('app/api/trades/route.ts', 'utf8')
assert.match(tradesRoute, /rpc\('record_synced_trade_at'/)
const transactionsRoute = fs.readFileSync('app/api/transactions/route.ts', 'utf8')
assert.match(transactionsRoute, /rpc\('save_portfolio_transaction_at'/)
assert.match(transactionsRoute, /from\('portfolio_transaction_times'\)/)

console.log('PASS capital ledger and execution time')

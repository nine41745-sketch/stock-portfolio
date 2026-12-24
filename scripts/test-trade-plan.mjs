import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

async function importTsModule(filePath) {
  const source = fs.readFileSync(filePath, 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2020,
      strict: true,
    },
    fileName: filePath,
    reportDiagnostics: true,
  })
  const errors = (compiled.diagnostics ?? []).filter(d => d.category === ts.DiagnosticCategory.Error)
  assert.equal(errors.length, 0, `${filePath} transpile diagnostics: ${errors.map(e => e.messageText).join('; ')}`)
  const encoded = Buffer.from(compiled.outputText).toString('base64')
  return import(`data:text/javascript;base64,${encoded}`)
}

const validation = await importTsModule('lib/trade-plan-validation.ts')
const math = await importTsModule('lib/trade-plan.ts')

const plan = validation.parseTradePlanInput({
  symbol: 'nvda',
  status: 'waiting',
  source: 'stock_check',
  entry_low: '100',
  entry_high: '110',
  add_zone_low: '92',
  add_zone_high: '96',
  stop_loss: '95',
  target1: '125',
  target2: '140',
  budget: '1000',
  note: 'test',
})
assert.equal(plan.symbol, 'NVDA')
assert.equal(plan.status, 'WAITING')
assert.equal(plan.source, 'STOCK_CHECK')
assert.equal(plan.entry_high, 110)
assert.equal(plan.planned_shares, null)

assert.throws(() => validation.parseTradePlanInput({
  symbol: 'NVDA', entry_low: 100, entry_high: 110, stop_loss: 106,
}), /Stop Loss/)
assert.throws(() => validation.parseTradePlanInput({
  symbol: 'NVDA', entry_low: 100, entry_high: 110, add_zone_low: 90,
}), /Add Zone/)
assert.throws(() => validation.parseTradePlanInput({
  symbol: 'NVDA', entry_low: 100, entry_high: 110, target1: 130, target2: 120,
}), /Target 2/)

const metrics = math.calculateTradePlanMetrics({
  entry_low: 100,
  entry_high: 110,
  stop_loss: 95,
  target1: 125,
  target2: 145,
  budget: 1000,
  planned_shares: null,
})
assert.equal(metrics.entry_mid, 105)
assert.equal(metrics.risk_per_share, 10)
assert.equal(metrics.risk_amount, 95.24)
assert.equal(metrics.risk_pct_budget, 9.52)
assert.equal(metrics.rr_target1, 2)
assert.equal(metrics.rr_target2, 4)

for (const path of [
  'app/api/trade-plans/route.ts',
  'app/trade-plan/page.tsx',
  'app/trade-plan/error.tsx',
  'components/portfolio/TradePlanWorkspace.tsx',
  'lib/trade-plan.ts',
  'lib/trade-plan-validation.ts',
  'supabase/migration_trade_plan_v1.23.0.sql',
  'app/api/trade-plans/execute/route.ts',
  'components/portfolio/TradePlanExecutionPanel.tsx',
  'supabase/migration_trade_plan_autosync_v1.30.0.sql',
  'supabase/verify_trade_plan_autosync_v1.30.0.sql',
]) assert.equal(fs.existsSync(path), true, `${path} is required`)

const api = fs.readFileSync('app/api/trade-plans/route.ts', 'utf8')
assert.match(api, /createServiceClient/, 'Sensitive Trade Plan values must stay server-side')
assert.match(api, /get_decrypted_trade_plans/, 'GET must decrypt through service-only RPC')
assert.match(api, /save_trade_plan/, 'Writes must encrypt through service-only RPC')
assert.match(api, /migration_trade_plan_v1\.23\.0\.sql/, 'Missing migration must return an explicit recovery path')
assert.doesNotMatch(api, /\.from\(['"]holdings['"]\)/, 'Trade Plan must not mutate/read Holdings as a side effect')
assert.doesNotMatch(api, /portfolio_transactions|save_portfolio_transaction/, 'Trade Plan must not auto-write Transaction Ledger')

const migration = fs.readFileSync('supabase/migration_trade_plan_v1.23.0.sql', 'utf8')
assert.match(migration, /budget_enc\s+TEXT/, 'Budget must be encrypted at rest')
assert.match(migration, /stop_loss_enc\s+TEXT/, 'Stop must be encrypted at rest')
assert.match(migration, /note_enc\s+TEXT/, 'Trade thesis note must be encrypted at rest')
assert.match(migration, /ENABLE ROW LEVEL SECURITY/, 'Trade Plan table must enable RLS')
assert.match(migration, /trade_plans_one_active_symbol_idx/, 'Only one active plan per symbol should be allowed')
assert.match(migration, /REVOKE ALL ON TABLE public\.trade_plans FROM PUBLIC, anon, authenticated/, 'Browser sessions must not read ciphertext')
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.save_trade_plan[\s\S]*service_role/, 'Encryption RPC must be service-role only')
assert.match(migration, /does NOT mutate Holdings or Transaction Ledger/, 'Migration safety boundary must be explicit')

const ui = fs.readFileSync('components/portfolio/TradePlanWorkspace.tsx', 'utf8')
assert.match(ui, /🎯 แผนเทรด/, 'Trade Plan workspace title is required')
assert.match(ui, />ราคาเข้าซื้อ ต่ำสุด/, 'Planned Entry inputs are required')
assert.match(ui, />ช่วงซื้อเพิ่ม ต่ำสุด/, 'Add Zone inputs are required')
assert.match(ui, />ขาดทุนสูงสุดถ้าถึงจุดตัดขาดทุน</, 'Plan risk amount must be visible')
assert.match(ui, />R:R ถึงเป้าหมาย 1</, 'Risk\/reward must be visible')
assert.match(ui, /รออนุมัติ Migration/, 'Preview must not pretend persistence works before migration')
assert.match(ui, /จะไม่เปลี่ยนจำนวนหุ้น/, 'No-auto-sync safety must be explicit')
assert.match(ui, /ไม่สร้าง BUY\/SELL อัตโนมัติ/, 'Status changes must not imply trade execution')


const executionApi = fs.readFileSync('app/api/trade-plans/execute/route.ts', 'utf8')
assert.match(executionApi, /record_trade_plan_trade/, 'Trade Plan real execution must use the dedicated atomic RPC')
assert.match(executionApi, /parseTradePlanId/, 'Execution endpoint must validate Trade Plan id')
assert.match(executionApi, /parseTransactionInput/, 'Execution endpoint must reuse the hardened transaction validator')
assert.match(executionApi, /createServiceClient/, 'Trade Plan execution RPC must stay server-side')
assert.match(executionApi, /migration_trade_plan_autosync_v1\.30\.0\.sql/, 'Missing Auto Sync migration must be recoverable')

const executionMigration = fs.readFileSync('supabase/migration_trade_plan_autosync_v1.30.0.sql', 'utf8')
assert.match(executionMigration, /CREATE OR REPLACE FUNCTION public\.record_trade_plan_trade/, 'Atomic Trade Plan execution RPC is required')
assert.match(executionMigration, /FOR UPDATE/, 'Trade Plan execution must lock the selected plan')
assert.match(executionMigration, /public\.record_synced_trade/, 'Trade Plan execution must reuse the existing Ledger + Holdings + Dime atomic trade RPC')
assert.match(executionMigration, /v_new_plan_status := 'ENTERED'/, 'BUY and partial SELL must keep the plan entered')
assert.match(executionMigration, /v_new_plan_status := 'CLOSED'/, 'Full SELL must close the Trade Plan')
assert.match(executionMigration, /UPDATE public\.trade_plans/, 'Trade Plan status must update inside the same database function')
assert.match(executionMigration, /SET search_path = ''/, 'New security-definer RPC must pin an empty search_path')
assert.match(executionMigration, /FROM PUBLIC, anon, authenticated/, 'Atomic execution RPC must not be browser-callable')
assert.match(executionMigration, /TO service_role/, 'Atomic execution RPC must be service-role only')

const executionUi = fs.readFileSync('components/portfolio/TradePlanExecutionPanel.tsx', 'utf8')
assert.match(executionUi, /บันทึกซื้อจริง/, 'WAITING plan must expose explicit real BUY entry')
assert.match(executionUi, /บันทึกขายจริง/, 'ENTERED plan must expose explicit real SELL entry')
assert.match(executionUi, /Transaction Ledger \+ Holdings \+ Dime \+ Trade Plan/, 'Confirmation must explain all atomic side effects')
assert.match(executionUi, /ไม่มี Auto Trading/, 'Real trade execution must require explicit user action')
assert.match(executionUi, /\/api\/trade-plans\/execute/, 'Execution UI must call the dedicated endpoint')
assert.match(ui, /<TradePlanExecutionPanel item=\{item\} onExecuted=\{async message => \{ setNotice\(message\); await loadPlans\(\) \}\} \/>/, 'Each active Trade Plan must expose the execution control and report the result in the page')

const stockCheck = fs.readFileSync('components/portfolio/StockCheckPanel.tsx', 'utf8')
assert.match(stockCheck, /ส่งเข้าแผนเทรด/, 'Stock Check must link its computed plan into Trade Plan')
assert.match(stockCheck, /\/trade-plan\?/, 'Stock Check integration must use Trade Plan route prefill')

const nav = fs.readFileSync('components/navigation/AppTabs.tsx', 'utf8')
assert.match(nav, /href: '\/trade-plan'/, 'Trade Plan must be a main navigation tab')

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
assert.match(pkg.scripts['test:critical'], /test-trade-plan\.mjs/, 'Trade Plan regression must be part of the critical build gate')

console.log('✓ Trade Plan regression tests passed')

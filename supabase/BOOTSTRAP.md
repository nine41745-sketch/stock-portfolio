# Supabase SQL bootstrap

Use the following order for a new disposable or newly provisioned database. Run each repository SQL file once with `psql` and stop on the first error (`ON_ERROR_STOP=1`). Do not apply these historical files to an existing database as a batch.

1. `schema.sql`
2. `migration_rpc_hardening.sql`
3. `migration_daily_analyses.sql`
4. `migration_scratchpad_notes.sql`
5. `migration_latest_analysis_wins_v1.15.0.sql`
6. `migration_security_data_integrity_v1.15.1.sql`
7. `migration_analysis_freshness_v1.16.0.sql`
8. `migration_watchlist_v1.18.0.sql`
9. `migration_transactions_v1.21.0.sql`
10. `migration_trade_plan_v1.23.0.sql`
11. `migration_pin_security.sql`
12. `migration_multi_portfolio_v1.27.0.sql`
13. `migration_transaction_autosync_v1.27.1.sql`
14. `migration_trade_plan_autosync_v1.30.0.sql`
15. `migration_allocation_targets_v1.31.0.sql`
16. `migration_bootstrap_repairs_v1.33.0.sql`
17. `verify_bootstrap_security.sql`
18. `test_portfolio_watchlist_fixtures_v1.35.0.sql` (Disposable Local only; synthetic owners, portfolios, and legacy row)
19. `migration_portfolio_watchlist_v1.35.0.sql`
20. `verify_portfolio_watchlist_v1.35.0.sql` (Disposable Local only; RLS/cross-owner/collection/legacy-preservation checks)

`migration_analysis_cron_runs_v1.41.50.sql` (v1.41.50, additive) runs after the steps above on a database that has `public.portfolios`; verify it with `verify_analysis_cron_runs_v1.41.50.sql` and undo it with `rollback_analysis_cron_runs_v1.41.50.sql` (drops only the cron status log table). It is not part of the disposable bootstrap script yet, and the cron routes record status best-effort, so the application keeps working before it is applied. Cloud Apply remains a separately approved operation. Databases where it was applied before v1.41.67 (service_role kept UPDATE/DELETE) are corrected with `migration_analysis_cron_runs_privileges_v1.41.67.sql`, checked by `verify_analysis_cron_runs_privileges_v1.41.67.sql` and undone by `rollback_analysis_cron_runs_privileges_v1.41.67.sql`.

`migration_capital_ledger_v1.41.62.sql` (v1.41.62) runs after `migration_least_privilege_v1.40.0.sql` and `20261023074534_atomic_trade_correction.sql` (it wraps `record_synced_trade` and `save_portfolio_transaction`). It adds the capital history and trade-time tables, backfills one OPENING row per portfolio from `initial_capital` (re-run safe), and its RPCs move `dime_balance` / `initial_capital`. Verify with `verify_capital_ledger_v1.41.62.sql` (every row `true`); undo with `rollback_capital_ledger_v1.41.62.sql`, which drops the new tables and functions but does not reverse cash already moved. Disposable Local check on a plain `postgres:17` container: `test_local_supabase_stub.sql`, then the bootstrap order above plus those two migrations, then `test_capital_ledger_fixtures_v1.41.62.sql`, the migration, and `test_capital_ledger_v1.41.62.sql` (every line `PASS`). Cloud Apply remains a separately approved operation.

`migration_share_precision_v1.41.63.sql` (v1.41.63) runs after `20261023074534_atomic_trade_correction.sql` and, in the deploy sequence, only after the v1.41.63 code is promoted. It widens `holdings.shares` and `portfolio_transactions.shares` to NUMERIC(18,8) (re-run safe) and replaces `correct_latest_synced_trade` with the same body accepting 8 share decimals. Verify with `verify_share_precision_v1.41.63.sql` (every row `true`); undo with `rollback_share_precision_v1.41.63.sql`, which refuses while any row uses the 7th or 8th decimal. Disposable Local check: bootstrap through the v1.41.62 capital ledger (with its fixtures), then run `test_share_precision_v1.41.63.sql` from this folder; it applies the migration itself after recording a pre-migration trade (every line `PASS`). Cloud Apply remains a separately approved operation.

`migration_table_privileges_v1.44.9.sql` (v1.44.9) runs last, after every file above. For 12 tables it leaves `anon` nothing and `authenticated` only what the app calls, drops the duplicate ALL policy on `user_settings`, fixes `search_path` on `update_updated_at()`, closes `rls_auto_enable()` to clients, and stops new tables created by `postgres` from being opened to clients (a new client-readable table therefore needs its own GRANT). It cannot change the defaults of the platform role `supabase_admin`: a table created by that role is still open to clients and may have RLS off, so create tables through repository SQL run as `postgres`, and run the verifier afterwards: it stops on any table it does not list. It changes no rows and stops without changes if the catalog differs from what was reviewed. It covers everything in `migration_least_privilege_v1.40.0.sql`, which was never applied to Production; run only this one there. Around it: `snapshot_table_privileges_v1.44.9.sql` (read-only, keep the output), `verify_table_privileges_v1.44.9.sql` (raises on any difference), `rollback_table_privileges_v1.44.9.sql` (reopens the earlier grants). Disposable Local check with Node 22 and a local `postgres:17` image: `node scripts/qa/table-privileges-v1449.mjs --run-local-synthetic`. `scripts/test-table-privileges.mjs` compares the grants with app code in CI. Cloud Apply remains a separately approved operation.

`migration_stock_splits_v1.46.0.sql` (v1.46.0, additive, re-run safe) runs after every file above. It adds `public.portfolio_stock_splits` (no client access; the server only reads it), the private schema `stock_split_internal` and the service-role functions `record_stock_split` and `undo_stock_split`; it changes no existing table, function or row. The application works without it: the split feature stays hidden and no stock waits for a confirmation (the pre-market price-jump check does not depend on it). Verify with `verify_stock_splits_v1.46.0.sql` (every row `true`); undo with `rollback_stock_splits_v1.46.0.sql`, which refuses while any split is recorded. Disposable Local check: bootstrap as above, then `test_stock_splits_v1.46.0.sql` (plain SQL, made-up data, rolls back, ends with `PASS`). Cloud Apply remains a separately approved operation.

`migration_batch1_notes_and_daily_analyses.sql` is a historical one-off correction for a database that predates the current RPC hardening and daily-analysis migration. It is superseded in a fresh bootstrap by steps 2 and 3, and must not be run before `daily_analyses` exists.

The v1.35.0 migration is additive. It does not alter, copy, or assign rows from legacy `public.watchlist`. `rollback_portfolio_watchlist_v1.35.0.sql` removes only the new empty tables and refuses to proceed if any new table contains rows; a populated deployment requires an owner-reviewed data-preservation/roll-forward plan instead of destructive rollback. Cloud Apply remains a separately approved operation.

For a database that already ran the historical multi-portfolio migration, apply only `migration_bootstrap_repairs_v1.33.0.sql`, then run `verify_bootstrap_security.sql` and the repository's verification queries. The repair uses `CREATE OR REPLACE`, changes function settings and grants only, and preserves table rows. Take the usual database backup before applying any SQL to a non-disposable environment.

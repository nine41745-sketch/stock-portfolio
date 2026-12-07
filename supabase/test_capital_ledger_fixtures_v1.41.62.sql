-- Disposable Local only (v1.41.62). Synthetic owners/portfolios. Run AFTER the bootstrap order in BOOTSTRAP.md
-- and BEFORE migration_capital_ledger_v1.41.62.sql, so the OPENING backfill can be checked.
-- Production user_settings has no created_at column (schema.sql does); drop it so the migration is
-- tested against the Cloud shape (v1.41.66: the first Cloud apply failed on s.created_at).
ALTER TABLE public.user_settings DROP COLUMN IF EXISTS created_at;
-- synthetic owners only
INSERT INTO auth.users(id) VALUES ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
INSERT INTO public.portfolios(id, user_id, name, is_default) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'A', true),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111', 'B', false),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '22222222-2222-4222-8222-222222222222', 'C', true);
INSERT INTO public.user_settings(user_id, portfolio_id, dime_balance, initial_capital, cash_balance, capital_updated_at) VALUES
 ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 200, 1000, 0, '2026-06-01T03:00:00Z'),
 ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 50, 0, 0, NULL),
 ('22222222-2222-4222-8222-222222222222', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 10, 300, 0, NULL)
ON CONFLICT (user_id, portfolio_id) DO UPDATE SET dime_balance = EXCLUDED.dime_balance, initial_capital = EXCLUDED.initial_capital, capital_updated_at = EXCLUDED.capital_updated_at;

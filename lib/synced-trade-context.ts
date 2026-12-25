import type { SupabaseClient } from '@supabase/supabase-js'
import type { RecentSyncedTrade } from '@/lib/analysis-execution-guard'
import { adjustPastTrade } from '@/lib/stock-splits'
import { loadRecordedSplits, withTradeTimes } from '@/lib/stock-splits-server'

interface SyncedTradeMetaRow {
  id: unknown
  symbol: unknown
  transaction_type: unknown
  shares: unknown
  trade_date: unknown
  created_at: unknown
}

interface DecryptedTradeRow {
  id?: unknown
  price?: unknown
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export async function loadLatestSyncedTrades(
  serviceClient: SupabaseClient,
  input: {
    userId: string
    portfolioId: string | null
    symbols: string[]
    encryptionKey: string
  }
): Promise<Map<string, RecentSyncedTrade>> {
  const symbols = [...new Set(input.symbols.map(symbol => symbol.trim().toUpperCase()).filter(Boolean))]
  if (!symbols.length) return new Map()

  let metaQuery = serviceClient
    .from('portfolio_transactions')
    .select('id, symbol, transaction_type, shares, trade_date, created_at')
    .eq('user_id', input.userId)
    .eq('sync_portfolio', true)
    .in('transaction_type', ['BUY', 'SELL'])
    .in('symbol', symbols)
    .order('created_at', { ascending: false })

  if (input.portfolioId) metaQuery = metaQuery.eq('portfolio_id', input.portfolioId)

  const rpcArgs = input.portfolioId
    ? { p_user_id: input.userId, p_portfolio_id: input.portfolioId, p_enc_key: input.encryptionKey }
    : { p_user_id: input.userId, p_enc_key: input.encryptionKey }

  const [
    { data: metaRows, error: metaError },
    { data: decryptedRows, error: decryptedError },
    splits,
  ] = await Promise.all([
    metaQuery,
    serviceClient.rpc('get_decrypted_portfolio_transactions', rpcArgs),
    loadRecordedSplits(serviceClient, { userId: input.userId, portfolioId: input.portfolioId }),
  ])

  if (metaError) throw new Error(`load synced trade metadata: ${metaError.message}`)
  if (decryptedError) throw new Error(`decrypt synced trade prices: ${decryptedError.message}`)

  const decryptedById = new Map<string, DecryptedTradeRow>()
  for (const row of (decryptedRows ?? []) as DecryptedTradeRow[]) {
    const id = String(row.id ?? '')
    if (id) decryptedById.set(id, row)
  }

  const newest = new Map<string, { id: string; symbol: string; transaction_type: 'BUY' | 'SELL'; shares: number | null; price: number | null; trade_date: string; created_at: string }>()
  for (const raw of (metaRows ?? []) as SyncedTradeMetaRow[]) {
    const symbol = String(raw.symbol ?? '').toUpperCase()
    if (!symbol || newest.has(symbol)) continue

    const id = String(raw.id ?? '')
    newest.set(symbol, {
      id,
      symbol,
      transaction_type: String(raw.transaction_type).toUpperCase() as 'BUY' | 'SELL',
      shares: asNumber(raw.shares),
      price: asNumber(decryptedById.get(id)?.price),
      trade_date: String(raw.trade_date),
      created_at: String(raw.created_at),
    })
  }

  // v1.46.0: ราคาไม้ก่อนแตกพาร์แปลงเป็นหน่วยเดียวกับราคาวันนี้ก่อนเข้าด่านกันซื้อซ้ำ
  const latest = new Map<string, RecentSyncedTrade>()
  const timed = await withTradeTimes(serviceClient, { userId: input.userId, portfolioId: input.portfolioId }, [...newest.values()], splits ?? [])
  for (const trade of timed) {
    const { transaction_type, shares, price, trade_date, created_at } = adjustPastTrade(trade, trade.symbol, splits ?? [])
    latest.set(trade.symbol, { transaction_type, shares, price, trade_date, created_at })
  }

  return latest
}

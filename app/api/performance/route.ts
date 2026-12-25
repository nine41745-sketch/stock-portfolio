import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { noPortfolioResponse, resolveActivePortfolio } from '@/lib/portfolio-context'
import { getMultipleQuotesWithMetrics } from '@/lib/finnhub'
import {
  calculatePerformance,
  type PerformanceHolding,
  type PerformanceTransaction,
  type PerformanceTransactionType,
} from '@/lib/performance'
import { getPerformanceHistory, type PerformanceCashContext } from '@/lib/performance-history'
import { summarizeTradeStatistics } from '@/lib/trade-statistics'
import { appliedSplits, markTradesBeforeSplit, type RecordedSplit } from '@/lib/stock-splits'
import { loadRecordedSplits, withTradeTimes } from '@/lib/stock-splits-server'

export const maxDuration = 60

const TRANSACTION_TYPES = new Set<PerformanceTransactionType>([
  'BUY', 'SELL', 'OPENING_POSITION', 'DIVIDEND', 'DEPOSIT', 'WITHDRAW',
])

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function normalizeTransactions(data: any[] | null): PerformanceTransaction[] {
  return (data ?? []).flatMap(row => {
    const type = String(row.transaction_type ?? '').toUpperCase() as PerformanceTransactionType
    if (!TRANSACTION_TYPES.has(type)) return []
    return [{
      id: String(row.id),
      transaction_type: type,
      symbol: row.symbol === null ? null : String(row.symbol).toUpperCase(),
      shares: asNumber(row.shares),
      price: asNumber(row.price),
      fee: asNumber(row.fee),
      amount: asNumber(row.amount),
      trade_date: String(row.trade_date),
      created_at: row.created_at === null ? null : String(row.created_at),
    }]
  })
}

function migrationMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  const code = String(error.code ?? '')
  const message = String(error.message ?? '').toLowerCase()
  return ['42883', '42P01', 'PGRST202', 'PGRST205'].includes(code)
    || message.includes('get_decrypted_portfolio_transactions')
    || message.includes('portfolio_transactions') && message.includes('does not exist')
}

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const portfolio = await resolveActivePortfolio(user.id, supabase)
  if (portfolio.mode === 'empty') return noPortfolioResponse()

  const serviceClient = await createServiceClient()
  const transactionArgs = portfolio.mode === 'portfolio'
    ? { p_user_id: user.id, p_portfolio_id: portfolio.portfolioId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
    : { p_user_id: user.id, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
  const holdingArgs = portfolio.mode === 'portfolio'
    ? { p_user_id: user.id, p_portfolio_id: portfolio.portfolioId, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }
    : { p_user_id: user.id, p_enc_key: process.env.SUPABASE_ENCRYPTION_KEY! }

  let settingsQuery = supabase
    .from('user_settings')
    .select('cash_balance, dime_balance, initial_capital')
    .eq('user_id', user.id)
  if (portfolio.mode === 'portfolio') settingsQuery = settingsQuery.eq('portfolio_id', portfolio.portfolioId)

  const [transactionsResult, holdingsResult, settingsResult] = await Promise.all([
    serviceClient.rpc('get_decrypted_portfolio_transactions', transactionArgs),
    serviceClient.rpc('get_decrypted_holdings', holdingArgs),
    settingsQuery.maybeSingle(),
  ])

  if (transactionsResult.error) {
    if (migrationMissing(transactionsResult.error)) {
      return NextResponse.json({
        error: 'Performance ต้องใช้ Transaction Ledger v1.21.0 ก่อน',
        migration_required: true,
      }, { status: 503 })
    }
    console.error('[performance] transaction load failed:', transactionsResult.error)
    return NextResponse.json({ error: 'โหลดข้อมูล Performance ไม่สำเร็จ' }, { status: 500 })
  }
  if (holdingsResult.error) {
    console.error('[performance] holdings load failed:', holdingsResult.error)
    return NextResponse.json({ error: 'โหลด Holdings สำหรับ Performance ไม่สำเร็จ' }, { status: 500 })
  }
  if (settingsResult.error) {
    console.error('[performance] settings load failed:', settingsResult.error)
    return NextResponse.json({ error: 'โหลดยอดเงินสำหรับ Performance ไม่สำเร็จ' }, { status: 500 })
  }

  let transactions = normalizeTransactions(transactionsResult.data as any[] | null)
  const holdingRows = (holdingsResult.data ?? []) as any[]
  const symbols: string[] = Array.from(new Set<string>(holdingRows.map(row => String(row.symbol).toUpperCase())))
  const quotes = symbols.length ? await getMultipleQuotesWithMetrics(symbols) : {}

  const holdings: PerformanceHolding[] = holdingRows.map(row => ({
    symbol: String(row.symbol).toUpperCase(),
    shares: Number(row.shares),
    cost_basis: asNumber(row.cost_basis),
    current_price: quotes[String(row.symbol).toUpperCase()]?.price ?? null,
  }))

  // v1.41.70: ประวัติเติมทุนใช้คำนวณเงินสด Dime ย้อนหลัง (best-effort: อ่านไม่ได้ก็แค่ไม่แสดงมูลค่าพอร์ตสูงสุด)
  let cashContext: PerformanceCashContext | null = null
  try {
    let movementsQuery = serviceClient
      .from('portfolio_capital_movements')
      .select('movement_type, amount, occurred_at')
      .eq('user_id', user.id)
    if (portfolio.mode === 'portfolio') movementsQuery = movementsQuery.eq('portfolio_id', portfolio.portfolioId)
    const movementsResult = await movementsQuery
    const currentDime = asNumber(settingsResult.data?.dime_balance)
    if (movementsResult.error) {
      console.error('[performance] capital movements load failed:', movementsResult.error)
    } else if (currentDime !== null) {
      cashContext = {
        currentCash: currentDime,
        movements: (movementsResult.data ?? []).flatMap(row => {
          const type = String(row.movement_type)
          const amount = asNumber(row.amount)
          if (!['OPENING', 'DEPOSIT', 'WITHDRAW'].includes(type) || amount === null || !row.occurred_at) return []
          return [{ movement_type: type as 'OPENING' | 'DEPOSIT' | 'WITHDRAW', amount, occurred_at: String(row.occurred_at) }]
        }),
      }
    }
  } catch (error) {
    console.error('[performance] capital movements load threw:', error)
  }

  let splits: RecordedSplit[]
  try {
    const scope = { userId: user.id, portfolioId: portfolio.portfolioId }
    splits = appliedSplits(await loadRecordedSplits(serviceClient, scope) ?? [])
    transactions = markTradesBeforeSplit(await withTradeTimes(serviceClient, scope, transactions, splits), splits)
  } catch (error) {
    console.error('[performance] stock splits load failed:', error)
    return NextResponse.json({ error: 'โหลดข้อมูลการแตกพาร์ไม่สำเร็จ จึงยังคำนวณกำไรไม่ได้' }, { status: 500 })
  }
  const performance = calculatePerformance(transactions, holdings, splits)
  const totalRecordedFees = transactions.reduce((sum, item) => sum + Math.max(0, item.fee ?? 0), 0)
  const tradeStatistics = summarizeTradeStatistics(performance.closed_trades, totalRecordedFees)
  const tradeStatisticsBySymbol = performance.by_symbol.map(row => ({
    symbol: row.symbol,
    ...summarizeTradeStatistics(
      performance.closed_trades.filter(trade => trade.symbol === row.symbol),
      transactions
        .filter(item => item.symbol === row.symbol)
        .reduce((sum, item) => sum + Math.max(0, item.fee ?? 0), 0),
    ),
  }))
  let history
  try {
    history = await getPerformanceHistory(transactions, request.signal, cashContext, splits)
  } catch (error) {
    console.error('[performance] history load failed:', error)
    history = {
      points: [],
      start_date: null,
      end_date: null,
      spy_return_pct: null,
      truncated: false,
      missing_symbols: [],
      complete: false,
      peak: null,
      peak_value: null,
    }
  }

  const cashBalance = Number(settingsResult.data?.cash_balance ?? 0)
  const dimeBalance = Number(settingsResult.data?.dime_balance ?? 0)
  const initialCapital = Number(settingsResult.data?.initial_capital ?? 0)
  const configuredTotalValue = performance.summary.market_value === null
    ? null
    // v1.41.65: หุ้น + เงินสด Dime; เงินในธนาคารอยู่นอกพอร์ต จึงไม่นับ (เดิมรวมทั้งสองยอด)
    : Math.round((performance.summary.market_value + dimeBalance) * 100) / 100

  return NextResponse.json({
    ...performance,
    trade_statistics: tradeStatistics,
    trade_statistics_by_symbol: tradeStatisticsBySymbol,
    fx_attribution: {
      status: 'unavailable',
      reason: 'Transaction Ledger ปัจจุบันไม่มีสกุลเงินหรืออัตรา FX ณ วันซื้อและขาย จึงไม่สร้างตัวเลขประมาณการ',
      source_currency: null,
      reporting_currency: null,
      source: null,
      acquisition_rate_date: null,
      disposal_rate_date: null,
    },
    history,
    portfolio: portfolio.mode === 'portfolio'
      ? { id: portfolio.portfolioId, name: portfolio.portfolio.name }
      : null,
    balances: {
      cash_balance: cashBalance,
      dime_balance: dimeBalance,
      initial_capital: initialCapital,
      configured_total_value: configuredTotalValue,
    },
    methodology: {
      realized_cost_basis: 'FIFO',
      current_unrealized_source: 'Holdings cost basis (fallback to reconciled Ledger lots)',
      spy_comparison: 'SPY buy-and-hold from Ledger start date; reference only, not cash-flow matched',
      history_limit_years: 5,
    },
  }, { headers: { 'Cache-Control': 'no-store' } })
}

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { noPortfolioResponse, resolveActivePortfolio } from '@/lib/portfolio-context'
import {
  CapitalValidationError,
  mapCapitalRpcError,
  parseCapitalId,
  parseCapitalMovementInput,
} from '@/lib/capital-movement-validation'

// v1.41.62: ประวัติเติมทุน ทุกการเขียนผ่าน RPC ที่ปรับ dime_balance และ initial_capital ในทรานแซกชันเดียว

const MIGRATION = 'supabase/migration_capital_ledger_v1.41.62.sql'

function isMigrationMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  const code = String(error.code ?? '')
  const message = String(error.message ?? '').toLowerCase()
  return ['42883', '42P01', 'PGRST202', 'PGRST205'].includes(code)
    || (message.includes('portfolio_capital_movements') && message.includes('does not exist'))
}

function migrationRequired() {
  return NextResponse.json({ error: 'ประวัติเติมทุนยังไม่ได้ติดตั้งฐานข้อมูล', migration_required: true, migration: MIGRATION }, { status: 503 })
}

async function requirePortfolio() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const portfolio = await resolveActivePortfolio(user.id, supabase)
  if (portfolio.mode === 'empty') return { response: noPortfolioResponse() }
  if (portfolio.mode !== 'portfolio') return { response: migrationRequired() }
  return { userId: user.id, portfolioId: portfolio.portfolioId }
}

function rpcFailure(error: { code?: string; message?: string }, label: string) {
  if (isMigrationMissing(error)) return migrationRequired()
  const mapped = mapCapitalRpcError(String(error.message ?? ''))
  if (mapped.status >= 500) console.error(`[capital-movements:${label}] failed:`, error)
  return NextResponse.json({ error: mapped.message }, { status: mapped.status })
}

export async function GET() {
  const context = await requirePortfolio()
  if ('response' in context) return context.response
  const serviceClient = await createServiceClient()
  const { data, error } = await serviceClient
    .from('portfolio_capital_movements')
    .select('id, movement_type, amount, occurred_at, note, created_at, updated_at')
    .eq('user_id', context.userId)
    .eq('portfolio_id', context.portfolioId)
    .order('occurred_at', { ascending: false })
    .order('created_at', { ascending: false })
  if (error) {
    if (isMigrationMissing(error)) return migrationRequired()
    console.error('[capital-movements:GET] load failed:', error)
    return NextResponse.json({ error: 'โหลดประวัติเติมทุนไม่สำเร็จ' }, { status: 500 })
  }
  const items = (data ?? []).map(row => ({
    id: String(row.id),
    movement_type: String(row.movement_type),
    amount: Number(row.amount),
    occurred_at: String(row.occurred_at),
    note: row.note === null ? null : String(row.note),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  }))
  return NextResponse.json({ items }, { headers: { 'Cache-Control': 'no-store' } })
}

async function save(request: NextRequest, id: string | null) {
  const context = await requirePortfolio()
  if ('response' in context) return context.response
  let input
  try {
    const parsed = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new CapitalValidationError('ข้อมูลไม่ถูกต้อง')
    input = parseCapitalMovementInput(parsed as Record<string, unknown>)
  } catch (error) {
    return NextResponse.json({ error: error instanceof CapitalValidationError ? error.message : 'ข้อมูลไม่ถูกต้อง' }, { status: 400 })
  }
  const serviceClient = await createServiceClient()
  const { data, error } = await serviceClient.rpc('save_capital_movement', {
    p_user_id: context.userId,
    p_portfolio_id: context.portfolioId,
    p_id: id,
    p_type: input.movement_type,
    p_amount: input.amount,
    p_occurred_at: input.occurred_at,
    p_note: input.note,
  })
  if (error) return rpcFailure(error, id ? 'PUT' : 'POST')
  return NextResponse.json({ ok: true, ...(data as Record<string, unknown>) })
}

function idFrom(request: NextRequest): string | NextResponse {
  try {
    return parseCapitalId(request.nextUrl.searchParams.get('id'))
  } catch (error) {
    return NextResponse.json({ error: error instanceof CapitalValidationError ? error.message : 'รายการไม่ถูกต้อง' }, { status: 400 })
  }
}

export async function POST(request: NextRequest) {
  return save(request, null)
}

export async function PUT(request: NextRequest) {
  const id = idFrom(request)
  if (typeof id !== 'string') return id
  return save(request, id)
}

export async function DELETE(request: NextRequest) {
  const id = idFrom(request)
  if (typeof id !== 'string') return id
  const context = await requirePortfolio()
  if ('response' in context) return context.response
  const serviceClient = await createServiceClient()
  const { data, error } = await serviceClient.rpc('delete_capital_movement', {
    p_user_id: context.userId,
    p_portfolio_id: context.portfolioId,
    p_id: id,
  })
  if (error) return rpcFailure(error, 'DELETE')
  return NextResponse.json({ ok: true, ...(data as Record<string, unknown>) })
}

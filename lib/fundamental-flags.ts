// v1.47.0: ป้ายเตือนจากงบ (Finnhub) และราคาที่ลงแรง — แสดงผลอย่างเดียว ไม่เปลี่ยน action และไม่ส่งให้ AI
// เกณฑ์เป็นค่าตั้งต้น ยังไม่ผ่านการทดสอบย้อนหลัง
// ฟังก์ชันบริสุทธิ์ ไม่มี runtime import (มีเฉพาะ import type) เพื่อให้ใช้ได้ทั้งเซิร์ฟเวอร์ หน้าจอ และเทสต์
import type { FundamentalFlagId, FundamentalFlags, FundamentalMetrics, TechnicalSnapshot } from '@/types'

export const DROP_20D_WARN_PCT = 20

const MISSING_LABEL: Record<FundamentalFlagId, string> = {
  GROSS_MARGIN: 'มาร์จินขั้นต้น',
  FREE_CASH_FLOW: 'กระแสเงินสดอิสระ',
  DROP_20D: 'ราคาย้อนหลัง 20 วันทำการ',
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function evaluateFundamentalFlags(
  metrics: FundamentalMetrics | null | undefined,
  technical: Pick<TechnicalSnapshot, 'return20dPct'> | null | undefined,
  // จาก lib/stock-meta.ts: ไทย (ตารางในแอป) หรืออังกฤษ (Yahoo)
  sector: string | null | undefined,
): FundamentalFlags {
  const values = {
    grossMarginPct: finite(metrics?.grossMarginPct),
    fcfPerShare: finite(metrics?.fcfPerShare),
    revenueGrowthPct: finite(metrics?.revenueGrowthPct),
    return20dPct: finite(technical?.return20dPct),
  }
  const financial = /การเงิน|financ/i.test(sector ?? '')
  const warnings: FundamentalFlagId[] = []
  const missing: FundamentalFlagId[] = []
  const check = (id: FundamentalFlagId, value: number | null, limit: number) => {
    if (value === null) missing.push(id)
    else if (value < limit) warnings.push(id)
  }
  // เงินฝาก/สินเชื่อทำให้กระแสเงินสดของธุรกิจการเงินติดลบได้ตามปกติของธุรกิจ จึงไม่ใช้สองเกณฑ์นี้
  if (!financial) {
    check('GROSS_MARGIN', values.grossMarginPct, 0)
    // ไม่รู้กลุ่มธุรกิจ = อาจเป็นธนาคาร จึงยังตัดสินกระแสเงินสดไม่ได้
    check('FREE_CASH_FLOW', sector ? values.fcfPerShare : null, 0)
  }
  check('DROP_20D', values.return20dPct, -DROP_20D_WARN_PCT)
  return { warnings, missing, financial, ...values }
}

const signed = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}%`

// badges = ป้ายสั้นบนการ์ด, lines = รายละเอียดใน "ดูเหตุผล"
export function describeFundamentalFlags(flags: FundamentalFlags): { badges: string[]; lines: string[] } {
  const { warnings, missing, financial, grossMarginPct, fcfPerShare, revenueGrowthPct, return20dPct } = flags
  const badges = warnings.map(id => id === 'GROSS_MARGIN'
    ? 'มาร์จินขั้นต้นติดลบ'
    : id === 'FREE_CASH_FLOW'
      ? 'กระแสเงินสดอิสระติดลบ'
      : `ราคาลง ${Math.abs(return20dPct ?? 0).toFixed(1)}% ใน 20 วันทำการ`)

  const lines: string[] = []
  if (financial) {
    lines.push('ธุรกิจการเงิน: ไม่ใช้เกณฑ์มาร์จินขั้นต้นและกระแสเงินสดอิสระ')
  } else {
    const business = [
      grossMarginPct !== null ? `มาร์จินขั้นต้น ${signed(grossMarginPct)}` : null,
      // ไม่บอกตัวเลข เพราะบางบริษัทรายงานเป็นสกุลอื่น (เช่น NVO เป็น DKK)
      fcfPerShare !== null && !missing.includes('FREE_CASH_FLOW') ? `กระแสเงินสดอิสระ${fcfPerShare < 0 ? 'ติดลบ' : 'ไม่ติดลบ'}` : null,
      revenueGrowthPct !== null ? `รายได้ ${signed(revenueGrowthPct)} จากปีก่อน` : null,
    ].filter(item => item !== null)
    if (business.length > 0) lines.push(`งบ 12 เดือนล่าสุดที่ Finnhub มี: ${business.join(' · ')}`)
  }
  if (return20dPct !== null) lines.push(`ราคาปิดเทียบ 20 วันทำการก่อน: ${signed(return20dPct)}`)
  if (missing.length > 0) lines.push(`ไม่มีข้อมูล: ${missing.map(id => MISSING_LABEL[id]).join(', ')}`)
  return { badges, lines }
}

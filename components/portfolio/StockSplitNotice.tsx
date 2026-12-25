import Link from 'next/link'
import type { SplitPauseKind } from '@/lib/stock-splits'

// v1.46.0: ป้ายเดียวกันบนหน้าพอร์ตและคำแนะนำวันนี้ — บอกว่าตัวไหนพักคำแนะนำไว้เพราะแตกพาร์/รวมพาร์
export default function StockSplitNotice({ pauses, checkFailed = false }: { pauses: Record<string, SplitPauseKind>; checkFailed?: boolean }) {
  const symbols = (kind: SplitPauseKind) => Object.keys(pauses).filter(symbol => pauses[symbol] === kind).sort().join(', ')
  const unconfirmed = symbols('UNCONFIRMED')
  const oldResult = symbols('OLD_RESULT')
  if (!unconfirmed && !oldResult && !checkFailed) return null
  return (
    <div className="space-y-2" data-testid="stock-split-notice">
      {unconfirmed && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300" role="status" data-testid="stock-split-unconfirmed">
          ⚠️ {unconfirmed} แตกพาร์หรือรวมพาร์แล้ว แต่ยังไม่ได้ยืนยัน จำนวนหุ้นและกำไร/ขาดทุนของตัวนี้จึงยังไม่ถูกต้อง ระบบพักคำแนะนำไว้ก่อน{' '}
          <Link href="/transactions#stock-splits" className="font-semibold underline">ไปยืนยันที่หน้าธุรกรรม</Link>
        </p>
      )}
      {oldResult && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300" role="status" data-testid="stock-split-old-result">
          ⚠️ ผลวิเคราะห์เดิมของ {oldResult} ใช้ราคาก่อนแตกพาร์ จึงซ่อนไว้จนกว่าจะวิเคราะห์ใหม่
        </p>
      )}
      {checkFailed && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300" role="status" data-testid="stock-split-check-failed">
          ⚠️ ตรวจการแตกพาร์ไม่สำเร็จในรอบนี้ ถ้าหุ้นที่ถือเพิ่งแตกพาร์ ตัวเลขด้านล่างอาจยังไม่ถูกต้อง
        </p>
      )}
    </div>
  )
}

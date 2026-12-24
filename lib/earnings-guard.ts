import type { DetailedAnalysisResult, EarningsInfo } from '@/types'
import { appendDecisionStep } from '@/lib/analysis-execution-guard'
import { EARNINGS_BLOCK_DAYS } from '@/lib/buy-rule-checklist'

/**
 * v1.45.2: the BUY rule "no earnings within 7 days" was only an instruction to the AI. This makes it hold every time:
 * a BUY with a known earnings date 0-7 days ahead becomes HOLD. An unknown date does not block; the card warns instead.
 * Runs before position sizing, so a blocked BUY takes no share of the available cash. SELL and HOLD are never changed.
 */
export function applyEarningsBuyGuard(
  result: DetailedAnalysisResult,
  earnings: EarningsInfo | null | undefined,
): DetailedAnalysisResult {
  if (result.error || result.recommendation.action !== 'BUY' || !earnings) return result
  const days = earnings.daysUntil
  if (!Number.isFinite(days) || days < 0 || days > EARNINGS_BLOCK_DAYS) return result

  const when = days === 0 ? 'วันนี้' : `ในอีก ${days} วัน`
  const note = `ระบบปรับ BUY เป็น HOLD: ประกาศงบ${when} (${earnings.date}) อยู่ในช่วงงดซื้อ ${EARNINGS_BLOCK_DAYS} วันก่อนงบ`
  const caution = result.risksAndOpportunities?.caution ?? ''
  return appendDecisionStep({
    ...result,
    sizing: undefined,
    recommendation: { ...result.recommendation, action: 'HOLD', buyConditions: note, sellConditions: '' },
    summary: `${note}\n${result.summary}`,
    risksAndOpportunities: {
      caution: [note, caution].filter(Boolean).join(' | '),
      opportunity: result.risksAndOpportunities?.opportunity ?? '',
    },
  }, { guard: 'EARNINGS_SOON', from: 'BUY', to: 'HOLD', note })
}

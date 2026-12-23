// v1.45.0: buy/sell signals are judged by direction and HOLD by a narrow range (see get_track_record), so one mixed percentage
// says little. The rows come from /api/track-record unchanged; this only groups them.
export interface TrackRecordSignal {
  symbol: string
  action: string
  is_correct: boolean
}

export interface SignalScore {
  total: number
  correct: number
  pct: number | null
}

export const MIN_SIGNALS_FOR_CONCLUSION = 10

export function scoreSignals(rows: TrackRecordSignal[]): SignalScore {
  const correct = rows.filter(row => row.is_correct).length
  return { total: rows.length, correct, pct: rows.length ? Math.round((correct / rows.length) * 1000) / 10 : null }
}

export function splitTrackRecord(rows: TrackRecordSignal[]): { trades: SignalScore; buy: SignalScore; sell: SignalScore; hold: SignalScore } {
  const buy = rows.filter(row => row.action === 'BUY')
  const sell = rows.filter(row => row.action === 'SELL_PARTIAL' || row.action === 'SELL_ALL')
  return { trades: scoreSignals([...buy, ...sell]), buy: scoreSignals(buy), sell: scoreSignals(sell), hold: scoreSignals(rows.filter(row => row.action === 'HOLD')) }
}

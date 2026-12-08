'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { Counts, Trend } from '@/lib/market-intelligence'

// v1.41.74: สรุปอารมณ์ตลาดจากข่าว (7/30 วัน) ในหน้า "คำแนะนำวันนี้" — อ่านจาก /api/market-intelligence (GET, ไม่เรียก AI)
// หน้าเต็ม /intelligence ยังเข้าถึงได้ผ่านลิงก์ในการ์ดนี้
function MiniScore({ label, value }: { label: string; value: Counts }) {
  const score = value.score
  const tone = score === null ? 'text-gray-400' : score > 10 ? 'text-green-400' : score < -10 ? 'text-red-400' : 'text-blue-300'
  return (
    <div className="rounded-lg border border-gray-800 bg-gray-950/60 p-3">
      <p className="text-xs text-gray-400">{label}</p>
      <p className={`mt-1 text-xl font-bold ${tone}`}>{score === null ? 'ข้อมูลไม่พอ' : (score > 0 ? '+' : '') + score}</p>
      <p className="mt-1 text-[11px] text-gray-500">บวก {value.positive} · กลาง {value.neutral} · ลบ {value.negative} · จำแนกได้ {value.sample} หัวข้อ</p>
    </div>
  )
}

export default function MarketSentimentSummary() {
  const [sentiment, setSentiment] = useState<Trend | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    let cancelled = false
    fetch('/api/market-intelligence', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('load failed')
        return await response.json() as { sentiment?: Trend }
      })
      .then(payload => {
        if (cancelled) return
        setSentiment(payload.sentiment ?? null)
        setState(payload.sentiment ? 'ready' : 'error')
      })
      .catch(() => { if (!cancelled) setState('error') })
    return () => { cancelled = true }
  }, [])

  return (
    <section aria-labelledby="market-sentiment-title" className="mb-4 rounded-xl border border-gray-800 bg-gray-900/50 p-4" data-testid="market-sentiment-summary">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="market-sentiment-title" className="text-sm font-semibold text-white">🧠 อารมณ์ตลาดจากข่าว</h2>
        <Link href="/intelligence" className="text-xs font-semibold text-blue-400 hover:text-blue-300">ดูวิเคราะห์ตลาดเต็ม →</Link>
      </div>
      {state === 'loading' && <p className="text-xs text-gray-500">กำลังโหลด...</p>}
      {state === 'error' && <p className="text-xs text-amber-300">โหลดสรุปอารมณ์ตลาดไม่สำเร็จ ดูรายละเอียดได้ที่หน้าวิเคราะห์ตลาด</p>}
      {state === 'ready' && sentiment && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <MiniScore label="ย้อนหลัง 7 วัน" value={sentiment.week} />
            <MiniScore label="ย้อนหลัง 30 วัน" value={sentiment.month} />
          </div>
          <p className="mt-2 text-[11px] text-gray-500">คะแนนข่าวของหุ้นในพอร์ต/ติดตาม -100 ถึง +100 · ไม่ใช่คะแนน Sentiment ทั้งตลาด</p>
        </>
      )}
    </section>
  )
}

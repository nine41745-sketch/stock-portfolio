'use client'

import { useEffect, useState } from 'react'
import type { ClientSplitState, RecordedSplit } from '@/lib/stock-splits'

// ใช้แทนเมื่อโหลดไม่สำเร็จ: ยังซ่อนผลที่ติดเครื่องหมายราคากระโดดได้ แม้ไม่รู้ข้อมูลการแตกพาร์
export const NO_SPLIT_STATE: ClientSplitState = { recorded: [], pending: [], unchecked: [] }

/** null = ตรวจไม่สำเร็จ (หน้าที่เรียกต้องบอกผู้ใช้) */
export async function fetchSplitState(): Promise<ClientSplitState | null> {
  try {
    const response = await fetch('/api/stock-splits', { cache: 'no-store' })
    if (!response.ok) return null
    const state = await response.json() as Partial<ClientSplitState>
    return Array.isArray(state.recorded) && Array.isArray(state.pending)
      ? { recorded: state.recorded, pending: state.pending, unchecked: Array.isArray(state.unchecked) ? state.unchecked : [] }
      : null
  } catch {
    return null
  }
}

/** เฉพาะที่บันทึกแล้ว ไม่ถามผู้ให้บริการราคา; โหลดไม่ได้ = โยน error */
export async function fetchRecordedSplits(): Promise<RecordedSplit[]> {
  const response = await fetch('/api/stock-splits?recorded=1', { cache: 'no-store' })
  if (!response.ok) throw new Error(`stock splits ${response.status}`)
  const payload = await response.json() as { recorded?: RecordedSplit[] }
  return Array.isArray(payload.recorded) ? payload.recorded : []
}

/** รายการแตกพาร์ที่บันทึกแล้ว ใช้แสดงคำเตือนเสริม โหลดไม่ได้ = ไม่แสดง */
export function useRecordedSplits(): RecordedSplit[] {
  const [splits, setSplits] = useState<RecordedSplit[]>([])
  useEffect(() => {
    let cancelled = false
    fetchRecordedSplits()
      .then(recorded => { if (!cancelled) setSplits(recorded) })
      .catch(() => { /* ข้อมูลเสริม */ })
    return () => { cancelled = true }
  }, [])
  return splits
}

'use client'

import { useSyncExternalStore } from 'react'
import { FALLBACK_USD_THB_RATE } from '@/lib/constants'

// v1.41.73: shared USD/THB display preference + exchange rate for every page (header toggle).
// Only the display currency lives here; every calculation stays in USD and converts at render time.
export type DisplayCurrency = 'usd' | 'thb'
export type ExchangeRateSource = 'loading' | 'live' | 'fallback'

export interface CurrencyState {
  currency: DisplayCurrency
  exchangeRate: number
  exchangeRateSource: ExchangeRateSource
}

const STORAGE_KEY = 'stock-portfolio-display-currency'
const SERVER_STATE: CurrencyState = { currency: 'usd', exchangeRate: FALLBACK_USD_THB_RATE, exchangeRateSource: 'loading' }

let state: CurrencyState = SERVER_STATE
let hydrated = false
let rateRequested = false
const listeners = new Set<() => void>()

function emit(next: CurrencyState) {
  state = next
  listeners.forEach(listener => listener())
}

function readStoredCurrency(): DisplayCurrency {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'thb' ? 'thb' : 'usd'
  } catch {
    return 'usd'
  }
}

async function loadExchangeRate() {
  try {
    const res = await fetch('/api/exchange-rate')
    if (!res.ok) throw new Error('exchange rate request failed')
    const d = await res.json() as { rate?: unknown; source?: 'live' | 'fallback' }
    if (typeof d.rate !== 'number' || !Number.isFinite(d.rate) || d.rate <= 0) throw new Error('invalid FX rate')
    emit({ ...state, exchangeRate: d.rate, exchangeRateSource: d.source === 'live' ? 'live' : 'fallback' })
  } catch {
    emit({ ...state, exchangeRate: FALLBACK_USD_THB_RATE, exchangeRateSource: 'fallback' })
  }
}

function subscribe(listener: () => void) {
  if (!hydrated && typeof window !== 'undefined') {
    hydrated = true
    state = { ...state, currency: readStoredCurrency() }
  }
  if (!rateRequested && typeof window !== 'undefined') {
    rateRequested = true
    void loadExchangeRate()
  }
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function refreshExchangeRate() {
  return loadExchangeRate()
}

export function setDisplayCurrency(currency: DisplayCurrency) {
  try { window.localStorage.setItem(STORAGE_KEY, currency) } catch { /* storage unavailable */ }
  emit({ ...state, currency })
}

export function useCurrency() {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => SERVER_STATE)
  return { ...snapshot, setCurrency: setDisplayCurrency }
}

// v1.41.79: แปลงยอดเงิน (USD) เป็นบาทตอนแสดงผลด้วยเรทวันนี้ — ใช้กับยอดเงินเท่านั้น ราคาต่อหุ้น/Stop/Target คง USD
export function formatThb(value: number, rate: number): string {
  const amount = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(value * rate))
  return `${value < 0 ? '-' : ''}฿${amount}`
}

// คืนฟังก์ชันจัดรูปยอดเงินตามสกุลที่เลือก: USD ใช้ formatter เดิมของหน้า, THB แปลงด้วยเรทวันนี้
export function useMoneyFormatter(formatUsd: (value: number) => string) {
  const { currency, exchangeRate } = useCurrency()
  return (value: number | null | undefined, empty = '—'): string => {
    if (value === null || value === undefined || !Number.isFinite(value)) return empty
    return currency === 'thb' ? formatThb(value, exchangeRate) : formatUsd(value)
  }
}

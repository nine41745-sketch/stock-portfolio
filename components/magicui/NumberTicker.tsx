'use client'

// Adapted from Magic UI NumberTicker (MIT License, https://github.com/magicuidesign/magicui).
// Changes for a money dashboard:
// - the first render shows the real value (no count-up from 0, so a wrong amount is never on screen)
// - the number moves only when the value changes later (refresh, deposit, sync)
// - prefers-reduced-motion: the new value is shown at once
// - the caller's formatter is used, so currency, sign and rounding stay the same as before
import { useEffect, useRef, useState } from 'react'
import { useMotionValue, useReducedMotion, useSpring } from 'motion/react'

type NumberTickerProps = {
  value: number
  format: (value: number) => string
  className?: string
}

export default function NumberTicker({ value, format, className }: NumberTickerProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const formatRef = useRef(format)
  const [initialText] = useState(() => format(value))
  const reduceMotion = useReducedMotion()
  const motionValue = useMotionValue(value)
  const spring = useSpring(motionValue, { damping: 60, stiffness: 100 })

  useEffect(() => {
    formatRef.current = format
    if (ref.current) ref.current.textContent = format(spring.get())
  }, [format, spring])

  useEffect(() => spring.on('change', latest => {
    if (ref.current) ref.current.textContent = formatRef.current(latest)
  }), [spring])

  useEffect(() => {
    if (reduceMotion) {
      motionValue.jump(value)
      spring.jump(value)
      if (ref.current) ref.current.textContent = formatRef.current(value)
      return
    }
    motionValue.set(value)
  }, [value, reduceMotion, motionValue, spring])

  return (
    <span ref={ref} className={`inline-block tabular-nums ${className ?? ''}`.trim()}>
      {initialText}
    </span>
  )
}

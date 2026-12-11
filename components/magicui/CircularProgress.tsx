// Adapted from Magic UI AnimatedCircularProgressBar (MIT License, https://github.com/magicuidesign/magicui).
// Decorative only: the percentage text next to it carries the meaning, so the ring is hidden from screen readers.
// The arc moves with a CSS transition when the value changes; motion-reduce turns the transition off.
// Colors use currentColor so the existing light-theme overrides for text-* classes still apply.
const RADIUS = 40
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

type CircularProgressProps = {
  value: number | null
  className?: string
  colorClassName?: string
  sizeClassName?: string
}

export default function CircularProgress({ value, className, colorClassName = 'text-blue-400', sizeClassName = 'h-10 w-10' }: CircularProgressProps) {
  const pct = value === null || !Number.isFinite(value) ? 0 : Math.max(0, Math.min(100, value))
  const filled = (pct / 100) * CIRCUMFERENCE
  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden="true"
      focusable="false"
      className={`${sizeClassName} shrink-0 -rotate-90 ${className ?? ''}`.trim()}
    >
      <circle cx="50" cy="50" r={RADIUS} fill="none" stroke="currentColor" strokeWidth="10" className="text-gray-500 opacity-30" />
      <circle
        cx="50"
        cy="50"
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${CIRCUMFERENCE}`}
        className={`${colorClassName} transition-[stroke-dasharray] duration-700 ease-out motion-reduce:transition-none`}
      />
    </svg>
  )
}

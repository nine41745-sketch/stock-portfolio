import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// v1.44.7: the app is written dark-first; app/globals.css gives each dark-only colour class a light-mode value.
// A pale text class or a dark background class without one is unreadable in light mode, so every page is scanned here.
const css = fs.readFileSync('app/globals.css', 'utf8').replace(/\r\n/g, '\n')
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.tsx') ? [path.join(dir, e.name).replaceAll('\\', '/')] : [])
// the PIN screens keep one fixed dark design in both themes
const FIXED_DARK = new Set(['app/pin/page.tsx', 'components/auth/PinGate.tsx'])
const LOCAL_SCOPE = { 'components/portfolio/DailyActionsWorkspace.tsx': '.daily-actions ', 'components/portfolio/RiskDashboard.tsx': '.risk-dashboard ' }

export function missingLightColours(source, scope = '') {
  const missing = new Set()
  for (const [, cls] of source.matchAll(/(?<![\w:-])((?:hover:)?(?:text|bg)-[a-z]+-\d+(?:\/\d+)?)(?![\w/])/g)) {
    const [, kind, hue, shade] = cls.match(/(text|bg)-([a-z]+)-(\d+)/)
    if (kind === 'text' ? Number(shade) > 400 : Number(shade) < 700) continue
    const solid = kind === 'bg' && hue !== 'gray' && !cls.includes('/')
    if (solid && cls.startsWith('hover:')) continue // the button keeps the white text of its base colour
    const selector = '.' + cls.replace(/[:/]/g, '\\$&') + (cls.startsWith('hover:') ? ':hover' : '') + (solid ? '.text-white' : '')
    if (!['', scope].some(s => [' {', ','].some(end => css.includes('[data-theme="light"] ' + s + selector + end)))) missing.add(cls)
  }
  return [...missing]
}

const files = [...walk('app'), ...walk('components')].filter(file => !FIXED_DARK.has(file))
assert.ok(files.length > 30, 'the scan covers the app')
const problems = files.flatMap(file => missingLightColours(fs.readFileSync(file, 'utf8'), LOCAL_SCOPE[file]).map(cls => `${file}: ${cls}`))
assert.deepEqual(problems, [], 'these colours have no light-mode value in app/globals.css')
// the scan itself must notice a missing colour
assert.deepEqual(missingLightColours('"text-lime-200/70 bg-gray-950/35 text-amber-200 dark:text-lime-100"'), ['text-lime-200/70', 'bg-gray-950/35'])

console.log(`✓ Light mode colour tests passed (${files.length} files)`)

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { renderAuditSummary } from './qa/summarize-npm-audit.mjs'

const bracesAdvisory = {
  source: 1240992,
  name: 'braces',
  dependency: 'braces',
  title: 'braces vulnerable to stack-exhaustion denial of service through deeply nested patterns',
  url: 'https://github.com/advisories/GHSA-vfj7-8cjw-p6xm',
  severity: 'high',
  range: '<=3.0.3',
}

function makeAudit({ extraAdvisory = false, critical = 0, nonMajorFix = false, invalidPath = false, includeEslint = true } = {}) {
  const dependencyLinks = {
    braces: [bracesAdvisory],
    chokidar: ['braces'],
    micromatch: ['braces'],
    tailwindcss: ['chokidar', 'micromatch'],
  }
  if (includeEslint) Object.assign(dependencyLinks, {
    'fast-glob': ['micromatch'],
    '@next/eslint-plugin-next': ['fast-glob'],
    'eslint-config-next': ['@next/eslint-plugin-next'],
  })
  const vulnerabilities = Object.fromEntries(Object.entries(dependencyLinks).map(([name, via]) => [name, {
    name, severity: 'high', isDirect: false, range: '*', via,
  }]))
  Object.assign(vulnerabilities.braces, {
    effects: ['chokidar', 'micromatch'],
    nodes: ['node_modules/braces'],
  })
  vulnerabilities.braces.fixAvailable = nonMajorFix
    ? { name: 'braces', version: '3.0.4', isSemVerMajor: false }
    : { name: 'tailwindcss', version: '4.3.3', isSemVerMajor: true }

  if (extraAdvisory) {
    vulnerabilities.micromatch.via.push({ source: 99999, name: 'micromatch', url: 'https://github.com/advisories/GHSA-other-1234-5678', severity: 'high', range: '<4.0.0' })
  }

  const braces = { version: '3.0.3' }
  const tree = {
    name: invalidPath ? 'other-project' : 'stock-portfolio',
    dependencies: {
      tailwindcss: { version: '3.4.19', dependencies: {
        chokidar: { version: '3.6.0', dependencies: { braces } },
        'fast-glob': { version: '3.3.3', dependencies: { micromatch: { version: '4.0.8', dependencies: { braces } } } },
        micromatch: { version: '4.0.8', dependencies: { braces } },
      } },
    },
  }
  if (includeEslint) tree.dependencies['eslint-config-next'] = { version: '16.4.5', dependencies: {
    '@next/eslint-plugin-next': { version: '16.4.5', dependencies: {
      'fast-glob': { version: '3.3.1', dependencies: {
          // npm ls --json can omit a deduped child edge although audit.via reports
          // fast-glob -> micromatch -> braces and the installed tree resolves it.
          micromatch: { version: '4.0.8' },
      } },
    } },
  } }
  const high = Object.keys(vulnerabilities).length
  return {
    report: {
      metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high, critical, total: high + critical } },
      vulnerabilities,
    },
    npmTree: tree,
  }
}

// GHSA-vfj7-8cjw-p6xm was withdrawn by GitHub on 2026-10-23 and its CI exception was removed in v1.41.26.
// The old braces-shaped report must now fail closed instead of being accepted.
const describedRealShape = makeAudit()
const formerlyAccepted = renderAuditSummary({ ...describedRealShape, exitCode: 1, mode: 'Full', commit: 'synthetic-shape' })
assert.equal(formerlyAccepted.status, 'FINDINGS')
assert.ok(!/Accepted exception/i.test(formerlyAccepted.markdown), 'A braces report must not be reported as an accepted exception')
assert.match(formerlyAccepted.markdown, /GHSA-vfj7-8cjw-p6xm/)
assert.match(formerlyAccepted.markdown, /tailwindcss@3\.4\.19 > chokidar@3\.6\.0 > braces@3\.0\.3/)
assert.equal(renderAuditSummary({ ...describedRealShape, exitCode: 0, mode: 'Full' }).status, 'FINDINGS')

assert.equal(renderAuditSummary({ ...makeAudit({ extraAdvisory: true }), exitCode: 1, mode: 'Full' }).status, 'FINDINGS')
assert.equal(renderAuditSummary({ ...makeAudit({ critical: 1 }), exitCode: 1, mode: 'Full' }).status, 'FINDINGS')
assert.equal(renderAuditSummary({ ...makeAudit({ nonMajorFix: true }), exitCode: 1, mode: 'Full' }).status, 'FINDINGS')
assert.equal(renderAuditSummary({ ...makeAudit({ invalidPath: true }), exitCode: 1, mode: 'Full' }).status, 'FINDINGS')
assert.equal(renderAuditSummary({ ...describedRealShape, exitCode: 1, mode: 'Production-only' }).status, 'FINDINGS')
assert.equal(renderAuditSummary({ ...makeAudit({ includeEslint: false }), exitCode: 1, mode: 'Full' }).status, 'FINDINGS')

const clean = renderAuditSummary({
  report: { metadata: { vulnerabilities: { critical: 0, high: 0, moderate: 0, low: 0, info: 0 } }, vulnerabilities: {} },
  npmTree: describedRealShape.npmTree, exitCode: 0, mode: 'Production-only',
})
assert.equal(clean.status, 'PASS')

const blocked = renderAuditSummary({ report: { error: { code: 'ENOTFOUND' } }, npmTree: {}, exitCode: 1, mode: 'Full' })
assert.equal(blocked.status, 'BLOCKED')

const ciWorkflow = readFileSync('.github/workflows/ci.yml', 'utf8')
assert.match(ciWorkflow, /npm audit --omit=dev --audit-level=high --json/)
assert.match(ciWorkflow, /\[ "\$PRODUCTION_AUDIT_STATUS" != "PASS" \]/)
assert.match(ciWorkflow, /\[ "\$FULL_AUDIT_STATUS" != "PASS_WITH_EXCEPTION" \]/)

console.log('✓ Audit classifier no longer accepts the withdrawn braces advisory and fails closed on every braces-shaped report')

function makeMinimatchAdvisory(range) {
  return {
    source: 9999999,
    name: 'minimatch',
    dependency: 'minimatch',
    url: 'https://github.com/advisories/GHSA-g3hv-75wg-m249',
    severity: 'moderate',
    range,
  }
}

function makeMinimatchAudit({ extraAdvisory = false, productionNode = false, nonDevAncestor = false, packageRange = '<11.0.1', advisoryRange = '<11.0.1' } = {}) {
  const vulnerabilities = {
    minimatch: {
      name: 'minimatch', severity: 'moderate', isDirect: false, range: packageRange,
      via: [makeMinimatchAdvisory(advisoryRange)], effects: ['eslint'], nodes: ['node_modules/minimatch'], fixAvailable: true,
    },
    eslint: {
      name: 'eslint', severity: 'moderate', isDirect: false, range: '*',
      via: ['minimatch', 'eslint'], effects: [], nodes: ['node_modules/eslint'], fixAvailable: true,
    },
  }
  const tree = {
    name: 'stock-portfolio',
    dependencies: {
      eslint: { version: '9.39.5', dependencies: { minimatch: { version: '10.2.6' } } },
    },
  }
  const packages = {
    '': { name: 'stock-portfolio', version: '1.41.17' },
    'node_modules/eslint': { version: '9.39.5', dev: !nonDevAncestor },
    'node_modules/minimatch': { version: '10.2.6', dev: !productionNode },
  }
  if (extraAdvisory) {
    vulnerabilities.glob = {
      name: 'glob', severity: 'moderate', isDirect: false, range: '<11',
      via: [{ name: 'glob', url: 'https://github.com/advisories/GHSA-other-1111-2222', severity: 'moderate', range: '<11' }],
      effects: [], nodes: ['node_modules/glob'], fixAvailable: true,
    }
    tree.dependencies.glob = { version: '10.4.5' }
    packages['node_modules/glob'] = { version: '10.4.5', dev: true }
  }
  const count = Object.keys(vulnerabilities).length
  return {
    report: {
      metadata: { vulnerabilities: { info: 0, low: 0, moderate: count, high: 0, critical: 0, total: count } },
      vulnerabilities,
    },
    npmTree: tree,
    packageLock: { packages },
  }
}

// The minimatch exception (GHSA-g3hv-75wg-m249) was removed in v1.41.42 after the ESLint toolchain moved to
// minimatch 11.0.1 or later. Every formerly accepted minimatch-shaped report must now fail closed.
const minimatchOnly = makeMinimatchAudit()
const minimatchFormerlyAccepted = renderAuditSummary({ ...minimatchOnly, exitCode: 0, mode: 'Full', now: '2026-12-15' })
assert.equal(minimatchFormerlyAccepted.status, 'FINDINGS')
assert.match(minimatchFormerlyAccepted.markdown, /GHSA-g3hv-75wg-m249/i)
assert.ok(!/ข้อยกเว้นที่ยอมรับ/.test(minimatchFormerlyAccepted.markdown), 'A minimatch report must not be reported as an accepted exception')
assert.equal(renderAuditSummary({ ...minimatchOnly, exitCode: 0, mode: 'Full', now: '2026-11-01' }).status, 'FINDINGS')
assert.equal(renderAuditSummary({ ...minimatchOnly, exitCode: 1, mode: 'Full' }).status, 'FINDINGS')
assert.equal(renderAuditSummary({ ...minimatchOnly, exitCode: 0, mode: 'Production-only' }).status, 'FINDINGS')
for (const [packageRange, advisoryRange] of [
  ['<11.0.1', '<11.0.1'],
  ['7.0.0 - 11.0.0', '>=7.0.0 <11.0.1'],
  ['*', '*'],
]) {
  for (const mode of ['Full', 'Production-only']) {
    assert.equal(
      renderAuditSummary({ ...makeMinimatchAudit({ packageRange, advisoryRange }), exitCode: 0, mode, now: '2026-12-15' }).status,
      'FINDINGS',
      `minimatch-shaped report must fail closed (${mode}: ${packageRange} / ${advisoryRange})`,
    )
  }
}

const summarizerSource = readFileSync('scripts/qa/summarize-npm-audit.mjs', 'utf8')
assert.ok(!/PASS_WITH_EXCEPTION|minimatch|GHSA-/i.test(summarizerSource), 'The audit classifier must not define any accepted exception')
const installedLock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
for (const [lockPath, entry] of Object.entries(installedLock.packages)) {
  if (!lockPath.endsWith('node_modules/minimatch')) continue
  const major = Number(String(entry.version).split('.')[0])
  assert.ok(major < 7 || major > 11 || (major === 11 && entry.version !== '11.0.0'), `${lockPath}@${entry.version} is inside the GHSA-g3hv-75wg-m249 range (>=7.0.0 <11.0.1)`)
}
console.log('✓ Audit classifier no longer accepts the minimatch advisory and the lockfile holds no affected minimatch version')

// v1.41.64: GHSA-fc5q-39xc-vjpf (picomatch) was withdrawn by GitHub on 2026-11-18, so the time-boxed dev-only
// exception from v1.41.44 is removed. A picomatch-shaped report — even dev-only, exactly as accepted before — must
// now fail closed like any other finding, before and after the old expiry date.
{
  const picomatchAdvisory = { source: 1, name: 'picomatch', dependency: 'picomatch', title: 'synthetic', url: 'https://github.com/advisories/GHSA-fc5q-39xc-vjpf', severity: 'high', range: '<=4.0.7' }
  const report = {
    vulnerabilities: {
      picomatch: { name: 'picomatch', severity: 'high', isDirect: false, range: '*', via: [picomatchAdvisory], effects: ['micromatch'], nodes: ['node_modules/picomatch'], fixAvailable: false },
      micromatch: { name: 'micromatch', severity: 'high', isDirect: false, range: '*', via: ['picomatch'], effects: [], nodes: ['node_modules/micromatch'], fixAvailable: false },
    },
    metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 2, critical: 0, total: 2 } },
  }
  const npmTree = { name: 'stock-portfolio', dependencies: { micromatch: { version: '4.0.8', dependencies: { picomatch: { version: '4.0.7' } } } } }
  const packageLock = { packages: { 'node_modules/picomatch': { version: '4.0.7', dev: true }, 'node_modules/micromatch': { version: '4.0.8', dev: true } } }
  for (const mode of ['Full', 'Production-only']) {
    for (const now of [new Date('2026-12-06T00:00:00Z'), new Date('2026-12-18T00:00:00Z')]) {
      const result = renderAuditSummary({ report, npmTree, packageLock, exitCode: 1, mode, now })
      assert.equal(result.status, 'FINDINGS', `dev-only picomatch report must fail closed (${mode}, ${now.toISOString().slice(0, 10)})`)
      assert.ok(!result.markdown.includes('ข้อยกเว้น'), 'No accepted-exception line may be rendered')
    }
  }
  assert.ok(!/picomatch|acceptedPicomatch|2026-12-17/i.test(summarizerSource), 'The picomatch exception must be gone from the classifier')
  console.log('✓ Audit classifier no longer accepts the withdrawn picomatch advisory (GHSA-fc5q-39xc-vjpf)')
}

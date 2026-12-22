import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planChecks, type Replay, type WorkspacePackage } from './check-changed.mts'

const packages: WorkspacePackage[] = [
  {
    name: '@gekichumai/maimai-domain',
    dir: 'packages/maimai-domain',
    workspaceDeps: [],
    vitest: true,
    nodeTest: false,
    typechecked: true,
  },
  {
    name: '@gekichumai/dxrating-web',
    dir: 'apps/web',
    workspaceDeps: ['@gekichumai/maimai-domain'],
    vitest: true,
    nodeTest: false,
    typechecked: true,
  },
  {
    name: '@gekichumai/backend',
    dir: 'apps/backend',
    workspaceDeps: ['@gekichumai/maimai-domain', '@gekichumai/oneshot-renderer'],
    vitest: true,
    nodeTest: false,
    typechecked: true,
  },
  {
    name: '@gekichumai/sentry-fixes',
    dir: 'scripts/sentry-fixes',
    workspaceDeps: [],
    vitest: false,
    nodeTest: true,
    typechecked: false,
  },
]

const replays: Replay[] = [
  {
    id: 'fixture-format',
    needs: [],
    touches: ['apps/backend/src/lib/functions/__fixtures__/page.html'],
    check: 'true',
  },
  { id: 'hydration', needs: ['e2e'], touches: ['apps/web/src/pages/PlatesPage.tsx'], check: 'true' },
  { id: 'untouched', needs: [], touches: ['apps/admin/src/app.tsx'], check: 'true' },
]

const plan = (changed: string[], relatedTests: string[] = []) =>
  planChecks({ changed, existing: changed, packages, replays, relatedTests: () => relatedTests })
const labels = (changed: string[]) => plan(changed).steps.map((step) => step.label)

test('docs and completeness checks run on every change; the formatter sees every file type', () => {
  const { steps } = plan(['AGENTS.md', 'apps/backend/src/lib/functions/__fixtures__/page.html'])
  assert.deepEqual(
    steps.map((step) => step.label),
    [
      'Format (oxfmt)',
      'Docs paths',
      'Completeness (migrations, hydration matrix, published tables)',
      'Guard replays on the changed files',
    ],
  )
  assert.deepEqual(steps[0].args.slice(-2), ['AGENTS.md', 'apps/backend/src/lib/functions/__fixtures__/page.html'])
  assert.deepEqual(steps.at(-1)!.args, ['guard:replays', '--only', 'fixture-format'])
})

test('vitest related runs in each package the change reaches, through workspace dependencies', () => {
  assert.deepEqual(labels(['packages/maimai-domain/src/rating.ts']), [
    'Format (oxfmt)',
    'Lint (oxlint)',
    'Docs paths',
    'Completeness (migrations, hydration matrix, published tables)',
    '@gekichumai/maimai-domain: vitest related',
    '@gekichumai/maimai-domain: tsc',
    '@gekichumai/dxrating-web: vitest related',
    'Build @gekichumai/oneshot-renderer',
    '@gekichumai/backend: tsc',
  ])
})

test('a change to the replay runner runs test:infra, whose glob covers its tests', () => {
  assert.ok(labels(['scripts/guard-replays/run.ts']).includes('test:infra'))
  assert.ok(labels(['infra/runtime-targets.test.mts']).includes('test:infra'))
  assert.ok(!labels(['apps/web/src/router.tsx']).includes('test:infra'))
})

test('Postgres tests and replays that need a service are named, not run', () => {
  const { steps, notRun } = plan(
    ['apps/backend/src/router.ts', 'apps/web/src/pages/PlatesPage.tsx'],
    ['apps/backend/src/test/private-route-binding.test.ts'],
  )
  assert.ok(!steps.some((step) => step.args.join(' ').includes('vp test run')))
  assert.match(notRun[0], /dxrating-web typecheck needs a current route tree/)
  assert.match(notRun[1], /vp test run src\/test\/private-route-binding\.test\.ts/)
  assert.match(notRun[2], /guard replay hydration needs e2e: pnpm guard:replays --needs e2e --only hydration/)
})

// #839 pushed a type error and a failing test that needed no database; #795 a failing OpenAPI example test
test('a backend change is typechecked, and its related tests that need no Postgres run', () => {
  const { steps, notRun } = plan(
    ['apps/backend/src/services/chart-puzzle/service.ts'],
    ['apps/backend/src/services/chart-puzzle/service.test.ts', 'apps/backend/src/test/chart-puzzle.test.ts'],
  )
  const commands = steps.map((step) => step.args.join(' '))
  assert.ok(commands.includes('--filter @gekichumai/backend exec tsc --noEmit'))
  assert.ok(
    commands.includes('--filter @gekichumai/backend exec vp test run src/services/chart-puzzle/service.test.ts'),
  )
  assert.match(notRun[0], /vp test run src\/test\/chart-puzzle\.test\.ts$/)
})

test('a web change gets the type-aware lint, and a typecheck once its route tree is current', () => {
  const changed = ['apps/web/src/pages/PlatesPage.tsx']
  const { steps } = planChecks({
    changed,
    existing: changed,
    packages,
    replays: [],
    webRoutesGenerated: true,
    relatedTests: () => [],
  })
  const planned = steps.map((step) => step.label)
  assert.ok(planned.includes('Lint (type-aware)'))
  assert.ok(planned.includes('@gekichumai/dxrating-web: tsc'))
})

test('a replay whose files have uncommitted changes is named, since the runner will not patch them', () => {
  const { steps, notRun } = planChecks({
    changed: ['apps/backend/src/lib/functions/__fixtures__/page.html'],
    existing: ['apps/backend/src/lib/functions/__fixtures__/page.html'],
    packages: [],
    replays,
    uncommitted: ['apps/backend/src/lib/functions/__fixtures__/page.html'],
    relatedTests: () => [],
  })
  assert.ok(!steps.some((step) => step.label.startsWith('Guard replays')))
  assert.match(
    notRun[0],
    /fixture-format patches .*uncommitted changes; commit, then: pnpm guard:replays --only fixture-format/,
  )
})

test('a node:test package runs its own tests, and a replay runs when its own files change', () => {
  assert.ok(labels(['scripts/sentry-fixes/check.ts']).includes('@gekichumai/sentry-fixes: node --test'))
  const { steps } = plan(['scripts/guard-replays/replays/untouched/replay.json'])
  assert.deepEqual(steps.at(-1)!.args, ['guard:replays', '--only', 'untouched'])
})
test('the commits since the merge base are checked for stray Sentry Fixes lines', () => {
  const { steps } = planChecks({
    changed: ['README.md'],
    existing: ['README.md'],
    packages,
    replays,
    base: 'abc123',
    relatedTests: () => [],
  })
  assert.deepEqual(steps.find((step) => step.label === 'Sentry Fixes lines in the commits')?.args, [
    'scripts/sentry-fixes/check.ts',
    'abc123..HEAD',
  ])
})
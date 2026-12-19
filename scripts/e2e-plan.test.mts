import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guardReplays, workspacePackages } from './check-changed.mts'
import { matrices, planE2e } from './e2e-plan.mts'

// The repo's own replays and packages, so a replay added without what the planner reads fails here
const replays = guardReplays()
const packages = workspacePackages()
const all = replays.filter((replay) => replay.needs.includes('e2e')).map((replay) => replay.id)
const plan = (...changed: string[]) => {
  const { specs, replays: ids } = planE2e({ changed, replays, packages })
  return { specs, replays: ids }
}
const EVERYTHING = { specs: true, replays: all }
const NOTHING = { specs: false, replays: [] }
const PLATES = 'apps/web/src/pages/PlatesPage.tsx'

test('without a pull request to compare, or with an empty diff, everything runs', () => {
  assert.ok(all.length >= 4)
  for (const changed of [undefined, []]) {
    const { specs, replays: ids } = planE2e({ changed, replays, packages })
    assert.deepEqual({ specs, replays: ids }, EVERYTHING)
  }
})

test('the workflow, the harness, build config and files the planner does not know run everything', () => {
  for (const file of [
    '.github/workflows/web.yml',
    'scripts/e2e-plan.mts',
    'scripts/check-changed.mts',
    'scripts/guard-replays/run.ts',
    'apps/web/playwright.config.ts',
    'apps/web/vite.config.ts',
    'apps/web/package.json',
    'packages/maimai-domain/package.json',
    'packages/tsconfig/base.json',
    'apps/web/e2e/hydration.ts',
    'apps/web/e2e/hydration-pages.ts',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    '.node-version',
    'a-new-directory/file.ts',
    'scripts/guard-replays/replays/a-deleted-replay/replay.json',
  ]) {
    assert.deepEqual(plan(file), EVERYTHING, file)
    assert.deepEqual(plan(PLATES, file), EVERYTHING, `${file}, after a file that decides less`)
  }
})

test('app code runs every spec, and only the replays that patch it', () => {
  assert.deepEqual(plan(PLATES), { specs: true, replays: ['e2e-hydration-matrix-plate-records'] })
  assert.deepEqual(plan('apps/web/src/components/layout/TopBar.tsx'), {
    specs: true,
    replays: ['e2e-layout-overflow-topbar'],
  })
  for (const file of [
    'apps/web/src/router.tsx',
    'apps/web/messages/en.json',
    'packages/maimai-domain/src/rating.ts',
    'packages/dxdata/snapshot.json',
  ]) {
    assert.deepEqual(plan(file), { specs: true, replays: [] }, file)
  }
})

test('a spec runs the replays it guards', () => {
  assert.deepEqual(plan('apps/web/e2e/layout-overflow.spec.ts'), {
    specs: true,
    replays: ['e2e-layout-overflow-song-charts', 'e2e-layout-overflow-topbar'],
  })
})

test('a replay runs when its own files change, without the specs; other replays do not', () => {
  assert.deepEqual(plan('scripts/guard-replays/replays/e2e-layout-overflow-topbar/replay.json'), {
    specs: false,
    replays: ['e2e-layout-overflow-topbar'],
  })
  assert.deepEqual(plan('scripts/guard-replays/replays/runner-label-boat/replay.patch'), NOTHING)
})

test('tests, docs, other apps and packages the web app does not use run nothing', () => {
  assert.deepEqual(
    plan(
      'apps/web/src/utils/__tests__/useTime.test.tsx',
      'apps/web/e2e/hydration-pages.test.mts',
      'apps/backend/src/router.ts',
      'packages/oneshot-renderer/src/index.ts',
      'AGENTS.md',
    ),
    NOTHING,
  )
})

test('replays of one batch share a job, and nothing planned gives empty matrices', () => {
  const full = matrices({ specs: true, replays: all, reasons: [] }, replays)
  assert.equal(new Set(full.shards).size, full.shards.length)
  assert.ok(full.shards.every((shard) => shard.endsWith(`/${full.shards.length}`)))
  assert.deepEqual(
    full.replays
      .flatMap(({ args }) => args.split('--only ').filter(Boolean))
      .map((id) => id.trim())
      .sort(),
    [...all].sort(),
  )
  assert.ok(full.replays.length < all.length)
  assert.deepEqual(matrices({ specs: false, replays: [], reasons: [] }, replays), { shards: [], replays: [] })
})
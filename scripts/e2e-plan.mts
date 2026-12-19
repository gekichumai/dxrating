// Decides what the web e2e job runs (.github/workflows/web.yml). On a pull request, the production-build specs run when
// the change can reach the web app, and a guard replay runs when the change touches the code it patches, its spec or its
// own files. Anything this file cannot place runs everything, and so does every event that is not a pull request: main
// and the nightly run are what notice a replay that a far-away change broke.
//
// Usage: node scripts/e2e-plan.mts [--base <ref>]   (no --base: everything). Writes `shards` (a JSON list) and
// `replays` (arguments for scripts/guard-replays/run.ts) to $GITHUB_OUTPUT.
import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { guardReplays, packageOf, type Replay, workspacePackages, type WorkspacePackage } from './check-changed.mts'

const WEB = '@gekichumai/dxrating-web'
// Enough to finish before the unit tests do. The organization runs at most 20 jobs at once, so more shards mostly queue.
const SHARDS = 3

/** Code the web build never reads. Everything else outside apps/web and the packages runs everything. */
const OTHER_CODE = /^(?:apps\/(?:backend|admin|admin-api|shishenmege)|formal|docs|\.agents|\.claude)\//
const TEST_ONLY = /(?:^|\/)__tests__\/|\.test\.m?tsx?$|\.md$/
/** The parts of apps/web that change pages but not how the tests run. Its config files are not here on purpose. */
const WEB_PAGES = /^apps\/web\/(?:src|messages|public)\//
/** The catalog: the specs and the replays' checks pick the songs and charts they load from it. */
const CATALOG = /^packages\/dxdata\//
const REPLAY_FILE = /^scripts\/guard-replays\/replays\/([^/]+)\//
const SPEC = /^apps\/web\/(e2e\/[\w-]+\.spec\.ts)$/

export interface E2ePlan {
  specs: boolean
  /** Ids of the e2e guard replays to run. */
  replays: string[]
  /** Why, one line per deciding file. */
  reasons: string[]
}

/** `changed` is undefined when there is no pull request to compare, or the comparison failed. */
export function planE2e(input: {
  changed: string[] | undefined
  replays: Replay[]
  packages: WorkspacePackage[]
}): E2ePlan {
  const e2eReplays = input.replays.filter((replay) => replay.needs.includes('e2e'))
  const everything = (reason: string): E2ePlan => ({
    specs: true,
    replays: e2eReplays.map((replay) => replay.id),
    reasons: [`everything: ${reason}`],
  })
  if (!input.changed) return everything('not a pull request')
  if (input.changed.length === 0) return everything('no changed file found')
  const unread = e2eReplays.find((replay) => replay.touches.length === 0)
  if (unread) return everything(`cannot tell which files ${unread.id} patches`)

  const webPackages = new Set<string>()
  const queue = [WEB]
  while (queue.length > 0) {
    const name = queue.pop()!
    if (webPackages.has(name)) continue
    webPackages.add(name)
    queue.push(...(input.packages.find((pkg) => pkg.name === name)?.workspaceDeps ?? []))
  }

  let specs = false
  const replays = new Set<string>()
  const reasons: string[] = []
  for (const file of input.changed) {
    const replayId = REPLAY_FILE.exec(file)?.[1]
    if (replayId) {
      const replay = input.replays.find(({ id }) => id === replayId)
      if (!replay) return everything(`${file} is of a replay that is gone`)
      if (replay.needs.includes('e2e')) {
        replays.add(replayId)
        reasons.push(`replay ${replayId}: ${file}`)
      }
      continue
    }
    for (const replay of e2eReplays.filter(({ touches }) => touches.includes(file))) {
      replays.add(replay.id)
      reasons.push(`replay ${replay.id}: it patches ${file}`)
    }
    const spec = SPEC.exec(file)?.[1]
    if (spec) {
      specs = true
      reasons.push(`specs: ${file}`)
      for (const replay of e2eReplays.filter(({ check }) => check.includes(spec))) {
        replays.add(replay.id)
        reasons.push(`replay ${replay.id}: it runs ${file}`)
      }
      continue
    }
    if (TEST_ONLY.test(file) || OTHER_CODE.test(file)) continue
    if (CATALOG.test(file)) return everything(file)
    const pkg = file.startsWith('packages/') ? packageOf(file, input.packages) : undefined
    if (pkg && pkg.name !== 'tsconfig' && !webPackages.has(pkg.name)) continue
    if (WEB_PAGES.test(file) || (pkg && webPackages.has(pkg.name) && file !== `${pkg.dir}/package.json`)) {
      if (!specs) reasons.push(`specs: ${file}`)
      specs = true
      continue
    }
    return everything(file)
  }
  if (reasons.length === 0) reasons.push('nothing: no changed file reaches the web app or an e2e replay')
  return { specs, replays: e2eReplays.map(({ id }) => id).filter((id) => replays.has(id)), reasons }
}

/** What the jobs read: a Playwright --shard each, and the replays as arguments. Empty means the job is skipped. */
export function jobOutputs(plan: E2ePlan) {
  return {
    shards: plan.specs ? Array.from({ length: SHARDS }, (_, index) => `${index + 1}/${SHARDS}`) : [],
    replays: plan.replays.map((id) => `--only ${id}`).join(' '),
  }
}

/** The files a pull request changes, or undefined when git cannot say. Both sides of a rename count. */
function changedSince(base: string): string[] | undefined {
  const root = resolve(import.meta.dirname, '..')
  const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  })
  if (diff.status !== 0) {
    console.warn(diff.stderr)
    return undefined
  }
  return diff.stdout.split('\0').filter(Boolean)
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { base: { type: 'string' } } })
  const replays = guardReplays()
  const plan = planE2e({
    changed: values.base ? changedSince(values.base) : undefined,
    replays,
    packages: workspacePackages(),
  })
  const { shards, replays: replayArgs } = jobOutputs(plan)
  const summary = [
    `Specs: ${plan.specs ? `all, in ${shards.length} shards` : 'none'}`,
    `Guard replays: ${plan.replays.join(', ') || 'none'}`,
    ...plan.reasons,
  ]
  console.log(summary.join('\n'))
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.map((line) => `- ${line}`).join('\n')}\n`)
  }
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `shards=${JSON.stringify(shards)}\nreplays=${replayArgs}\n`)
  }
}
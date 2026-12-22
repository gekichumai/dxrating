// `pnpm check:changed`: the repo checks that cover the files this branch changes, run before a push instead of a CI
// round trip later. It calls the same scripts the CI gate runs (package.json scripts, scripts/guard-replays/run.ts),
// never copies of them. The prek pre-push hook (prek.toml) runs it with --pre-push, which first refuses a push to the
// branch of a merged or closed PR (scripts/check-push-target.mts). Files not yet added to git are not checked.
//
// Usage: pnpm check:changed [--base <ref>] [--pre-push]
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const root = resolve(import.meta.dirname, '..')

export interface WorkspacePackage {
  name: string
  dir: string
  /** Workspace packages it depends on, by name. */
  workspaceDeps: string[]
  /** The package's `test` script runs Vitest (`vp test`). */
  vitest: boolean
  /** The package's `test` script when it is a node:test run. */
  nodeTest: boolean
  /** The package's `build` script typechecks it with `tsc`. */
  typechecked: boolean
}

export interface Replay {
  id: string
  needs: string[]
  /** Repo paths that replay.patch changes. */
  touches: string[]
  /** The command that must fail. */
  check: string
}

export interface Step {
  label: string
  command: string
  args: string[]
}

export interface Plan {
  steps: Step[]
  /** Checks that cover the change but need a service this script does not start. */
  notRun: string[]
}

/** Tests that need Postgres, by package. They are named, not run. */
const POSTGRES_TESTS = new Map([
  ['@gekichumai/backend', /^apps\/backend\/src\/test\//],
  ['@gekichumai/admin-api', /^apps\/admin-api\//],
])
/** Built to `dist`, which the backend's types and tests import. */
const RENDERER = '@gekichumai/oneshot-renderer'
/** What `lint:types` in package.json covers. */
const TYPE_LINTED = /^apps\/(?:web|admin)\/src\/.*\.tsx?$/

const LINTED = /\.(?:[cm]?[jt]sx?)$/
// Each `when` matches the files its script's glob in package.json runs, and the code those files test.
const ROOT_SUITES = [
  { when: /^(?:infra|scripts\/guard-replays)\//, script: 'test:infra' },
  { when: /^scripts\/(?:check|e2e)-[\w.-]+\.mts$/, script: 'test:scripts' },
]

const isUnder = (file: string, dir: string) => file.startsWith(`${dir}/`)

export function packageOf(file: string, packages: WorkspacePackage[]) {
  return packages.find((pkg) => isUnder(file, pkg.dir))
}

/**
 * What to run for the changed files. `existing` are the changed files still in the tree; `changed` also has deleted
 * ones. `relatedTests` names the Postgres package tests that import a changed file.
 */
export function planChecks(input: {
  changed: string[]
  existing: string[]
  packages: WorkspacePackage[]
  replays: Replay[]
  /** Files with uncommitted changes: the replay runner refuses to patch them. */
  uncommitted?: string[]
  relatedTests: (pkg: WorkspacePackage) => string[]
  /** The web's generated route tree matches its route files, so the web can be typechecked. */
  webRoutesGenerated?: boolean
  /** The merge base: the commits after it are checked for stray Sentry Fixes lines. */
  base?: string
}): Plan {
  const { changed, existing, packages, replays, relatedTests } = input
  const uncommitted = new Set(input.uncommitted ?? [])
  const steps: Step[] = []
  const notRun: string[] = []

  // oxfmt picks the files it formats (vite.config.ts ignores some types and paths) and skips the rest.
  if (existing.length > 0) {
    steps.push({
      label: 'Format (oxfmt)',
      command: 'pnpm',
      args: ['exec', 'vp', 'fmt', '--check', '--no-error-on-unmatched-pattern', ...existing],
    })
  }
  const linted = existing.filter((file) => LINTED.test(file))
  if (linted.length > 0) {
    steps.push({ label: 'Lint (oxlint)', command: 'pnpm', args: ['exec', 'vp', 'lint', ...linted] })
  }
  if (existing.some((file) => TYPE_LINTED.test(file))) {
    steps.push({ label: 'Lint (type-aware)', command: 'pnpm', args: ['lint:types'] })
  }
  if (input.base) {
    steps.push({
      label: 'Sentry Fixes lines in the commits',
      command: 'node',
      args: ['scripts/sentry-fixes/check.ts', `${input.base}..HEAD`],
    })
  }
  // Both read the whole repo in about a second, and a rename anywhere can break them.
  steps.push({ label: 'Docs paths', command: 'pnpm', args: ['test:docs'] })
  steps.push({
    label: 'Completeness (migrations, hydration matrix, published tables)',
    command: 'pnpm',
    args: ['test:completeness'],
  })

  for (const suite of ROOT_SUITES) {
    if (changed.some((file) => suite.when.test(file))) {
      steps.push({ label: suite.script, command: 'pnpm', args: [suite.script] })
    }
  }

  for (const pkg of packages) {
    const reach = new Set([
      pkg.dir,
      ...pkg.workspaceDeps.flatMap((dep) => packages.find((p) => p.name === dep)?.dir ?? []),
    ])
    const own = existing.filter((file) => isUnder(file, pkg.dir))
    const reached = existing.filter((file) => [...reach].some((dir) => isUnder(file, dir)))
    if (reached.length === 0) continue
    const code = reached.some((file) => LINTED.test(file) || file.endsWith('.json'))
    if (code && pkg.workspaceDeps.includes(RENDERER)) {
      steps.push({ label: `Build ${RENDERER}`, command: 'pnpm', args: ['--filter', RENDERER, 'build'] })
    }
    const postgres = POSTGRES_TESTS.get(pkg.name)
    if (postgres) {
      const related = relatedTests(pkg)
      const tests = related.filter((test) => postgres.test(test))
      const local = related.filter((test) => !postgres.test(test))
      if (local.length > 0) {
        steps.push({
          label: `${pkg.name}: tests without Postgres`,
          command: 'pnpm',
          args: ['--filter', pkg.name, 'exec', 'vp', 'test', 'run', ...local.map((test) => relative(pkg.dir, test))],
        })
      }
      if (tests.length > 0) {
        notRun.push(
          `${pkg.name} tests need Postgres (pnpm --filter ${pkg.name} db:up if it has one), run them with:\n` +
            `    pnpm --filter ${pkg.name} exec vp test run ${tests.map((test) => relative(pkg.dir, test)).join(' ')}`,
        )
      }
    } else if (pkg.vitest) {
      steps.push({
        label: `${pkg.name}: vitest related`,
        command: 'pnpm',
        args: [
          '--filter',
          pkg.name,
          'exec',
          'vp',
          'test',
          'related',
          '--run',
          '--passWithNoTests',
          ...reached.map((file) => join(root, file)),
        ],
      })
    } else if (pkg.nodeTest && own.length > 0) {
      steps.push({ label: `${pkg.name}: node --test`, command: 'pnpm', args: ['--filter', pkg.name, 'test'] })
    }
    // After the tests: the web's Vitest config writes src/paraglide from the messages
    if (code && pkg.typechecked) {
      if (pkg.dir === 'apps/web' && !input.webRoutesGenerated) {
        notRun.push(
          `${pkg.name} typecheck needs a current route tree, which its build writes: pnpm --filter ${pkg.name} build`,
        )
      } else {
        steps.push({
          label: `${pkg.name}: tsc`,
          command: 'pnpm',
          args: ['--filter', pkg.name, 'exec', 'tsc', '--noEmit'],
        })
      }
    }
  }

  const touched = new Set(changed)
  const affected = replays.filter(
    (replay) =>
      replay.touches.some((file) => touched.has(file)) ||
      changed.some((file) => isUnder(file, `scripts/guard-replays/replays/${replay.id}`)),
  )
  const blocked = (replay: Replay) => replay.touches.filter((file) => uncommitted.has(file))
  const runnable = affected.filter((replay) => replay.needs.length === 0 && blocked(replay).length === 0)
  if (runnable.length > 0) {
    steps.push({
      label: 'Guard replays on the changed files',
      command: 'pnpm',
      args: ['guard:replays', ...runnable.flatMap((replay) => ['--only', replay.id])],
    })
  }
  for (const replay of affected.filter((replay) => replay.needs.length === 0 && blocked(replay).length > 0)) {
    notRun.push(
      `guard replay ${replay.id} patches ${blocked(replay).join(', ')}, which has uncommitted changes; commit, then: pnpm guard:replays --only ${replay.id}`,
    )
  }
  for (const replay of affected.filter((replay) => replay.needs.length > 0)) {
    notRun.push(
      `guard replay ${replay.id} needs ${replay.needs.join(', ')}: pnpm guard:replays --needs ${replay.needs.join(' --needs ')} --only ${replay.id}`,
    )
  }
  return { steps, notRun }
}

const git = (...args: string[]) => {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed:\n${result.stderr}`)
  return result.stdout.trim()
}

const lines = (text: string) => text.split('\n').filter(Boolean)

export function workspacePackages(): WorkspacePackage[] {
  const globs = lines(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'))
    .map((line) => /^\s+-\s+['"]?([\w-]+)\/\*['"]?\s*$/.exec(line)?.[1])
    .filter((dir): dir is string => Boolean(dir))
  return globs.flatMap((parent) =>
    readdirSync(join(root, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(root, parent, entry.name, 'package.json')))
      .map((entry) => {
        const dir = `${parent}/${entry.name}`
        const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'))
        const deps: Record<string, string> = { ...manifest.dependencies, ...manifest.devDependencies }
        return {
          name: manifest.name as string,
          dir,
          workspaceDeps: Object.entries(deps)
            .filter(([, version]) => version.startsWith('workspace:'))
            .map(([name]) => name),
          vitest: /^vp test\b/.test(manifest.scripts?.test ?? ''),
          nodeTest: /^node --test\b/.test(manifest.scripts?.test ?? ''),
          typechecked: /\btsc\b/.test(manifest.scripts?.build ?? ''),
        }
      }),
  )
}

export function guardReplays(): Replay[] {
  const dir = join(root, 'scripts/guard-replays/replays')
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const replay = JSON.parse(readFileSync(join(dir, entry.name, 'replay.json'), 'utf8'))
      const patch = join(dir, entry.name, 'replay.patch')
      const numstat = existsSync(patch)
        ? spawnSync('git', ['apply', '--numstat', patch], { cwd: root, encoding: 'utf8' })
        : undefined
      return {
        id: entry.name,
        needs: replay.needs ?? [],
        touches: numstat?.status === 0 ? lines(numstat.stdout).map((line) => line.split('\t')[2]) : [],
        check: replay.check,
      }
    })
}

/** Whether src/routeTree.gen.ts (not committed, written by the web build) names exactly today's route files. */
function webRoutesGenerated(): boolean {
  const src = join(root, 'apps/web/src')
  const tree = join(src, 'routeTree.gen.ts')
  if (!existsSync(tree)) return false
  const named = [...readFileSync(tree, 'utf8').matchAll(/from '\.\/routes\/(.+)'/g)].map(([, route]) => route)
  const routes = readdirSync(join(src, 'routes'), { recursive: true, encoding: 'utf8' })
    // The router ignores names that start with `-`, as every test there does
    .filter((file) => /\.tsx?$/.test(file) && !/(?:^|\/)-/.test(file))
    .map((file) => file.replace(/\.tsx?$/, ''))
  return named.toSorted().join() === routes.toSorted().join()
}

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm
const SOURCE_EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.js', '/index.ts', '/index.tsx']

const isFile = (file: string) => statSync(join(root, file), { throwIfNoEntry: false })?.isFile() ?? false

/** The file a workspace package specifier points at, from its package.json exports; undefined when unknown. */
function workspaceEntry(pkg: WorkspacePackage, specifier: string): string | undefined {
  const manifest = JSON.parse(readFileSync(join(root, pkg.dir, 'package.json'), 'utf8'))
  const subpath = `.${specifier.slice(pkg.name.length)}`
  let target = typeof manifest.exports === 'string' && subpath === '.' ? manifest.exports : manifest.exports?.[subpath]
  if (target && typeof target === 'object') target = target.import ?? target.default ?? target.types
  if (!manifest.exports && subpath === '.') target = manifest.module ?? manifest.main
  if (typeof target !== 'string') return undefined
  const file = join(pkg.dir, target)
  return isFile(file) ? file : undefined
}

/** Test files of `pkg` whose static imports reach a changed file, followed through workspace packages. */
export function testsImporting(pkg: WorkspacePackage, changed: string[], packages: WorkspacePackage[]): string[] {
  const changedSet = new Set(changed)
  const imports = new Map<string, string[]>()

  // A dependency is a repo file, or `pkg:<dir>` for a workspace import this script cannot resolve to a file.
  const dependencies = (file: string): string[] => {
    const cached = imports.get(file)
    if (cached) return cached
    const source = isFile(file) ? readFileSync(join(root, file), 'utf8') : ''
    const found = [...source.matchAll(IMPORT)].flatMap(([, specifier]) => {
      const workspace = packages.find((p) => specifier === p.name || specifier.startsWith(`${p.name}/`))
      if (workspace) return [workspaceEntry(workspace, specifier) ?? `pkg:${workspace.dir}`]
      if (!specifier.startsWith('.')) return []
      const base = join(dirname(file), specifier)
      const resolved = SOURCE_EXTENSIONS.map((extension) => `${base}${extension}`).find(isFile)
      return resolved ? [resolved] : []
    })
    imports.set(file, found)
    return found
  }

  const reaches = (test: string) => {
    const seen = new Set<string>()
    const queue = [test]
    while (queue.length > 0) {
      const file = queue.pop()!
      if (seen.has(file)) continue
      seen.add(file)
      if (changedSet.has(file)) return true
      if (file.startsWith('pkg:')) {
        if (changed.some((path) => isUnder(path, file.slice(4)))) return true
        continue
      }
      queue.push(...dependencies(file))
    }
    return false
  }

  return lines(git('ls-files', '--', `:(glob)${pkg.dir}/**/*.test.ts`, `:(glob)${pkg.dir}/**/*.test.tsx`)).filter(
    reaches,
  )
}

/** Files that differ from `base`: in the working tree, or with `head` only in the commits up to it. */
function changedFiles(base: string, head?: string) {
  const changed = lines(git('diff', '--name-only', '--no-renames', base, ...(head ? [head] : [])))
  return { changed, existing: changed.filter((file) => existsSync(join(root, file))) }
}

function mergeBase(given: string | undefined) {
  if (given) return git('merge-base', given, 'HEAD')
  for (const ref of ['origin/main', 'main']) {
    const result = spawnSync('git', ['merge-base', ref, 'HEAD'], { cwd: root, encoding: 'utf8' })
    if (result.status === 0) return result.stdout.trim()
  }
  throw new Error('No merge base with origin/main or main; pass --base <ref>.')
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { base: { type: 'string' }, 'pre-push': { type: 'boolean', default: false } },
  })
  if (values['pre-push']) {
    const target = spawnSync(process.execPath, [join(root, 'scripts/check-push-target.mts')], { stdio: 'inherit' })
    if (target.status !== 0) process.exit(target.status ?? 1)
  }
  const base = mergeBase(values.base)
  // A push sends commits, so the hook plans for the files they change. The checks still read the working tree: name
  // what in it is not part of the push, since a failure or a pass there may not be the pushed code's.
  const { changed, existing } = changedFiles(base, values['pre-push'] ? 'HEAD' : undefined)
  if (values['pre-push']) {
    const dirty = [
      ...lines(git('diff', '--name-only', 'HEAD')),
      ...lines(git('ls-files', '--others', '--exclude-standard')),
    ]
    if (dirty.length > 0) {
      console.warn(
        `check:changed: the checks read the working tree, and these files differ from the commits being pushed:\n` +
          `${dirty.map((file) => `- ${file}`).join('\n')}\nA check's result may come from them, not from the pushed code.`,
      )
    }
  }
  if (changed.length === 0) {
    // An empty commit pushed to re-run a check (#730) still reaches Sentry: its message is checked all the same
    console.log(`check:changed: no file differs from ${base.slice(0, 8)}; checking the commits' messages only.`)
    const sentry = spawnSync('node', ['scripts/sentry-fixes/check.ts', `${base}..HEAD`], {
      cwd: root,
      stdio: 'inherit',
    })
    process.exit(sentry.status ?? 1)
  }
  const packages = workspacePackages()
  const plan = planChecks({
    changed,
    existing,
    packages,
    replays: guardReplays(),
    uncommitted: lines(git('diff', '--name-only', 'HEAD')),
    webRoutesGenerated: webRoutesGenerated(),
    base,
    relatedTests: (pkg) => testsImporting(pkg, existing, packages),
  })
  console.log(`check:changed: ${changed.length} file(s) differ from ${base.slice(0, 8)} (merge base with main).`)
  const failed: string[] = []
  // A hook runs with GIT_DIR (and in a worktree GIT_WORK_TREE and the like) set. A test that runs git from its own
  // directory, as request-headers.test.ts does to read the merge base, would then get that directory as the
  // top level: the checks find the repository from their working directory, as CI's do
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX'].includes(key),
    ),
  )
  for (const step of plan.steps) {
    console.log(`\n▶ ${step.label}`)
    const result = spawnSync(step.command, step.args, { cwd: root, stdio: 'inherit', env })
    if (result.status !== 0) failed.push(step.label)
  }
  if (plan.notRun.length > 0) {
    console.log(
      `\nNot run here; run these before you ask for review:\n${plan.notRun.map((item) => `- ${item}`).join('\n')}`,
    )
  }
  if (failed.length > 0) {
    console.error(`\ncheck:changed failed: ${failed.join(', ')}. CI runs the same checks and would fail the same way.`)
    process.exit(1)
  }
  console.log('\ncheck:changed passed.')
}
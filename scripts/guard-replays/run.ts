import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { parseArgs, stripVTControlCharacters } from 'node:util'

interface Replay {
  mistake: string
  history: string[]
  guard: string
  check: string
  expect: string
  needs?: string[]
  /** A command to run once before the check, such as the production build. Required with `batch`. */
  setup?: string
  /** Replays with the same batch are applied together and share one run of their `setup`. */
  batch?: string
}

interface Entry {
  id: string
  replay: Replay
  patchPath: string
}

const root = resolve(import.meta.dirname, '../..')
const replaysDir = join(import.meta.dirname, 'replays')

const { values } = parseArgs({
  options: {
    only: { type: 'string', multiple: true },
    needs: { type: 'string', multiple: true, default: [] },
  },
})
const given = new Set(values.needs ?? [])

// Under GITHUB_ACTIONS, oxlint switches to one-line annotations and drops the
// help text that an `expect` names, so checks run with the local output format.
const { GITHUB_ACTIONS: _annotations, ...env } = process.env

function sh(command: string, args: string[], extraEnv: Record<string, string> = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 600_000,
    shell: false,
    env: { ...env, ...extraEnv },
  })
  return { status: result.status, stdout: result.stdout ?? '', output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

function loadReplay(id: string): Replay {
  const replay = JSON.parse(readFileSync(join(replaysDir, id, 'replay.json'), 'utf8')) as Replay
  for (const key of ['mistake', 'guard', 'check', 'expect'] as const) {
    if (typeof replay[key] !== 'string' || replay[key].length === 0) {
      throw new Error(`${id}/replay.json: "${key}" must be a non-empty string`)
    }
  }
  if (!Array.isArray(replay.history) || replay.history.length === 0) {
    throw new Error(`${id}/replay.json: "history" must name the PR or commit that made this mistake`)
  }
  const line = /[\w.-]*[./][\w./-]*:\d+/.exec(replay.expect)
  if (line) {
    throw new Error(
      `${id}/replay.json: "expect" names a line (${line[0]}), which moves whenever someone edits that file. Match the message after it.`,
    )
  }
  return replay
}

function touchedPaths(patchPath: string): string[] {
  const { status, output } = sh('git', ['apply', '--numstat', '-z', patchPath])
  if (status !== 0) return []
  // -z: "added\tdeleted\tpath\0", or "added\tdeleted\t\0from\0to\0" for a rename
  const fields = output.split('\0')
  const paths: string[] = []
  for (let i = 0; i < fields.length; i++) {
    const path = fields[i].split('\t')[2]
    if (path === undefined) continue
    if (path === '') {
      paths.push(fields[i + 1], fields[i + 2])
      i += 2
    } else paths.push(path)
  }
  return paths
}

/**
 * A patch recorded with --full-index names the exact blobs it was made against, which `git apply --3way` needs to merge
 * it into code that has changed since. An abbreviated id can stop resolving once the repository grows.
 */
function hasAbbreviatedBlobIds(patch: string): boolean {
  return patch
    .split('\n')
    .filter((line) => line.startsWith('index '))
    .some((line) => !/^index [0-9a-f]{40}(?:[0-9a-f]{24})?\.\.[0-9a-f]{40}(?:[0-9a-f]{24})?(?: |$)/.test(line))
}

function scratchIndex<T>(run: (index: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'guard-replay-index-'))
  try {
    return run(join(dir, 'index'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Directories a new file in the patch would create, so they are removed again afterwards */
function missingDirs(paths: string[]): string[] {
  const dirs = new Set<string>()
  for (const path of paths) {
    for (let dir = dirname(path); dir !== '.' && !existsSync(join(root, dir)); dir = dirname(dir)) dirs.add(dir)
  }
  return [...dirs].sort((a, b) => b.length - a.length)
}

/**
 * Puts the patched paths back as HEAD has them. A replay runs only on paths that match HEAD, so this restores the tree
 * as it was found. The checkout goes through a throwaway index, so the real index is never written.
 */
function restore(paths: string[], createdDirs: string[]): string | null {
  const tracked = paths.filter((path) => sh('git', ['cat-file', '-e', `HEAD:${path}`]).status === 0)
  if (tracked.length > 0) {
    const checkout = scratchIndex((index) =>
      sh('git', ['checkout', 'HEAD', '--', ...tracked], { GIT_INDEX_FILE: index }),
    )
    if (checkout.status !== 0) return checkout.output
  }
  for (const path of paths.filter((path) => !tracked.includes(path))) rmSync(join(root, path), { force: true })
  for (const dir of createdDirs) {
    try {
      rmdirSync(join(root, dir))
    } catch {
      // Not empty: something else wrote there
    }
  }
  return null
}

const shallow = () =>
  sh('git', ['rev-parse', '--is-shallow-repository']).output.trim() === 'true'
    ? ' (this clone is shallow: check out with fetch-depth: 0)'
    : ''

type Applied = { ok: true; how: 'exact' | 'merged' | 'loose' } | { ok: false; reason: string }

/**
 * Applies the patch to the working tree. When lines near the mistake changed after the patch was recorded, it merges the
 * patch with a 3-way apply against the recorded blobs, so an unrelated edit next to the hunk does not break the replay.
 * When that conflicts too, because an edit touches the replayed lines' neighbours or git lacks the recorded blobs, it
 * applies the changed lines without their context. That can place an insertion wrongly, which the caller sees: the check
 * must still fail with the expected text. Only an edit to the replayed lines themselves is left to report. The 3-way
 * apply stages its result, so it runs on a copy of the index and the real index stays as found.
 */
function apply(patchPath: string): Applied {
  if (sh('git', ['apply', '--check', patchPath]).status === 0) {
    const plain = sh('git', ['apply', patchPath])
    return plain.status === 0 ? { ok: true, how: 'exact' } : { ok: false, reason: plain.output }
  }
  const threeWay = scratchIndex((index): Applied => {
    const realIndex = resolve(root, sh('git', ['rev-parse', '--git-path', 'index']).output.trim())
    if (existsSync(realIndex)) copyFileSync(realIndex, index)
    // rerere off: it would record the restored file as the resolution of a replay's conflict
    const merged = sh('git', ['-c', 'rerere.enabled=false', 'apply', '--3way', patchPath], { GIT_INDEX_FILE: index })
    if (merged.status === 0) return { ok: true, how: 'merged' }
    const conflicts = sh('git', ['diff', '--name-only', '--diff-filter=U'], { GIT_INDEX_FILE: index })
      .output.split('\n')
      .filter(Boolean)
    return {
      ok: false,
      reason:
        conflicts.length > 0
          ? `The replayed lines themselves were edited after the patch was recorded (conflicts in ${conflicts.join(', ')}).\n${merged.output}`
          : `It cannot be merged either: git does not have the blobs it was recorded against${shallow()}, or the file moved.\n${merged.output}`,
    }
  })
  if (threeWay.ok) return threeWay
  // Takes out the conflict markers first
  const paths = touchedPaths(patchPath)
  const failed = restore(paths, [])
  if (failed !== null) return { ok: false, reason: failed }
  return sh('git', ['apply', '-C0', patchPath]).status === 0 ? { ok: true, how: 'loose' } : threeWay
}

/**
 * Why these replays cannot share a build, or null. With several mistakes in one build, a check must still fail because
 * of its own mistake: two replays that expect the same text could stand in for each other.
 */
function batchProblem(batch: string, members: Entry[]): string | null {
  for (const [index, a] of members.entries()) {
    if (!a.replay.setup) return `${a.id}/replay.json: a replay in a batch ("${batch}") needs a "setup"`
    for (const b of members.slice(index + 1)) {
      const pair = `${a.id} and ${b.id} cannot share batch "${batch}"`
      if (a.replay.setup !== b.replay.setup) return `${pair}: their "setup" differs`
      if ((a.replay.needs ?? []).join() !== (b.replay.needs ?? []).join()) return `${pair}: their "needs" differ`
      if (a.replay.expect.includes(b.replay.expect) || b.replay.expect.includes(a.replay.expect)) {
        return `${pair}: one "expect" contains the other, so one mistake could pass for the other`
      }
      const shared = touchedPaths(a.patchPath).filter((path) => touchedPaths(b.patchPath).includes(path))
      if (shared.length > 0) return `${pair}: both patch ${shared.join(', ')}`
    }
  }
  return null
}

const allIds = readdirSync(replaysDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
const ids = allIds.filter((id) => !values.only || values.only.includes(id))

if (values.only && ids.length !== values.only.length) {
  console.error(`Unknown replay: ${values.only.filter((id) => !ids.includes(id)).join(', ')}`)
  process.exit(1)
}

const failures: string[] = []
let ran = 0

/** The replay if it can run here; otherwise says why not */
function prepare(id: string): Entry | null {
  const replay = loadReplay(id)
  const patchPath = join(replaysDir, id, 'replay.patch')
  if (!existsSync(patchPath)) {
    failures.push(`${id}: replay.patch is missing`)
    return null
  }
  // Checked for every replay, even those that run in another job, so a bad recording fails the PR that adds it
  if (hasAbbreviatedBlobIds(readFileSync(patchPath, 'utf8'))) {
    failures.push(
      `${id}: replay.patch has abbreviated blob ids, so it cannot be merged into code that changes later. Record it with \`${recordCommand(patchPath)}\`.`,
    )
    return null
  }
  const needs = replay.needs ?? []
  if (needs.length > 0 !== given.size > 0 || needs.some((need) => !given.has(need))) {
    console.log(`- ${id}: skipped here, needs ${needs.join(', ') || 'nothing'}`)
    return null
  }
  // stdout only: git warns on stderr about a path in a directory the patch creates
  const dirty = touchedPaths(patchPath).filter((path) => sh('git', ['status', '--porcelain', '--', path]).stdout.trim())
  if (dirty.length > 0) {
    failures.push(`${id}: refusing to patch files with local changes: ${dirty.join(', ')}`)
    return null
  }
  return { id, replay, patchPath }
}

const recordCommand = (patchPath: string) => `git diff --full-index --no-ext-diff > ${relative(root, patchPath)}`

function timed(command: string) {
  const start = performance.now()
  const result = sh('sh', ['-c', command])
  // CI colours test output (vitest puts escape codes around the " > " between a suite and a test name), so an
  // `expect` that spans them never matches there. Match against the plain text.
  return {
    status: result.status,
    output: stripVTControlCharacters(result.output),
    seconds: Math.round((performance.now() - start) / 1000),
  }
}

/** Puts the mistakes of one batch (usually a single replay) back, runs their shared setup once, then each check */
function replayTogether(entries: Entry[]) {
  const names = entries.map((entry) => entry.id).join(', ')
  const paths = entries.flatMap((entry) => touchedPaths(entry.patchPath))
  const createdDirs = missingDirs(paths)
  const restoreOrExit = () => {
    const failed = restore(paths, createdDirs)
    if (failed !== null) {
      console.error(`${names}: could not restore ${paths.join(', ')}; restore them by hand.\n${failed}`)
      process.exit(2)
    }
  }

  const applied: { entry: Entry; how: 'exact' | 'merged' | 'loose' }[] = []
  for (const entry of entries) {
    const result = apply(entry.patchPath)
    if (result.ok) {
      applied.push({ entry, how: result.how })
      continue
    }
    // Takes out this patch's half-merged files; the batch's other patches change other files and stay in
    const failed = restore(touchedPaths(entry.patchPath), [])
    if (failed !== null) restoreOrExit()
    failures.push(
      `${entry.id}: replay.patch no longer applies. Reintroduce the mistake (${entry.replay.history.join(', ')}) in today's code and record the patch again with \`${recordCommand(entry.patchPath)}\` (scripts/guard-replays/README.md, "When a replay fails").\n${result.reason}`,
    )
  }
  try {
    if (applied.length === 0) return
    const setup = applied[0].entry.replay.setup
    if (setup) {
      const result = timed(setup)
      console.log(`  setup for ${applied.map(({ entry }) => entry.id).join(', ')} took ${result.seconds}s`)
      if (result.status !== 0) {
        failures.push(`${names}: the setup failed, so no check ran: \`${setup}\`\n${result.output.slice(-4000)}`)
        return
      }
    }
    for (const { entry, how } of applied) {
      const { id, replay } = entry
      ran++
      const result = timed(replay.check)
      const misplaced =
        how === 'loose'
          ? ` The patch was applied without its context, so the mistake may be in the wrong place: record it again with \`${recordCommand(entry.patchPath)}\` before you suspect the guard.`
          : ''
      if (result.status === 0) {
        failures.push(
          `${id}: the guard let the mistake through. \`${replay.check}\` passed with ${replay.history.join(', ')} reintroduced.${misplaced}`,
        )
      } else if (!result.output.includes(replay.expect)) {
        failures.push(
          `${id}: \`${replay.check}\` failed, but not with "${replay.expect}". It may be failing for an unrelated reason.${misplaced}\n${result.output.slice(-4000)}`,
        )
      } else {
        const note = {
          exact: '',
          merged: ' (merged into code that changed after the patch was recorded)',
          loose: ' (applied without its context, which changed after the patch was recorded)',
        }[how]
        console.log(`✓ ${id}: ${replay.guard} catches ${replay.history.join(', ')}${note} [${result.seconds}s]`)
      }
    }
  } finally {
    restoreOrExit()
  }
}

// Checked over every replay, whatever was asked to run, so the PR that adds a bad batch fails in the CI gate
const batches = new Map<string, Entry[]>()
for (const id of allIds) {
  const replay = loadReplay(id)
  if (!replay.batch) continue
  const entry = { id, replay, patchPath: join(replaysDir, id, 'replay.patch') }
  batches.set(replay.batch, [...(batches.get(replay.batch) ?? []), entry])
}
for (const [batch, members] of batches) {
  const problem = batchProblem(batch, members)
  if (problem) {
    console.error(problem)
    process.exit(1)
  }
}

const started = new Set<string>()
for (const id of ids) {
  if (started.has(id)) continue
  const batch = loadReplay(id).batch
  const unit = batch ? ids.filter((other) => batches.get(batch)?.some((member) => member.id === other)) : [id]
  for (const member of unit) started.add(member)
  const entries = unit.map(prepare).filter((entry) => entry !== null)
  if (entries.length > 0) replayTogether(entries)
}

if (failures.length > 0) {
  console.error(`\n${failures.length} guard replay(s) failed:\n\n${failures.join('\n\n')}`)
  process.exit(1)
}
console.log(`\n${ran} guard replay(s) caught their mistake.`)
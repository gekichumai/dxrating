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

type Applied = { ok: true; merged: boolean } | { ok: false; reason: string }

/**
 * Applies the patch to the working tree. When lines near the mistake changed after the patch was recorded, it merges the
 * patch with a 3-way apply against the recorded blobs, so an unrelated edit next to the hunk does not break the replay.
 * Only an edit to the replayed lines themselves conflicts. The 3-way apply stages its result, so it runs on a copy of
 * the index and the real index stays as found.
 */
function apply(patchPath: string): Applied {
  if (sh('git', ['apply', '--check', patchPath]).status === 0) {
    const plain = sh('git', ['apply', patchPath])
    return plain.status === 0 ? { ok: true, merged: false } : { ok: false, reason: plain.output }
  }
  return scratchIndex((index): Applied => {
    const realIndex = resolve(root, sh('git', ['rev-parse', '--git-path', 'index']).output.trim())
    if (existsSync(realIndex)) copyFileSync(realIndex, index)
    // rerere off: it would record the restored file as the resolution of a replay's conflict
    const merged = sh('git', ['-c', 'rerere.enabled=false', 'apply', '--3way', patchPath], { GIT_INDEX_FILE: index })
    if (merged.status === 0) return { ok: true, merged: true }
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
}

const ids = readdirSync(replaysDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((id) => !values.only || values.only.includes(id))
  .sort()

if (values.only && ids.length !== values.only.length) {
  console.error(`Unknown replay: ${values.only.filter((id) => !ids.includes(id)).join(', ')}`)
  process.exit(1)
}

const failures: string[] = []
let ran = 0
for (const id of ids) {
  const replay = loadReplay(id)
  const patchPath = join(replaysDir, id, 'replay.patch')
  if (!existsSync(patchPath)) {
    failures.push(`${id}: replay.patch is missing`)
    continue
  }
  const record = `git diff --full-index --no-ext-diff > ${relative(root, patchPath)}`
  // Checked for every replay, even those that run in another job, so a bad recording fails the PR that adds it
  if (hasAbbreviatedBlobIds(readFileSync(patchPath, 'utf8'))) {
    failures.push(
      `${id}: replay.patch has abbreviated blob ids, so it cannot be merged into code that changes later. Record it with \`${record}\`.`,
    )
    continue
  }
  const needs = replay.needs ?? []
  if (needs.length > 0 !== given.size > 0 || needs.some((need) => !given.has(need))) {
    console.log(`- ${id}: skipped here, needs ${needs.join(', ') || 'nothing'}`)
    continue
  }
  const paths = touchedPaths(patchPath)
  // stdout only: git warns on stderr about a path in a directory the patch creates
  const dirty = paths.filter((path) => sh('git', ['status', '--porcelain', '--', path]).stdout.trim())
  if (dirty.length > 0) {
    failures.push(`${id}: refusing to patch files with local changes: ${dirty.join(', ')}`)
    continue
  }
  const createdDirs = missingDirs(paths)
  const restoreOrExit = () => {
    const failed = restore(paths, createdDirs)
    if (failed !== null) {
      console.error(`${id}: could not restore ${paths.join(', ')}; restore them by hand.\n${failed}`)
      process.exit(2)
    }
  }

  const applied = apply(patchPath)
  if (!applied.ok) {
    restoreOrExit()
    failures.push(
      `${id}: replay.patch no longer applies. Reintroduce the mistake (${replay.history.join(', ')}) in today's code and record the patch again with \`${record}\` (scripts/guard-replays/README.md, "When a replay fails").\n${applied.reason}`,
    )
    continue
  }
  ran++
  let result: { status: number | null; output: string }
  try {
    result = sh('sh', ['-c', replay.check])
  } finally {
    restoreOrExit()
  }
  // CI colours test output (vitest puts escape codes around the " > " between a suite and a test name), so an
  // `expect` that spans them never matches there. Match against the plain text.
  result.output = stripVTControlCharacters(result.output)
  if (result.status === 0) {
    failures.push(
      `${id}: the guard let the mistake through. \`${replay.check}\` passed with ${replay.history.join(', ')} reintroduced.`,
    )
  } else if (!result.output.includes(replay.expect)) {
    failures.push(
      `${id}: \`${replay.check}\` failed, but not with "${replay.expect}". It may be failing for an unrelated reason.\n${result.output.slice(-4000)}`,
    )
  } else {
    const merged = applied.merged ? ' (merged into code that changed after the patch was recorded)' : ''
    console.log(`✓ ${id}: ${replay.guard} catches ${replay.history.join(', ')}${merged}`)
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} guard replay(s) failed:\n\n${failures.join('\n\n')}`)
  process.exit(1)
}
console.log(`\n${ran} guard replay(s) caught their mistake.`)
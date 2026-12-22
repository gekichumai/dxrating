import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'

// A real replay whose patch edits maintained code: it drops `!packages/maimai-domain/` from .dockerignore (#239).
const ID = 'build-manifests-dockerignore'
const FILE = '.dockerignore'
const REPLAYED = '!packages/maimai-domain/\n'
// Three lines below the replayed line: inside the patch's context, but not next to the line it removes. #718 and #742
// broke their replays with edits of this shape.
const NEARBY = '# apps/admin-api/Dockerfile (gekichumai/meta#50)\n'

const source = resolve(import.meta.dirname, '../..')
const harness = 'scripts/guard-replays'
const patch = join(harness, 'replays', ID, 'replay.patch')
let scratch: string
let tree: string
let original: string

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=guard-replays', '-c', 'user.email=guard-replays@localhost', ...args], {
    cwd: tree,
    encoding: 'utf8',
  })

/** Commits a version of FILE in the scratch tree, as a PR would, so the replay finds it clean */
function commitFile(content: string) {
  writeFileSync(join(tree, FILE), content)
  git('-c', 'commit.gpgsign=false', 'commit', '--quiet', '--no-verify', '--allow-empty', '-m', 'edit', '--', FILE)
}

// Every index entry (mode, blob, stage, path); `git status` itself rewrites the cached file stats, so not the raw file
const treeState = () => ({
  status: git('status', '--porcelain', '--untracked-files=all'),
  index: createHash('sha256').update(git('ls-files', '--stage')).digest('hex'),
})

function replay(...only: string[]) {
  const before = treeState()
  // Without NODE_TEST_CONTEXT, so a check that runs `node --test` reports its own result instead of this runner's
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env
  const ids = (only.length > 0 ? only : [ID]).flatMap((id) => ['--only', id])
  const run = spawnSync(process.execPath, [join(harness, 'run.ts'), ...ids], { cwd: tree, encoding: 'utf8', env })
  // Whatever happened, the harness leaves the working tree and the index exactly as it found them
  assert.deepEqual(treeState(), before)
  return { status: run.status, output: `${run.stdout}${run.stderr}` }
}

before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'guard-replays-'))
  tree = join(scratch, 'tree')
  execFileSync('git', ['worktree', 'add', '--detach', '--quiet', tree, 'HEAD'], { cwd: source })
  // The harness and the replay as this checkout has them, which may be ahead of HEAD
  cpSync(join(source, harness, 'run.ts'), join(tree, harness, 'run.ts'))
  cpSync(join(source, harness, 'replays', ID), join(tree, harness, 'replays', ID), { recursive: true })
  original = readFileSync(join(tree, FILE), 'utf8')
  assert.ok(original.includes(REPLAYED) && original.includes(NEARBY), `${FILE} changed: update this test's lines`)
})

after(() => {
  if (tree) execFileSync('git', ['worktree', 'remove', '--force', tree], { cwd: source })
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

test('a replay still applies after an unrelated edit next to its hunk, and the guard still fires', () => {
  commitFile(original.replace(NEARBY, '# apps/admin-api/Dockerfile (gekichumai/meta#50, the admin API image)\n'))
  // A plain apply fails here, which is how the edit broke replays before
  assert.notEqual(spawnSync('git', ['apply', '--check', patch], { cwd: tree }).status, 0)

  const { status, output } = replay()
  assert.equal(status, 0, output)
  assert.match(output, new RegExp(`✓ ${ID}: .* \\(merged into code that changed after the patch was recorded\\)`))
})

// #806 added a route directly beside the replayed one: the 3-way merge conflicts there
test('a replay still applies after a line is inserted right beside the replayed one', () => {
  commitFile(original.replace(REPLAYED, `${REPLAYED}!packages/another/\n`))

  const { status, output } = replay()
  assert.equal(status, 0, output)
  assert.match(output, new RegExp(`✓ ${ID}: .* \\(applied without its context`))
})

test('an edit to the replayed lines themselves is reported, with what to do', () => {
  commitFile(original.replace(REPLAYED, '!packages/maimai-domain/**\n'))

  const { status, output } = replay()
  assert.equal(status, 1, output)
  assert.match(
    output,
    /The replayed lines themselves were edited after the patch was recorded \(conflicts in \.dockerignore\)/,
  )
  assert.match(
    output,
    /Reintroduce the mistake \(.*\) in today's code and record the patch again with `git diff --full-index/,
  )
})

test('a patch recorded without --full-index is refused', () => {
  commitFile(original)
  const full = readFileSync(join(tree, patch), 'utf8')
  writeFileSync(
    join(tree, patch),
    full.replace(/^index ([0-9a-f]{8})[0-9a-f]+\.\.([0-9a-f]{8})[0-9a-f]+/m, 'index $1..$2'),
  )
  try {
    const { status, output } = replay()
    assert.equal(status, 1, output)
    assert.match(output, /replay\.patch has abbreviated blob ids/)
  } finally {
    writeFileSync(join(tree, patch), full)
  }
})

// #758 moved apps/backend/CLAUDE.md:321 to :328, and a replay that expected the old line failed for no reason of its own
test('an expect that names a file line is refused', () => {
  commitFile(original)
  const path = join(tree, harness, 'replays', ID, 'replay.json')
  const recorded = readFileSync(path, 'utf8')
  const json = JSON.parse(recorded) as { expect: string }
  writeFileSync(path, JSON.stringify({ ...json, expect: `apps/backend/Dockerfile:12 ${json.expect}` }))
  try {
    const { status, output } = replay()
    assert.equal(status, 1, output)
    assert.match(output, /"expect" names a line \(apps\/backend\/Dockerfile:12\)/)
  } finally {
    writeFileSync(path, recorded)
  }
})
/** Adds replays in one batch to the scratch tree. Each turns a maintained file into text that only its check rejects. */
function addBatch(members: { id: string; file: string; expect: string }[], setup: string) {
  for (const { id, file, expect } of members) {
    const path = join(tree, file)
    const content = readFileSync(path, 'utf8')
    writeFileSync(path, `${content}mistake of ${id}\n`)
    const recorded = git('diff', '--full-index', '--no-ext-diff', '--', file)
    writeFileSync(path, content)
    const dir = join(tree, harness, 'replays', id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'replay.patch'), recorded)
    writeFileSync(
      join(dir, 'replay.json'),
      JSON.stringify({
        mistake: 'A line too many',
        history: ['a test'],
        guard: 'grep',
        setup,
        check: `if grep -q 'mistake of ${id}' ${file}; then echo '${expect}'; exit 1; fi`,
        expect,
        batch: 'test-batch',
      }),
    )
  }
  return () => members.forEach(({ id }) => rmSync(join(tree, harness, 'replays', id), { recursive: true }))
}

test('the replays of a batch run their setup once, with every mistake in place, and each reports its own', () => {
  commitFile(original)
  const log = join(scratch, 'setup.log')
  const remove = addBatch(
    [
      { id: 'batch-a', file: 'AGENTS.md', expect: 'caught a' },
      { id: 'batch-b', file: FILE, expect: 'caught b' },
    ],
    `cat AGENTS.md ${FILE} | grep -o 'mistake of batch-.' >> '${log}'`,
  )
  try {
    const { status, output } = replay('batch-a', 'batch-b')
    assert.equal(status, 0, output)
    assert.match(output, /✓ batch-a: [\s\S]*✓ batch-b: /)
    assert.equal(readFileSync(log, 'utf8'), 'mistake of batch-a\nmistake of batch-b\n')
  } finally {
    remove()
  }
})

test('a setup that fails is reported, not taken for a caught mistake', () => {
  commitFile(original)
  const remove = addBatch([{ id: 'batch-a', file: FILE, expect: 'caught a' }], 'echo caught a; exit 1')
  try {
    const { status, output } = replay('batch-a')
    assert.equal(status, 1, output)
    assert.match(output, /batch-a: the setup failed, so no check ran/)
  } finally {
    remove()
  }
})

test('a batch whose mistakes could pass for each other is refused', () => {
  commitFile(original)
  const remove = addBatch(
    [
      { id: 'batch-a', file: 'AGENTS.md', expect: 'React error #418' },
      { id: 'batch-b', file: FILE, expect: 'error #418' },
    ],
    'true',
  )
  try {
    // Refused even when another replay is asked for, so the CI gate reports it whatever the batch needs
    const { status, output } = replay()
    assert.equal(status, 1, output)
    assert.match(output, /batch-a and batch-b cannot share batch "test-batch": one "expect" contains the other/)
  } finally {
    remove()
  }
})
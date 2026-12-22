import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { test } from 'node:test'

const root = resolve(import.meta.dirname, '..')

// Every file an agent reads as instructions: the repo and package guides, pstack's project playbooks, and the project
// skills with their feature maps.
const AGENT_DOCS = [
  ':(glob)**/AGENTS.md',
  ':(glob)**/CLAUDE.md',
  ':(glob).agents/playbooks/*.md',
  ':(glob).claude/skills/**/*.md',
]

const PATH_SHAPE = /^[\w.-]+(?:\/[\w.-]+)*\/?$/
const FILE_EXTENSION = /\.[a-z]{1,5}$/i
// A camelCase or multi-hump PascalCase name, optionally called: `failureTags`, `RenderEnvironmentProvider`, `useLocale()`.
const IDENTIFIER = /^((?:[a-z][a-z0-9]*|[A-Z][a-z0-9]+)[A-Z][A-Za-z0-9]*)(?:\(\))?$/
// pnpm's own commands. Any other first word must be a script of the package or a binary it can run.
const PNPM_BUILTINS = new Set(
  'add audit bin config create deploy dlx env exec fetch i import init install licenses link list ls outdated pack patch patch-commit prune publish rebuild remove rm root run setup store t test unlink up update why'.split(
    ' ',
  ),
)

// The check must answer here as it does in CI's clean checkout. A file that exists only on this machine does not count,
// and neither does an ignore rule from the developer's global excludes or .git/info/exclude: only the repo's own
// .gitignore files decide, read through an empty git directory.
const tracked = new Set(
  execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .flatMap((file) => file.split('/').map((_, index, parts) => parts.slice(0, index + 1).join('/'))),
)
const ignoreRulesOnly = mkdtempSync(join(tmpdir(), 'agent-docs-git-'))
execFileSync('git', ['init', '-q', '--bare', ignoreRulesOnly])
process.on('exit', () => rmSync(ignoreRulesOnly, { recursive: true, force: true }))
const isIgnored = (path: string) =>
  spawnSync(
    'git',
    [
      '--git-dir',
      ignoreRulesOnly,
      '--work-tree',
      root,
      '-c',
      'core.excludesFile=/dev/null',
      'check-ignore',
      '-q',
      '--no-index',
      '--',
      path,
    ],
    { cwd: root },
  ).status === 0

const gitFiles = (pathspecs: string[]) =>
  execFileSync('git', ['ls-files', '-z', '--', ...pathspecs], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)

interface Span {
  line: number
  span: string
}

/** Backticked spans outside code blocks, and the lines inside code blocks. */
function codeSpans(markdown: string): { inline: Span[]; fenced: Span[] } {
  const inline: Span[] = []
  const fenced: Span[] = []
  let inFence = false
  for (const [index, text] of markdown.split('\n').entries()) {
    if (/^\s*(```|~~~)/.test(text)) {
      inFence = !inFence
      continue
    }
    if (inFence) fenced.push({ line: index + 1, span: text })
    else for (const [, span] of text.matchAll(/`([^`]+)`/g)) inline.push({ line: index + 1, span })
  }
  return { inline, fenced }
}

function missingPaths(markdown: string, docDir: string): { line: number; path: string }[] {
  const bases = [docDir, root]
  const inRepo = (base: string, span: string) => relative(root, join(base, span)).replace(/\/$/, '')
  const missing: { line: number; path: string }[] = []
  for (const { line, span } of codeSpans(markdown).inline) {
    if (!span.includes('/') || !PATH_SHAPE.test(span)) continue
    const named =
      bases.some((base) => tracked.has(inRepo(base, span.split('/')[0]))) ||
      span.endsWith('/') ||
      FILE_EXTENSION.test(span)
    if (!named) continue
    const found = bases.some((base) => tracked.has(inRepo(base, span)) || isIgnored(inRepo(base, span)))
    if (!found) missing.push({ line, path: span })
  }
  return missing
}

function namedIdentifiers(markdown: string): { line: number; name: string }[] {
  return codeSpans(markdown).inline.flatMap(({ line, span }) => {
    const match = IDENTIFIER.exec(span)
    return match ? [{ line, name: match[1] }] : []
  })
}

/** The names among `names` that a tracked source file (not a doc, a replay or this test) spells as a whole word. */
function definedInSource(names: Iterable<string>): Set<string> {
  const grep = (wanted: string[], pathspecs: string[]) => {
    if (wanted.length === 0) return []
    const patterns = wanted.flatMap((name) => ['-e', name])
    const excluded = [':!*.md', ':!scripts/guard-replays/replays/**', ':!scripts/agent-docs.test.mts']
    const args = ['grep', '-I', '-h', '-o', '-w', '-F', ...patterns, '--', ...pathspecs, ...excluded]
    const { stdout } = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 << 20 })
    return stdout.split('\n').filter(Boolean)
  }
  // Code first; the large JSON data files (dxdata, eval sets) only for the few names code does not spell.
  const wanted = [...new Set(names)]
  const found = new Set(grep(wanted, ['.', ':!*.json']))
  for (const name of grep(
    wanted.filter((name) => !found.has(name)),
    ['*.json'],
  ))
    found.add(name)
  return found
}

interface Workspace {
  /** Directory of each package by name, relative to the repo root ('' is the root). */
  dirs: Map<string, string>
  /** Whether `pnpm <name>` in a package directory runs one of its scripts or a binary it can reach. */
  runs: (dir: string, name: string) => boolean
}

function workspace(): Workspace {
  const dirs = new Map<string, string>()
  const scripts = new Map<string, Set<string>>()
  for (const manifest of gitFiles(['package.json', ':(glob)**/package.json'])) {
    const pkg = JSON.parse(readFileSync(join(root, manifest), 'utf8')) as {
      name?: string
      scripts?: Record<string, string>
    }
    const dir = dirname(manifest) === '.' ? '' : dirname(manifest)
    if (pkg.name) dirs.set(pkg.name, dir)
    scripts.set(dir, new Set(Object.keys(pkg.scripts ?? {})))
  }
  const binaries = (dir: string) => {
    const bin = join(root, dir, 'node_modules/.bin')
    return existsSync(bin) ? readdirSync(bin) : []
  }
  return {
    dirs,
    runs: (dir, name) =>
      Boolean(scripts.get(dir)?.has(name)) || binaries(dir).includes(name) || binaries('').includes(name),
  }
}

/** The nearest package directory at or above `dir` (both relative to the repo root). */
function packageDirOf(dir: string, ws: Workspace): string {
  const known = new Set(ws.dirs.values())
  for (let current = dir; ; current = dirname(current)) {
    const normal = current === '.' ? '' : current
    if (known.has(normal) || normal === '') return normal
  }
}

/**
 * `pnpm <name>` commands, inline or in a code block, whose name is no script or binary of the package they run in.
 * `--filter <package>` or a preceding `cd <dir> &&` picks the package; otherwise it is the doc's own.
 */
function unknownPnpmCommands(markdown: string, docDir: string, ws: Workspace): { line: number; command: string }[] {
  const { inline, fenced } = codeSpans(markdown)
  const unknown: { line: number; command: string }[] = []
  for (const { line, span } of [...inline, ...fenced]) {
    let cwd = relative(root, docDir)
    for (const segment of span.replace(/\s#.*$/, '').split(/&&|;|\|/)) {
      const words = segment.trim().split(/\s+/)
      if (words[0] === 'cd' && words[1]) {
        const target = [join(docDir, words[1]), join(root, words[1])].find((path) => existsSync(path))
        if (target) cwd = relative(root, target)
        continue
      }
      while (words.length > 0 && /^\w+=/.test(words[0])) words.shift()
      if (words[0] !== 'pnpm') continue
      let dir = packageDirOf(cwd, ws)
      let name: string | undefined
      for (let i = 1; i < words.length && name === undefined; i++) {
        const word = words[i]
        const filter = word === '--filter' || word === '-F' ? words[++i] : word.match(/^--filter=(.+)$/)?.[1]
        if (filter !== undefined) dir = ws.dirs.get(filter) ?? filter.replace(/^\.\//, '')
        else if (word === '-C' || word === '--dir') dir = packageDirOf(words[++i] ?? '', ws)
        else if (word === 'run') name = words[i + 1]
        else if (!word.startsWith('-')) name = word
      }
      if (name === undefined || !/^[\w:.-]+$/.test(name) || PNPM_BUILTINS.has(name)) continue
      if (!ws.runs(dir, name)) unknown.push({ line, command: `pnpm ${name}` })
    }
  }
  return unknown
}

function agentDocs(): string[] {
  return [...new Set(gitFiles(AGENT_DOCS).map((doc) => realpathSync(join(root, doc))))]
}

/** AGENTS.md's headings, each also without a trailing parenthetical: "Collaboration Rules (owner-set)" and "Collaboration Rules". */
function agentsHeadings(agentsMd: string): string[] {
  const headings = [...agentsMd.matchAll(/^#{2,6}\s+(.+?)\s*$/gm)].map(([, heading]) => heading)
  return [...new Set([...headings, ...headings.map((heading) => heading.replace(/\s*\([^)]*\)$/, ''))])].sort(
    (a, b) => b.length - a.length,
  )
}

/** "AGENTS.md › A › B" references whose sections are no AGENTS.md heading. */
function deadSectionReferences(markdown: string, headings: string[]): { line: number; reference: string }[] {
  const dead: { line: number; reference: string }[] = []
  for (const [index, text] of markdown.split('\n').entries()) {
    for (const match of text.matchAll(/AGENTS\.md(?=\s*›)/g)) {
      let rest = text.slice(match.index + match[0].length)
      while (/^\s*›/.test(rest)) {
        rest = rest.replace(/^\s*›\s*/, '')
        const heading = headings.find(
          (candidate) => rest.startsWith(candidate) && !/^\w/.test(rest.slice(candidate.length)),
        )
        if (!heading) {
          dead.push({ line: index + 1, reference: `AGENTS.md › ${rest.split(/[.,;:()`]/)[0].trim()}` })
          break
        }
        rest = rest.slice(heading.length)
      }
    }
  }
  return dead
}

// Words that only an owner rule gives meaning to in a playbook or skill, and the AGENTS.md section holding that rule.
const OWNER_RULE_TERMS: { term: RegExp; label: string; section: string }[] = [
  { term: /(?<![\w.-])dxrating\.net\b/, label: 'dxrating.net', section: 'Production' },
  { term: /\bgh stack\b/, label: '`gh stack`', section: 'Merging' },
  { term: /\bTestFlight\b/, label: 'TestFlight', section: 'Merging' },
]

/** Lines of a playbook or skill that name an owner-rule term without citing the AGENTS.md section that holds the rule. */
function uncitedOwnerRules(markdown: string): { line: number; label: string; section: string }[] {
  const uncited: { line: number; label: string; section: string }[] = []
  let inFence = false
  for (const [index, text] of markdown.split('\n').entries()) {
    if (/^\s*(```|~~~)/.test(text)) inFence = !inFence
    if (inFence) continue
    for (const { term, label, section } of OWNER_RULE_TERMS) {
      if (term.test(text) && !text.includes(`AGENTS.md › ${section}`)) uncited.push({ line: index + 1, label, section })
    }
  }
  return uncited
}

test('a missing path is reported, while package specifiers, URL paths and code blocks are not', () => {
  const doc = [
    'See `apps/backend/src/app.ts`, `apps/functions/` and `src/gone.ts`.',
    'Import `hono/cors`, `@orpc/server` and `effect/unstable/sql/SqlError`; call `/api/v1/tags`.',
    'Local settings go in `apps/backend/.env.local`.',
    '```bash',
    'cd apps/backend && pnpm exec vp test run src/test/missing.test.ts `apps/also-missing/`',
    '```',
  ].join('\n')
  assert.deepEqual(missingPaths(doc, root), [
    { line: 1, path: 'apps/functions/' },
    { line: 1, path: 'src/gone.ts' },
  ])
})

test('code names are camelCase or PascalCase spans outside code blocks, checked against tracked source', () => {
  const doc = [
    'Tags come from `failureTags`, rendered by `RenderEnvironmentProvider`; call `useLocale()`.',
    'Not names: `CLOUD_SAVE_MODE`, `verify.sh`, `X-DXRating-Cache`, `m.key(inputs, { locale })`, `Fixes <SHORT-ID>`.',
    '```ts',
    'const unchecked = `insideCodeBlock`',
    '```',
  ].join('\n')
  assert.deepEqual(namedIdentifiers(doc), [
    { line: 1, name: 'failureTags' },
    { line: 1, name: 'RenderEnvironmentProvider' },
    { line: 1, name: 'useLocale' },
  ])
  assert.deepEqual([...definedInSource(['failureTags', 'databaseErrorTags'])], ['failureTags'])
})

test('a pnpm command is checked against the scripts and binaries of the package it runs in', () => {
  const doc = [
    'Run `pnpm guard:replays --only <id>` and `pnpm --filter @gekichumai/dxrating-web search:eval`.',
    'Not `pnpm verify:perf`, nor `pnpm --filter @gekichumai/backend search:eval`.',
    '`cd apps/backend && pnpm exec vp test run src/test/auth.test.ts` and `pnpm exec playwright test` are fine.',
    '```bash',
    'pnpm install              # Install dependencies',
    'pnpm --filter @gekichumai/backend db:up',
    'pnpm --filter @gekichumai/backend db:reset',
    '```',
  ].join('\n')
  assert.deepEqual(unknownPnpmCommands(doc, root, workspace()), [
    { line: 2, command: 'pnpm verify:perf' },
    { line: 2, command: 'pnpm search:eval' },
    { line: 7, command: 'pnpm db:reset' },
  ])
})

test('every repo path, code name and pnpm command in an agent doc exists', () => {
  const ws = workspace()
  const docs = agentDocs().map((file) => {
    const markdown = readFileSync(file, 'utf8')
    return { file, doc: relative(root, file), markdown, names: namedIdentifiers(markdown) }
  })
  assert.ok(docs.length > 0, 'no agent docs found')
  const defined = definedInSource(docs.flatMap(({ names }) => names.map(({ name }) => name)))
  const problems = docs.flatMap(({ file, doc, markdown, names }) => [
    ...missingPaths(markdown, dirname(file)).map(
      ({ line, path }) =>
        `${doc}:${line} names \`${path}\`, which is not in the repo. Fix the path (from the doc's directory or the repo root), or delete the sentence if what it describes is gone.`,
    ),
    ...names
      .filter(({ name }) => !defined.has(name))
      .map(
        ({ line, name }) =>
          `${doc}:${line} names \`${name}\`, which no tracked source defines. Use the current name (git grep it), or drop the sentence.`,
      ),
    ...unknownPnpmCommands(markdown, dirname(file), ws).map(
      ({ line, command }) =>
        `${doc}:${line} runs \`${command}\`, which is no script or binary of the package it runs in. Use the current script from that package.json, or drop the sentence.`,
    ),
  ])
  assert.equal(problems.length, 0, problems.join('\n'))
})

test('verify.sh gives two worktrees with the same directory name different run ids', () => {
  // The verify skill and the worktree-cleanup playbook rely on this: a shared id would share state, and `down` in one
  // worktree would stop the other's servers.
  const scratch = mkdtempSync(join(tmpdir(), 'verify-run-id-'))
  const { VERIFY_RUN_ID: _unset, ...env } = process.env
  try {
    const runIds = ['a', 'b'].map((parent) => {
      const scripts = join(scratch, parent, 'dxrating', '.claude/skills/verify/scripts')
      mkdirSync(scripts, { recursive: true })
      copyFileSync(join(root, '.claude/skills/verify/scripts/verify.sh'), join(scripts, 'verify.sh'))
      const { stdout } = spawnSync('bash', [join(scripts, 'verify.sh'), 'doctor'], {
        encoding: 'utf8',
        env: { ...env, VERIFY_ROOT: join(scratch, 'runs') },
      })
      return /^run: (\S+)/m.exec(stdout)?.[1]
    })
    assert.ok(runIds[0] && runIds[1], `verify.sh doctor printed no run id: ${runIds.join(', ')}`)
    assert.notEqual(
      runIds[0],
      runIds[1],
      `verify.sh gives a/dxrating and b/dxrating the same run id (${runIds[0]}), so they share one stack's state. Derive the default VERIFY_RUN_ID from the checkout's full path.`,
    )
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})
test('an AGENTS.md section reference must name a heading, and an owner-rule term must cite its section', () => {
  const headings = agentsHeadings(
    ['## Deployment', '## Collaboration Rules (owner-set)', '### Merging', '### Production'].join('\n'),
  )
  const doc = [
    'Follow AGENTS.md › Collaboration Rules › Merging, and AGENTS.md › Deployment.',
    'Watch the deploy (AGENTS.md › Deploy) and AGENTS.md › Collaboration Rules › Releases.',
    'Check the release on dxrating.net with the verify skill (AGENTS.md › Deployment).',
    'Run `verify.sh cache-check <path>` on dxrating.net (AGENTS.md › Production); assets on shama.dxrating.net are fine.',
    'Use `gh stack` where it makes sense.',
    '```bash',
    'curl -s https://dxrating.net/',
    '```',
  ].join('\n')
  assert.deepEqual(deadSectionReferences(doc, headings), [
    { line: 2, reference: 'AGENTS.md › Deploy' },
    { line: 2, reference: 'AGENTS.md › Releases' },
  ])
  assert.deepEqual(uncitedOwnerRules(doc), [
    { line: 3, label: 'dxrating.net', section: 'Production' },
    { line: 5, label: '`gh stack`', section: 'Merging' },
  ])
})

test('playbooks and skills cite the AGENTS.md section that holds each owner rule instead of restating it', () => {
  const headings = agentsHeadings(readFileSync(join(root, 'AGENTS.md'), 'utf8'))
  const problems = agentDocs().flatMap((file) => {
    const doc = relative(root, file)
    const markdown = readFileSync(file, 'utf8')
    const isPlaybookOrSkill = doc.startsWith('.agents/playbooks/') || doc.startsWith('.claude/skills/')
    return [
      ...deadSectionReferences(markdown, headings).map(
        ({ line, reference }) =>
          `${doc}:${line} cites ${reference}, which is no AGENTS.md heading. Cite the heading as AGENTS.md spells it.`,
      ),
      ...(isPlaybookOrSkill ? uncitedOwnerRules(markdown) : []).map(
        ({ line, label, section }) =>
          `${doc}:${line} mentions ${label}, which the owner rule in AGENTS.md › ${section} governs. Cite "AGENTS.md › ${section}" on that line and keep only commands and paths here; to change the rule, edit AGENTS.md so the copies cannot drift.`,
      ),
    ]
  })
  assert.equal(problems.length, 0, problems.join('\n'))
})
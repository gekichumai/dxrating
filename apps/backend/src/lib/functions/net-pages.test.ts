import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { DOMParser } from 'xmldom-qsa'
import { describe, expect, it } from 'vite-plus/test'
import { NET_PAGES, readNetPage, type NetPage, type NetPageKind, type NetRegion } from './net-pages'

// gekichumai/meta#79: every maimai NET parser is held to recorded real pages. Parsers written against invented markup
// failed on real pages (#704's nameplate page, #705's playlog detail page, fixed in #707).

const PAGES = join(__dirname, '__fixtures__', 'pages')
const SRC = resolve(__dirname, '../..')
const OWNER = 'src/lib/functions/net-pages.ts'

const pages = Object.entries(NET_PAGES) as [NetPageKind, NetPage<string, unknown>][]
const recordingsOf = (page: NetPage<string, unknown>) => [...page.recordings, ...(page.alsoIn ?? [])]
const regionOf = (name: string): NetRegion => (/-intl[-.]/.test(name) ? 'intl' : 'jp')
const parse = (html: string) => new DOMParser({ errorHandler: () => {} }).parseFromString(html, 'text/html')

/** Not null, not an empty list, not an empty object: the parser found what it reads */
const readSomething = (value: unknown) =>
  value !== null &&
  value !== undefined &&
  !(Array.isArray(value) && value.length === 0) &&
  !(typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)

describe('recorded maimai NET pages', () => {
  it.each(pages.flatMap(([kind, page]) => recordingsOf(page).map((name) => [kind, name] as const)))(
    '%s reads the recorded %s',
    (kind, name) => {
      const file = join(PAGES, name)
      expect(existsSync(file), `${name} is not in src/lib/functions/__fixtures__/pages/`).toBe(true)
      const html = readFileSync(file, 'utf8')
      expect(
        /^<!doctype html>\s*<!--[^]*?(github\.com\/|account:)[^]*?-->/i.test(html),
        `${name} must open with a comment that names where it was recorded (a public repository on github.com/, or ` +
          '"account: <region> <date>") and what was changed',
      ).toBe(true)
      expect(
        readSomething((NET_PAGES[kind] as NetPage<string, unknown>).read(parse(html), regionOf(name))),
        `the ${kind} parser read nothing on the recorded ${name}. A NET parser must read the real pages of its kind ` +
          `(${OWNER}): fix the parser, never the recording`,
      ).toBe(true)
    },
  )

  it('reads the one played song of the recorded music page, and skips the songs never played', () => {
    const page = parse(readFileSync(join(PAGES, 'record-music-intl.html'), 'utf8'))
    expect(readNetPage('record-music', page)).toEqual([
      {
        sheet: { songId: 'アイドル', type: 'dx', difficulty: 'master' },
        achievement: { rate: 959842, dxScore: { achieved: 1545, total: 1887 }, flags: ['syncPlay'] },
      },
    ])
  })

  it('names every recording under a kind of NET_PAGES', () => {
    const named = new Set<string>(pages.flatMap(([, page]) => recordingsOf(page)))
    const unnamed = readdirSync(PAGES).filter((name) => !named.has(name))
    expect(unnamed, `recordings that no NET_PAGES kind reads (${OWNER})`).toEqual([])
  })
})

// The source files of the backend, without tests
const sources = (readdirSync(SRC, { recursive: true }) as string[])
  .map((path) => path.split('\\').join('/'))
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.startsWith('test/'))
const testFiles = (readdirSync(SRC, { recursive: true }) as string[])
  .map((path) => path.split('\\').join('/'))
  .filter((path) => /\.test\.tsx?$/.test(path))
const source = (path: string) => readFileSync(join(SRC, path), 'utf8')

/** The parser modules: `src/lib/functions/parse<Name>.ts` */
const PARSER_MODULES = sources.filter((path) => /^lib\/functions\/parse[A-Z]\w*\.ts$/.test(path))
const OWNER_PATH = 'lib/functions/net-pages.ts'

/** Each `import … from '<relative module>'` of a file, resolved to a path under src/ */
const importsOf = (path: string) =>
  Array.from(source(path).matchAll(/^import\s+(type\s+)?([^'"]*?)\s+from\s+'(\.{1,2}\/[^']+)'/gm)).map((match) => ({
    typeOnly: match[1] !== undefined,
    clause: match[2]!,
    module: `${relative(SRC, resolve(SRC, dirname(path), match[3]!))
      .split('\\')
      .join('/')}.ts`,
  }))

/** The value names a clause imports (`{ a, type B, c as d }` → a, c); a namespace import counts as all of them */
const valueNames = (clause: string) => {
  if (/\*\s+as\s/.test(clause)) return ['*']
  const named = /\{([^}]*)\}/.exec(clause)?.[1] ?? ''
  return named
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith('type '))
    .map((name) => name.split(/\s+as\s+/)[0]!)
}

/** DOM queries outside the parsers that read no maimai NET page markup */
const ALLOWED_QUERIES: Record<string, readonly string[]> = {
  // classifying error and login pages, not reading a page's content
  'lib/functions/client.ts': ["'#error'", `'input[name="token"]'`, 'selector'],
  // a browser script served with the MCP guide page
  'services/mcp/guide-assets.ts': ['*'],
}

describe('only net-pages.ts reads maimai NET pages', () => {
  it('registers every parser module', () => {
    const registered = new Set(importsOf(OWNER_PATH).map(({ module }) => module))
    const unregistered = PARSER_MODULES.filter((path) => !registered.has(path))
    expect(
      unregistered,
      `parser modules that ${OWNER} does not import: register the page each one reads in NET_PAGES, with a recorded ` +
        'real page of that kind',
    ).toEqual([])
  })

  it('leaves the parsers to net-pages.ts', () => {
    const parsers = new Set(PARSER_MODULES)
    const violations = sources
      .filter((path) => path !== OWNER_PATH && !parsers.has(path))
      .flatMap((path) =>
        importsOf(path)
          .filter(({ typeOnly, module }) => !typeOnly && parsers.has(module))
          .flatMap(({ clause, module }) =>
            valueNames(clause)
              .filter((name) => name === '*' || /^(parse|read)[A-Z]/.test(name))
              .map((name) => `src/${path} imports ${name} from src/${module}`),
          ),
      )
    expect(
      violations,
      `read maimai NET pages with readNetPage(kind, page) from ${OWNER}, whose parsers are held to recorded pages`,
    ).toEqual([])
  })

  it('queries a NET page only in a registered parser', () => {
    const parsers = new Set([...PARSER_MODULES, OWNER_PATH])
    const violations = sources
      .filter((path) => !parsers.has(path) && !ALLOWED_QUERIES[path]?.includes('*'))
      .flatMap((path) =>
        Array.from(
          source(path).matchAll(
            /\.(querySelector|querySelectorAll|getElementsByClassName|getElementsByTagName|getElementById)\(\s*([^)]*?)\s*\)/g,
          ),
        )
          .filter((match) => !ALLOWED_QUERIES[path]?.includes(match[2]!))
          .map((match) => `src/${path}: ${match[0]}`),
      )
    expect(
      violations,
      `move the reading of a maimai NET page into a parser registered in NET_PAGES (${OWNER}), with a recorded real ` +
        'page of its kind. If the markup is not a maimai NET page, add the file to ALLOWED_QUERIES with a reason',
    ).toEqual([])
  })

  it('tests the parsers on recorded pages, not synthetic ones', () => {
    const parsers = new Set([...PARSER_MODULES, OWNER_PATH])
    const violations = testFiles.filter((path) => {
      if (path === 'lib/functions/net-pages.test.ts') return false
      const text = source(path)
      return (
        importsOf(path).some(({ typeOnly, module }) => !typeOnly && parsers.has(module)) &&
        (/__synthetic__/.test(text) || /from '[^']*test\/(net-profile-fixtures|server-import-fixtures)'/.test(text))
      )
    })
    expect(
      violations,
      'parser tests that read a synthetic page: read the recorded pages in src/lib/functions/__fixtures__/pages/ (an ' +
        'edge case may edit one)',
    ).toEqual([])
  })
})
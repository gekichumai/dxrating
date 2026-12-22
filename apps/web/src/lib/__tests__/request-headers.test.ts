import { CAPTCHA_RESPONSE_HEADER, corsAllowsHeader, corsGroupFor } from '@gekichumai/api-contract'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'

// The setup file replaces the auth client for every other test; this one checks the real one
vi.unmock('@/lib/auth-client')

/**
 * The web and the backend deploy and roll back separately, so every request the web's clients send must pass the
 * CORS preflight of the backend that is already live. A header outside `CORS_POLICIES[group].allowHeaders`
 * (packages/api-contract/src/http-surface.ts, which the backend's CORS is built from) fails every such request
 * until the backend ships, and again after a backend rollback (gekichumai/dxrating#683, where one commit allowed
 * X-DXRating-Locale in CORS and sent it from the auth client). So each header is checked twice: against this
 * change's CORS_POLICIES, and against the CORS_POLICIES of the merge base with main, which stands for the backend
 * that is live when this change deploys. A header that only this change allows has to ship in a backend PR first.
 */

/** Headers a browser sends without asking the preflight (the fetch standard's CORS-safelisted request headers) */
const SAFELISTED = new Set(['accept', 'accept-language', 'content-language'])
const SAFELISTED_CONTENT_TYPE = /^(application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)(;|$)/i
const isSafelisted = (name: string, value: string) =>
  SAFELISTED.has(name.toLowerCase()) || (name.toLowerCase() === 'content-type' && SAFELISTED_CONTENT_TYPE.test(value))

interface SentRequest {
  method: string
  url: string
  headers: [string, string][]
}

const sent: SentRequest[] = []

/** The branch this change merges into: the PR's base on GitHub Actions, otherwise main */
const BASE_REF =
  process.env.CORS_BASE_REF ?? (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : 'origin/main')

const git = (args: string[], cwd: string) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** The allowHeaders of each CORS group as the merge base with BASE_REF defines them */
function corsAllowHeadersAtMergeBase() {
  const repoRoot = git(['rev-parse', '--show-toplevel'], process.cwd())
  let sha: string
  try {
    sha = git(['merge-base', 'HEAD', BASE_REF], repoRoot)
  } catch (error) {
    throw new Error(
      `Cannot find the merge base of HEAD and ${BASE_REF}, which this test reads the live backend's CORS policy from. ` +
        'Fetch the history (`git fetch origin main`; on GitHub Actions, check out with fetch-depth: 0), or name the ' +
        'branch in CORS_BASE_REF.',
      { cause: error },
    )
  }
  // A copy of api-contract and the workspace packages it reaches (maimai-domain, dxdata) at that commit, so the base's
  // module graph runs against the base's own code; only third-party packages come from today's install. Node runs
  // it, not Vite: the copy lies outside this app.
  const root = realpathSync(repoRoot)
  const packages = workspaceClosure(root, 'packages/api-contract').filter((pkg) => {
    try {
      git(['cat-file', '-e', `${sha}:${pkg}`], root)
      return true
    } catch {
      return false
    }
  })
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'cors-base-')))
  const links: string[] = []
  const link = (target: string, at: string) => {
    symlinkSync(target, at)
    links.push(at)
  }
  try {
    execFileSync(
      'sh',
      ['-c', 'sha="$1" dir="$2"; shift 2; git archive "$sha" -- "$@" | tar -x -C "$dir"', 'sh', sha, dir, ...packages],
      {
        cwd: root,
      },
    )
    if (existsSync(path.join(root, 'node_modules')))
      link(path.join(root, 'node_modules'), path.join(dir, 'node_modules'))
    for (const pkg of packages) {
      const installed = path.join(root, pkg, 'node_modules')
      if (!existsSync(installed)) continue
      mkdirSync(path.join(dir, pkg, 'node_modules'), { recursive: true })
      for (const entry of readdirSync(installed)) {
        if (entry !== '@gekichumai') {
          link(path.join(installed, entry), path.join(dir, pkg, 'node_modules', entry))
          continue
        }
        // pnpm links a workspace package relatively (../../../maimai-domain): the same link here reaches the copy
        mkdirSync(path.join(dir, pkg, 'node_modules', entry))
        for (const name of readdirSync(path.join(installed, entry))) {
          link(readlinkSync(path.join(installed, entry, name)), path.join(dir, pkg, 'node_modules', entry, name))
        }
      }
    }
    const printAllowHeaders =
      'const { CORS_POLICIES } = await import(process.argv[1]);' +
      'console.log(JSON.stringify(Object.fromEntries(Object.entries(CORS_POLICIES).map(([group, policy]) => [group, policy.allowHeaders]))))'
    let output: string
    try {
      output = execFileSync(
        process.execPath,
        ['--input-type=module', '-e', printAllowHeaders, path.join(dir, 'packages/api-contract/src/http-surface.ts')],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      )
    } catch (error) {
      throw new Error(
        `Could not load packages/api-contract as of ${sha} (the merge base with ${BASE_REF}) to read its CORS policy. ` +
          'This is a problem loading that copy, not a disallowed header.',
        { cause: error },
      )
    }
    return { sha, allowHeaders: JSON.parse(output) as Partial<Record<string, string[]>> }
  } finally {
    for (const at of links.reverse()) if (lstatSync(at, { throwIfNoEntry: false })) unlinkSync(at)
    rmSync(dir, { recursive: true, force: true })
  }
}

/** `start` and the workspace packages it reaches, as repo paths, followed through the links pnpm made */
function workspaceClosure(root: string, start: string): string[] {
  const seen = new Set<string>()
  const queue = [start]
  while (queue.length > 0) {
    const pkg = queue.pop()!
    if (seen.has(pkg)) continue
    seen.add(pkg)
    const scope = path.join(root, pkg, 'node_modules/@gekichumai')
    if (!existsSync(scope)) continue
    for (const name of readdirSync(scope)) {
      const linked = path.join(scope, name)
      if (lstatSync(linked).isSymbolicLink()) queue.push(path.relative(root, realpathSync(linked)))
    }
  }
  return [...seen]
}

beforeAll(() => {
  vi.stubEnv('VITE_BACKEND_URL', 'https://api.example.test')
  // The clients keep the fetch they were created with
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      sent.push({ method: request.method, url: request.url, headers: [...request.headers.entries()] })
      return new Response(JSON.stringify({ code: 'CONFLICT', message: 'Refused by this test' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      })
    }),
  )
})

afterAll(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

/** Sends what each of the web's clients sends; their answers do not matter here */
async function sendEveryKindOfRequest() {
  const [{ apiClient }, { privateApiClientFor }, { dailyPuzzleApiClient }, { authClient }, { streamNetImport }] =
    await Promise.all([
      import('../orpc'),
      import('../privateApi'),
      import('../dailyPuzzleApi'),
      import('../auth-client'),
      import('../../models/scores/cloudNetImport'),
    ])
  const bound = privateApiClientFor('usr_headers')
  const consume = async (events: AsyncIterable<unknown>) => {
    for await (const _ of events) break
  }
  await Promise.allSettled([
    apiClient.tags.list(),
    bound.features.get(),
    dailyPuzzleApiClient.dailyPuzzle.today(),
    bound.cloudSave.records.mutate({
      id: 'dsav_main',
      mutations: [{ mutationId: '0190a6f0-0000-7000-8000-000000000000', op: 'delete', sheetId: 'dsht_e5nsvt8k2a' }],
    }),
    authClient.getSession(),
    // What LoginForm sends: the Turnstile token of a sign-in and of a password reset
    authClient.signIn.email(
      { email: 'player@example.com', password: 'a-password' },
      { headers: { [CAPTCHA_RESPONSE_HEADER]: 'turnstile-token' } },
    ),
    authClient.requestPasswordReset({
      email: 'player@example.com',
      fetchOptions: { headers: { [CAPTCHA_RESPONSE_HEADER]: 'turnstile-token' } },
    }),
    consume(
      streamNetImport({
        saveId: 'dsav_main',
        body: { region: 'jp', id: 'player', password: 'a-password', idempotencyKey: 'key', trigger: 'user' },
        expectedUserId: 'usr_headers',
      }),
    ),
  ])
}

describe('the headers the web sends the API', () => {
  beforeAll(sendEveryKindOfRequest)

  it('are each allowed by the CORS preflight of the path they go to, or need none', () => {
    expect(sent.length).toBeGreaterThanOrEqual(7)
    for (const { method, url, headers } of sent) {
      const group = corsGroupFor(new URL(url).pathname, method)
      for (const [name, value] of headers) {
        if (isSafelisted(name, value)) continue
        expect(
          corsAllowsHeader(group, name),
          `The web sends ${name} with ${method} ${url}, which the backend's CORS preflight does not allow ` +
            `(CORS_POLICIES.${group}.allowHeaders in packages/api-contract/src/http-surface.ts). The web and the ` +
            'backend deploy and roll back separately: allow the header in a backend PR and deploy it before a web ' +
            'change sends it, or send a CORS-safelisted header such as Accept-Language instead.',
        ).toBe(true)
      }
    }
  })

  it('were already allowed by the backend this change deploys after (the merge base with main)', () => {
    const { sha, allowHeaders } = corsAllowHeadersAtMergeBase()
    for (const { method, url, headers } of sent) {
      const group = corsGroupFor(new URL(url).pathname, method)
      const allowed = allowHeaders[group] ?? []
      for (const [name, value] of headers) {
        if (isSafelisted(name, value)) continue
        expect(
          allowed.some((header) => header.toLowerCase() === name.toLowerCase()),
          `The web sends ${name} with ${method} ${url}, which is not allowed by the backend at the merge base with ` +
            `${BASE_REF} (${sha.slice(0, 8)}, CORS_POLICIES.${group}.allowHeaders in ` +
            'packages/api-contract/src/http-surface.ts). The web and the backend deploy and roll back separately, ' +
            'so allowing the header in the same change is not enough: allow it in a backend PR, merge and deploy ' +
            'that, then send it from the web in a later PR. Or send a CORS-safelisted header such as ' +
            'Accept-Language instead.',
        ).toBe(true)
      }
    }
  })
})
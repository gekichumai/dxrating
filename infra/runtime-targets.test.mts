import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { test } from 'node:test'

import { load } from 'js-yaml'

// What the repo runs on: CI runners, the Postgres images in compose files, and the production services a deploy job
// replaces. Each check stands for an infra change that looked done and was not (gekichumai/meta#79).

interface Step {
  name?: string
  run?: string
  env?: Record<string, unknown>
  'continue-on-error'?: unknown
}
interface Job {
  'runs-on'?: unknown
  steps?: Step[]
}
interface ComposeService {
  image?: string
  volumes?: (string | { target?: string })[]
}

const root = join(import.meta.dirname, '..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const repoFiles = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: root,
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean)

const jobs = repoFiles
  .filter((file) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file))
  .flatMap((file) =>
    Object.entries((load(read(file)) as { jobs?: Record<string, Job> }).jobs ?? {}).map(([id, job]) => ({
      where: `${file}#${id}`,
      job,
    })),
  )
const composeServices = repoFiles
  .filter((file) => /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(basename(file)))
  .flatMap((file) =>
    Object.entries((load(read(file)) as { services?: Record<string, ComposeService> }).services ?? {}).map(
      ([name, service]) => ({ where: `${file}#${name}`, service }),
    ),
  )

// Known violations, one per line: `<file>#<job or service>: <reason>; expires <date>; approval: <who>`. An entry stops
// applying on its expiry date, and then the check it excuses fails again. An entry whose violation is gone (the fix
// merged) excuses nothing and fails nothing, expired or not: delete it when you next edit this file.
const EXCEPTIONS = [
  'apps/backend/docker-compose.prod.yml#postgres: fixed by open PR #745; expires 2026-12-31; approval: pending owner, gekichumai/meta#79',
  '.github/workflows/admin.yml#deploy-admin-api: admin-api reports no commit, and admin-api.dxrating.net is not yet confirmed reachable from GitHub runners; expires 2027-01-31; approval: pending owner, gekichumai/meta#79',
]

const today = new Date().toISOString().slice(0, 10)
const exceptionFor = (where: string) => EXCEPTIONS.find((line) => line.startsWith(`${where}: `))
const excused = (where: string) => {
  const expires = exceptionFor(where)?.match(/; expires (\d{4}-\d{2}-\d{2}); /)?.[1]
  return expires !== undefined && today <= expires
}

// GitHub-hosted labels (https://docs.github.com/en/actions/reference/runners/github-hosted-runners). #644 moved every
// job to `boat`, a label with no runner behind it, so CI and deploys queued until #680 moved them back.
const GITHUB_HOSTED_LABELS = new Set([
  'ubuntu-latest',
  'ubuntu-24.04',
  'ubuntu-22.04',
  'ubuntu-24.04-arm',
  'ubuntu-22.04-arm',
  'macos-latest',
  'macos-26',
  'macos-15',
  'macos-14',
  'windows-latest',
  'windows-2025',
  'windows-2022',
])

test('every workflow job runs on a GitHub-hosted runner label', () => {
  const unknown = jobs.flatMap(({ where, job }) => {
    const runsOn = job['runs-on']
    if (runsOn === undefined) return []
    const labels = typeof runsOn === 'string' ? [runsOn] : Array.isArray(runsOn) ? runsOn : [JSON.stringify(runsOn)]
    return labels.filter((label) => !GITHUB_HOSTED_LABELS.has(label)).map((label) => `${where}: runs-on ${label}`)
  })
  assert.deepEqual(
    unknown,
    [],
    `No runner is registered for this label; GitHub-hosted runners are free for this public repo (#680). Use one of: ${[...GITHUB_HOSTED_LABELS].join(', ')}`,
  )
})

/** Compose postgres services whose volume is not where their major version keeps the data, exceptions included */
function postgresMountViolations() {
  return composeServices.flatMap(({ where, service }) => {
    const major = Number(/^postgres:(\d+)/.exec(service.image ?? '')?.[1])
    if (!major) return []
    const expected = major >= 18 ? '/var/lib/postgresql' : '/var/lib/postgresql/data'
    return (service.volumes ?? [])
      .map((volume) => (typeof volume === 'string' ? volume.split(':')[1] : volume.target))
      .filter((target) => target?.startsWith('/var/lib/postgresql') && target !== expected)
      .map((target) => ({ where, message: `${where}: postgres:${major} mounts ${target}, use ${expected}` }))
  })
}

test('every compose postgres service mounts its volume where its major version keeps the data', () => {
  assert.deepEqual(
    postgresMountViolations()
      .filter(({ where }) => !excused(where))
      .map(({ message }) => message),
    [],
    'postgres:18 and newer keep their data in /var/lib/postgresql/<major>/docker and declare the volume at /var/lib/postgresql. A volume mounted at /var/lib/postgresql/data stays empty and the data lives in an unnamed volume (#728)',
  )
})

const triggersCoolify = (step: Step) => /COOLIFY_\w*WEBHOOK/.test(step.run ?? '')
const waitsForCommit = (step: Step) =>
  /\/version\b/.test(step.run ?? '') &&
  /github\.sha/.test(`${step.run} ${JSON.stringify(step.env ?? {})}`) &&
  !step['continue-on-error']

const deployJobs = jobs.filter(({ job }) => (job.steps ?? []).some(triggersCoolify))

/** Jobs that trigger a Coolify deployment and never wait for the commit, exceptions included */
function coolifyWaitViolations() {
  return deployJobs
    .filter(({ job }) => {
      const steps = job.steps ?? []
      return !steps.slice(steps.findIndex(triggersCoolify) + 1).some(waitsForCommit)
    })
    .map(({ where }) => ({ where }))
}

test('every job that triggers a Coolify deployment then waits until the service reports the commit', () => {
  assert.ok(deployJobs.length > 0, 'no workflow triggers a Coolify deployment; update this test')
  assert.deepEqual(
    coolifyWaitViolations()
      .filter(({ where }) => !excused(where))
      .map(({ where }) => where),
    [],
    'A webhook that answers 200 is not a deploy (#689, #593). After the trigger, poll the service’s public /version until it reports ${{ github.sha }} and fail after a timeout, as the deploy job in .github/workflows/backend.yml does',
  )
})

test('every exception names a reason, an expiry and an approval, and has not expired while its violation stands', () => {
  const standing = new Set([...postgresMountViolations(), ...coolifyWaitViolations()].map(({ where }) => where))
  for (const line of EXCEPTIONS) {
    const match = /^(\S+#[\w-]+): [^;]+; expires \d{4}-\d{2}-\d{2}; approval: .+$/.exec(line)
    assert.ok(match, `${line}: write "<file>#<job or service>: <reason>; expires <date>; approval: <who>"`)
    assert.ok(
      excused(match[1]) || !standing.has(match[1]),
      `${match[1]}: the exception expired; fix the violation or get a new approval`,
    )
  }
})
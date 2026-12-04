// Refuses a push to a branch whose pull request is already merged or closed: such a push recreates a finished branch,
// often with work another session already shipped (#694). `pnpm check:changed --pre-push` (the prek pre-push hook)
// runs it first. It lets the push through when gh is missing, signed out or offline.
//
// Usage: node scripts/check-push-target.mts [branch]
// In the hook, prek sets PRE_COMMIT_REMOTE_BRANCH (refs/heads/<branch>) and PRE_COMMIT_REMOTE_URL. prek reads git's list
// of pushed refs itself and sets them from the first ref that has commits to send, so a push of several branches at
// once (`git push origin a b`, a stack push) checks only the first; push one branch at a time for the others.
import { spawnSync } from 'node:child_process'

export interface PullRequest {
  number: number
  state: 'OPEN' | 'MERGED' | 'CLOSED'
}

export type Decision = { push: true } | { push: false; message: string }

const TRUNKS = new Set(['main', 'HEAD'])

export function branchName(remoteBranch: string | undefined, current: string): string {
  return (remoteBranch || current).replace(/^refs\/heads\//, '')
}

/** owner/repo of a GitHub remote URL (SSH or HTTPS), so gh asks the repository being pushed to. */
export function githubRepo(remoteUrl: string | undefined): string | undefined {
  return /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(remoteUrl ?? '')?.[1]
}

export function decidePushTarget(branch: string, prs: PullRequest[]): Decision {
  if (TRUNKS.has(branch)) return { push: true }
  if (prs.some((pr) => pr.state === 'OPEN')) return { push: true }
  const latest = [...prs].sort((a, b) => b.number - a.number)[0]
  if (!latest) return { push: true }
  const then =
    latest.state === 'CLOSED'
      ? `If the work goes on there, reopen it first (gh pr reopen ${latest.number}).`
      : 'GitHub deleted its branch on merge, so this push would recreate it.'
  return {
    push: false,
    message:
      `PR #${latest.number} is ${latest.state}; branch from origin/main ` +
      `(git fetch origin && git switch -c <new-branch> origin/main) instead of pushing to ${branch}. ${then} ` +
      'Before you redo the work, check that no merged or open PR already does it: gh pr list --state all --search "<issue or error>".',
  }
}

if (import.meta.main) {
  const current = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).stdout.trim()
  const branch = branchName(process.argv[2] ?? process.env.PRE_COMMIT_REMOTE_BRANCH, current)
  const repo = githubRepo(process.env.PRE_COMMIT_REMOTE_URL)
  if (TRUNKS.has(branch)) process.exit(0)
  const gh = spawnSync(
    'gh',
    [
      'pr',
      'list',
      ...(repo ? ['--repo', repo] : []),
      '--head',
      branch,
      '--state',
      'all',
      '--json',
      'number,state',
      '--limit',
      '20',
    ],
    { encoding: 'utf8', timeout: 20_000 },
  )
  if (gh.status !== 0) {
    console.warn(
      `check-push-target: could not ask GitHub about ${branch} (${(gh.error?.message ?? gh.stderr).trim()}); pushing.`,
    )
    process.exit(0)
  }
  const decision = decidePushTarget(branch, JSON.parse(gh.stdout) as PullRequest[])
  if (!decision.push) {
    console.error(decision.message)
    process.exit(1)
  }
}
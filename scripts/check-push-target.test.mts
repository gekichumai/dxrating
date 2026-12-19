import assert from 'node:assert/strict'
import { test } from 'node:test'
import { branchName, decidePushTarget, githubRepo } from './check-push-target.mts'

test('a push to the branch of a merged PR is refused (#694)', () => {
  const decision = decidePushTarget('i18n/glossary-alignment', [{ number: 694, state: 'MERGED' }])
  assert.equal(decision.push, false)
  assert.match(!decision.push ? decision.message : '', /^PR #694 is MERGED; branch from origin\/main/)
})

test('a closed PR is refused too, and the message says how to reopen it', () => {
  const decision = decidePushTarget('fix/x', [{ number: 12, state: 'CLOSED' }])
  assert.match(!decision.push ? decision.message : '', /PR #12 is CLOSED; branch from origin\/main.*gh pr reopen 12/)
})

test('the newest PR on the branch decides, and an open one always lets the push through', () => {
  const closedThenMerged = decidePushTarget('fix/x', [
    { number: 10, state: 'CLOSED' },
    { number: 11, state: 'MERGED' },
  ])
  assert.match(!closedThenMerged.push ? closedThenMerged.message : '', /^PR #11 is MERGED/)
  assert.deepEqual(
    decidePushTarget('fix/x', [
      { number: 10, state: 'MERGED' },
      { number: 11, state: 'OPEN' },
    ]),
    { push: true },
  )
})

test('a new branch and main are pushed', () => {
  assert.deepEqual(decidePushTarget('feat/new', []), { push: true })
  assert.deepEqual(decidePushTarget('main', [{ number: 1, state: 'MERGED' }]), { push: true })
})

test('the branch and repository come from the hook environment', () => {
  assert.equal(branchName('refs/heads/i18n/glossary-alignment', 'local'), 'i18n/glossary-alignment')
  assert.equal(branchName(undefined, 'local'), 'local')
  assert.equal(githubRepo('git@github.com:gekichumai/dxrating.git'), 'gekichumai/dxrating')
  assert.equal(githubRepo('https://github.com/gekichumai/dxrating'), 'gekichumai/dxrating')
  assert.equal(githubRepo('git@gitlab.com:a/b.git'), undefined)
})
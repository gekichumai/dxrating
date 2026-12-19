import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { commitMessageText, strayFixes } from './check.ts'

const issues = (text: string) => strayFixes(text).map(({ issue }) => issue)

test('a line that reads exactly "Fixes <ID>" is allowed, one per issue', () => {
  const message = [
    'fix(web): stop the crash',
    '',
    'Fixes DXRATING-WEB-7M',
    'Fixes DXRATING-WEB-79',
    '',
    'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>',
  ].join('\n')
  assert.deepEqual(issues(message), [])
  assert.deepEqual(issues('Fixes DXRATING-BACKEND-1Z\r\n\r\n## Tests\r\n'), [])
})

test('a negated mention in backticks still resolves the issue (#626)', () => {
  assert.deepEqual(
    strayFixes('Neither tag includes query text.\nThe commit does **not** say `Fixes DXRATING-BACKEND-2J`.'),
    [{ issue: 'DXRATING-BACKEND-2J', line: 'The commit does **not** say `Fixes DXRATING-BACKEND-2J`.' }],
  )
})

test('every keyword Sentry reads is caught, in any case and mid-sentence', () => {
  assert.deepEqual(issues('This does not fix DXRATING-WEB-R yet.'), ['DXRATING-WEB-R'])
  assert.deepEqual(issues('Resolves: DXRATING-WEB-R'), ['DXRATING-WEB-R'])
  assert.deepEqual(issues('closed the gap in DXRATING-BACKEND-6'), ['DXRATING-BACKEND-6'])
  assert.deepEqual(issues('Fixes DXRATING-BACKEND-1Z. Investigates DXRATING-BACKEND-2J.'), ['DXRATING-BACKEND-1Z'])
  assert.deepEqual(issues('Fixes DXRATING-WEB-1, DXRATING-WEB-2'), ['DXRATING-WEB-1', 'DXRATING-WEB-2'])
})

test('the words after a Fixes line run on across blank lines', () => {
  assert.deepEqual(issues('Fixes DXRATING-WEB-7H\n\nDXRATING-WEB-7K is a different bug'), ['DXRATING-WEB-7K'])
})

test('markdown links and Sentry issue URLs resolve too', () => {
  assert.deepEqual(issues('Not a fix for [DXRATING-WEB-7C](https://example.sentry.io/issues/42/)'), ['DXRATING-WEB-7C'])
  assert.deepEqual(issues('Fixes https://gekichumai.sentry.io/issues/123456/'), [
    'https://gekichumai.sentry.io/issues/123456/',
  ])
})

test('only IDs of our Sentry projects count, in any case', () => {
  assert.deepEqual(issues('Fixes the sign-in flow on keyboard-operable buttons'), [])
  assert.deepEqual(issues('- Fixed CVE-2026-5222 and CVE-2026-5223.'), [])
  assert.deepEqual(issues('this may fix dxrating-web-r'), ['dxrating-web-r'])
})

test('a Fixes line quoted in a code block or comment still resolves the issue', () => {
  const investigates = 'Investigates DXRATING-BACKEND-2J; the fix PR should say:\n\n'
  const fence = '```'
  assert.deepEqual(issues(`${investigates}${fence}\nFixes DXRATING-BACKEND-2J\n${fence}\n`), ['DXRATING-BACKEND-2J'])
  assert.deepEqual(issues(`${investigates}~~~\nFixes DXRATING-BACKEND-2J`), ['DXRATING-BACKEND-2J'])
  assert.deepEqual(issues(`${investigates}<!--\nFixes DXRATING-BACKEND-2J\n-->`), ['DXRATING-BACKEND-2J'])
  assert.deepEqual(issues(`${investigates}    Fixes DXRATING-BACKEND-2J\n`), ['DXRATING-BACKEND-2J'])
  assert.deepEqual(issues(`${fence}\nlog\n${fence}\nFixes DXRATING-BACKEND-2J\n`), [])
})

test('issues mentioned without a fix keyword pass', () => {
  assert.deepEqual(issues('Investigates DXRATING-BACKEND-2J; a fix comes later.'), [])
})
const runCheck = (args: string[], files: Record<string, string>) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'sentry-fixes-'))
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(directory, name), text)
    const check = path.join(import.meta.dirname, 'check.ts')
    return spawnSync(process.execPath, [check, ...args], { cwd: directory, encoding: 'utf8', env: {} })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test('the commit-msg hook reads the message git will record (#729)', () => {
  const message = [
    'fix(backend): attribute the catalog miss',
    '',
    "Fixes DXRATING-BACKEND-31's misattribution (the issue itself stays open).",
    '# Please enter the commit message. Fixes DXRATING-BACKEND-99',
  ].join('\n')
  const result = runCheck(['--message-file', 'COMMIT_EDITMSG'], { COMMIT_EDITMSG: message })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /^commit message: resolves DXRATING-BACKEND-31 through "Fixes DXRATING-BACKEND-31's/)
  assert.doesNotMatch(result.stderr, /DXRATING-BACKEND-99/)
})

test('comment lines and the verbose diff below the scissors line are not part of the message', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'sentry-fixes-'))
  try {
    const file = path.join(directory, 'COMMIT_EDITMSG')
    writeFileSync(
      file,
      [
        'subject',
        '# comment Fixes DXRATING-WEB-1',
        '# ------------------------ >8 ------------------------',
        'diff Fixes DXRATING-WEB-2',
      ].join('\n'),
    )
    assert.equal(commitMessageText(file), 'subject')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('a message given with -m keeps its # lines, which git records', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'sentry-fixes-'))
  try {
    const file = path.join(directory, 'COMMIT_EDITMSG')
    writeFileSync(file, ['fix: x', '', "#729 Fixes DXRATING-BACKEND-31's misattribution"].join('\n'))
    assert.match(commitMessageText(file), /#729 Fixes DXRATING-BACKEND-31/)
    writeFileSync(
      file,
      ['fix: x', '# Please enter the commit message for your changes.', '# Fixes DXRATING-X'].join('\n'),
    )
    assert.equal(commitMessageText(file), 'fix: x')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('pr:check-body checks a PR body file and its title before the PR is opened (#730)', () => {
  const body = 'Replaces #729, whose commit message would have made Sentry resolve DXRATING-BACKEND-31.\n'
  const result = runCheck(['--body-file', 'body.md', '--title', 'fix: catalog'], { 'body.md': body })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /^PR body: resolves DXRATING-BACKEND-31 through/)
  const fine = runCheck(['--body-file', 'body.md'], { 'body.md': 'Fixes DXRATING-BACKEND-31\n' })
  assert.equal(fine.status, 0, fine.stderr)
})
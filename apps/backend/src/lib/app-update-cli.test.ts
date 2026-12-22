// The app update operator CLI and the read-side guard rails (gekichumai/dxrating-ios#244), without a database.
import { compareAppVersions, isAppVersion } from '@gekichumai/api-contract'
import { describe, expect, it } from 'vite-plus/test'
import { toPublicAppUpdatePolicy, type AppUpdatePolicyRow } from '../services/app-update'
import { forcingNotice, nextAppUpdatePolicy, parseAppUpdateArgs, type StoredAppUpdatePolicy } from './app-update-cli'

const stored = (fields: Partial<StoredAppUpdatePolicy> = {}): StoredAppUpdatePolicy => ({
  latestVersion: '0.6.0',
  minimumVersion: null,
  storeUrl: null,
  summary: { en: 'Faster imports', ja: 'インポートが速くなりました' },
  changelogMarkdown: {},
  ...fields,
})

const row = (fields: Partial<AppUpdatePolicyRow> = {}): AppUpdatePolicyRow => ({
  platform: 'ios',
  latest_version: '0.6.0',
  minimum_version: null,
  store_url: null,
  summary: { en: 'Faster imports' },
  changelog_markdown: {},
  updated_by: 'test',
  updated_at: new Date('2026-12-01T09:00:00Z'),
  ...fields,
})

describe('app versions', () => {
  it('accepts major.minor.patch only', () => {
    for (const version of ['0.0.0', '0.5.0', '1.10.3', '9999.9999.9999'])
      expect(isAppVersion(version), version).toBe(true)
    for (const version of ['0.5', '1', '01.2.3', '1.2.3-beta', 'v1.2.3', ' 1.2.3', '1.2.3.4', '', '10000.0.0']) {
      expect(isAppVersion(version), version).toBe(false)
    }
  })

  it('compares numerically, part by part', () => {
    expect(compareAppVersions('0.10.0', '0.9.0')).toBeGreaterThan(0)
    expect(compareAppVersions('1.0.0', '0.99.99')).toBeGreaterThan(0)
    expect(compareAppVersions('0.5.1', '0.5.1')).toBe(0)
    expect(compareAppVersions('0.5.0', '0.5.1')).toBeLessThan(0)
  })
})

describe('the CLI arguments', () => {
  it('reads every command', () => {
    expect(parseAppUpdateArgs(['ios', 'show'])).toEqual({ platform: 'ios', command: { kind: 'show' }, dryRun: false })
    expect(parseAppUpdateArgs(['ios', 'off', '--by', 'galvin'])).toEqual({
      platform: 'ios',
      command: { kind: 'off' },
      by: 'galvin',
      dryRun: false,
    })
    expect(parseAppUpdateArgs(['ios', 'force', '0.6.1', '--dry-run'])).toEqual({
      platform: 'ios',
      command: { kind: 'force', version: '0.6.1' },
      dryRun: true,
    })
    expect(
      parseAppUpdateArgs([
        'ios',
        'announce',
        '0.6.0',
        '--summary',
        'en=Faster imports',
        '--summary',
        'ja=インポートが速く=なりました',
        '--changelog',
        'en=notes.md',
        '--force-below',
        '0.5.2',
      ]),
    ).toEqual({
      platform: 'ios',
      command: {
        kind: 'announce',
        version: '0.6.0',
        summary: { en: 'Faster imports', ja: 'インポートが速く=なりました' },
        changelogFiles: { en: 'notes.md' },
        forceBelow: '0.5.2',
      },
      dryRun: false,
    })
  })

  it('refuses mistakes with a message instead of guessing', () => {
    for (const argv of [
      [],
      ['android', 'show'],
      ['ios', 'announce'],
      ['ios', 'announce', '0.6'],
      ['ios', 'force', 'latest'],
      ['ios', 'unforce', '0.6.0'],
      ['ios', 'show', '--summary', 'en=x'],
      ['ios', 'announce', '0.6.0', '--summary', 'no-language'],
      ['ios', 'announce', '0.6.0', '--force-below', '0.6'],
      ['ios', 'announce', '0.6.0', '--by'],
      ['ios', 'announce', '0.6.0', '--by', 'a', '--by', 'b'],
      ['ios', 'enable'],
    ]) {
      expect(typeof parseAppUpdateArgs(argv), argv.join(' ')).toBe('string')
    }
  })
})

describe('the policy a command stores', () => {
  it('announces a new version without the previous version’s text', () => {
    expect(nextAppUpdatePolicy(stored(), { kind: 'announce', version: '0.7.0' })).toEqual({
      kind: 'write',
      policy: { latestVersion: '0.7.0', minimumVersion: null, storeUrl: null, summary: {}, changelogMarkdown: {} },
    })
  })

  it('keeps the text when the same version is announced again, and replaces what is given', () => {
    expect(nextAppUpdatePolicy(stored(), { kind: 'announce', version: '0.6.0' })).toMatchObject({
      kind: 'write',
      policy: { summary: { en: 'Faster imports', ja: 'インポートが速くなりました' } },
    })
    expect(
      nextAppUpdatePolicy(
        stored(),
        { kind: 'announce', version: '0.6.0', summary: { en: 'New line' } },
        { en: '## 0.6.0\n\n- A' },
      ),
    ).toMatchObject({
      kind: 'write',
      policy: { summary: { en: 'New line' }, changelogMarkdown: { en: '## 0.6.0\n\n- A' } },
    })
  })

  it('requires English when any language is given, and only supported languages', () => {
    expect(nextAppUpdatePolicy(null, { kind: 'announce', version: '0.6.0', summary: { ja: 'のみ' } })).toMatchObject({
      kind: 'rejected',
    })
    expect(
      nextAppUpdatePolicy(null, { kind: 'announce', version: '0.6.0', summary: { en: 'x', klingon: 'y' } }),
    ).toMatchObject({ kind: 'rejected' })
    expect(
      nextAppUpdatePolicy(null, { kind: 'announce', version: '0.6.0', summary: { en: 'x'.repeat(121) } }),
    ).toMatchObject({ kind: 'rejected' })
  })

  it('forces only at or below the announced version', () => {
    expect(nextAppUpdatePolicy(stored(), { kind: 'force', version: '0.6.0' })).toMatchObject({
      kind: 'write',
      policy: { latestVersion: '0.6.0', minimumVersion: '0.6.0' },
    })
    expect(nextAppUpdatePolicy(stored(), { kind: 'force', version: '0.6.1' })).toMatchObject({ kind: 'rejected' })
    expect(nextAppUpdatePolicy(null, { kind: 'force', version: '0.6.0' })).toMatchObject({ kind: 'rejected' })
    expect(nextAppUpdatePolicy(stored(), { kind: 'announce', version: '0.6.1', forceBelow: '0.7.0' })).toMatchObject({
      kind: 'rejected',
    })
    expect(
      nextAppUpdatePolicy(stored({ minimumVersion: '0.6.0' }), { kind: 'announce', version: '0.5.9' }),
    ).toMatchObject({ kind: 'rejected' })
  })

  it('announces and forces in one step for an emergency', () => {
    expect(nextAppUpdatePolicy(stored(), { kind: 'announce', version: '0.6.1', forceBelow: '0.6.1' })).toMatchObject({
      kind: 'write',
      policy: { latestVersion: '0.6.1', minimumVersion: '0.6.1' },
    })
  })

  it('switches forcing off, then everything off', () => {
    expect(nextAppUpdatePolicy(stored({ minimumVersion: '0.6.0' }), { kind: 'unforce' })).toMatchObject({
      kind: 'write',
      policy: { latestVersion: '0.6.0', minimumVersion: null },
    })
    expect(nextAppUpdatePolicy(stored(), { kind: 'unforce' })).toEqual({ kind: 'unchanged' })
    expect(nextAppUpdatePolicy(stored(), { kind: 'off' })).toEqual({ kind: 'delete' })
    expect(nextAppUpdatePolicy(null, { kind: 'off' })).toEqual({ kind: 'unchanged' })
  })

  it('warns on every write that leaves an app forced, not only when the minimum changes', () => {
    const forced = stored({ minimumVersion: '0.6.0' })
    const force = nextAppUpdatePolicy(stored(), { kind: 'force', version: '0.6.0' })
    expect(forcingNotice('ios', stored(), force)).toMatch(/^FORCED UPDATE: every ios app below 0\.6\.0/)
    // A routine announcement after an emergency keeps forcing below 0.6.0: say so.
    const routine = nextAppUpdatePolicy(forced, { kind: 'announce', version: '0.7.0' })
    expect(routine).toMatchObject({ kind: 'write', policy: { minimumVersion: '0.6.0' } })
    expect(forcingNotice('ios', forced, routine)).toMatch(/^STILL FORCING: .*below 0\.6\.0.*ios unforce/)
    expect(forcingNotice('ios', forced, nextAppUpdatePolicy(forced, { kind: 'unforce' }))).toBeNull()
    expect(
      forcingNotice('ios', stored(), nextAppUpdatePolicy(stored(), { kind: 'announce', version: '0.7.0' })),
    ).toBeNull()
    expect(forcingNotice('ios', forced, nextAppUpdatePolicy(forced, { kind: 'off' }))).toBeNull()
  })

  it('accepts only an https store URL', () => {
    expect(
      nextAppUpdatePolicy(null, { kind: 'announce', version: '0.6.0', storeUrl: 'http://apps.apple.com/app/id1' }),
    ).toMatchObject({ kind: 'rejected' })
    expect(
      nextAppUpdatePolicy(null, { kind: 'announce', version: '0.6.0', storeUrl: 'https://apps.apple.com/app/id1' }),
    ).toMatchObject({ kind: 'write', policy: { storeUrl: 'https://apps.apple.com/app/id1' } })
  })
})

describe('the served policy', () => {
  it('is nothing announced and nothing forced without a row', () => {
    const { policy, problems } = toPublicAppUpdatePolicy('ios', undefined)
    expect(problems).toEqual([])
    expect(policy).toMatchObject({
      platform: 'ios',
      latestVersion: null,
      minimumVersion: null,
      storeUrl: 'https://apps.apple.com/app/id6797069834',
      summary: {},
      changelogMarkdown: {},
      updatedAt: null,
    })
  })

  it('serves a valid row, dropping languages outside the shared list', () => {
    const { policy, problems } = toPublicAppUpdatePolicy(
      'ios',
      row({ minimum_version: '0.5.1', summary: { en: 'Faster imports', xx: 'gone', ja: '  ' } }),
    )
    expect(problems).toEqual([])
    expect(policy).toMatchObject({
      latestVersion: '0.6.0',
      minimumVersion: '0.5.1',
      summary: { en: 'Faster imports' },
      updatedAt: '2026-12-01T09:00:00.000Z',
    })
  })

  it('serves the safe default for every broken rule, never a forced update', () => {
    for (const fields of [
      { latest_version: '0.6' },
      { minimum_version: 'soon' },
      { minimum_version: '0.7.0' },
      { latest_version: null, minimum_version: '0.5.0' },
      { store_url: 'javascript:alert(1)' },
      { summary: ['en'] as unknown as Record<string, string> },
      { changelog_markdown: { en: 3 } as unknown as Record<string, string> },
    ] satisfies Partial<AppUpdatePolicyRow>[]) {
      const { policy, problems } = toPublicAppUpdatePolicy('ios', row(fields))
      expect(problems.length, JSON.stringify(fields)).toBeGreaterThan(0)
      expect(policy.latestVersion).toBeNull()
      expect(policy.minimumVersion).toBeNull()
    }
  })
})
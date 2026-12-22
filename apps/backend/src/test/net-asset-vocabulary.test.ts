// The NET asset vocabulary (meta#88) on the real database: a NET file name gets our own id, is matched with a
// synthetic index and synthetic pictures (no game art), and is tried again at most every 6 hours.
import { Effect } from 'effect'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { pool } from '../db/index'
import type { NetAssetReference } from '../lib/functions/parsePlayerProfile'
import { runApp } from '../runtime'
import { assetPath, decodeNetAssetIndex, packIndexEntries } from '../services/net-assets/asset-index'
import { fingerprint } from '../services/net-assets/fingerprint'
import { NetRequestError, type NetPlayerProfile } from '../lib/functions/client'
import { resolveNetAsset, resolveNetAssetOutcome, type NetAssetResolver } from '../services/net-assets/vocabulary'
import { playerProfileWithReportEffect, type PlayerProfileSource } from '../services/net-assets/player-profile'
import { interruptAfterEachStep } from './interrupt-each-step'
import { asServedByNet, syntheticIcon } from './net-profile-fixtures'
import { setupTestServer, teardownTestServer } from './setup'

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }))
vi.mock('@sentry/node', async (original) => ({
  ...(await original<typeof import('@sentry/node')>()),
  captureException,
}))

const vocabulary = async () =>
  (
    await pool.query<{
      id: string
      source_key: string
      cdn_path: string | null
      resolved_by: string | null
      seen_count: number
    }>(`SELECT * FROM net_asset_vocabulary ORDER BY kind, source_key`)
  ).rows

beforeAll(async () => {
  await setupTestServer()
})

afterAll(async () => {
  await teardownTestServer()
})

beforeEach(async () => {
  await pool.query('DELETE FROM net_asset_vocabulary')
})

describe('NET asset vocabulary resolution', () => {
  const icon: NetAssetReference = {
    kind: 'icon',
    sourceKey: 'f00df00df00df00d',
    sourceUrl: 'https://maimaidx.jp/maimai-mobile/img/Icon/f00df00df00df00d.png',
  }

  /** Synthetic hosted icons 777 and 778; the NET image is a re-encode of 777 */
  const resolver = async () => {
    const hosted = new Map([
      [assetPath('icon', 777), await syntheticIcon(77)],
      [assetPath('icon', 778), await syntheticIcon(78)],
    ])
    const netImage = new Uint8Array(await asServedByNet(hosted.get(assetPath('icon', 777))!))
    const calls = { net: 0, hosted: [] as string[] }
    const value: NetAssetResolver<never> = {
      index: decodeNetAssetIndex({
        source: 'synthetic',
        icon: packIndexEntries('icon', [
          [777, await fingerprint(hosted.get(assetPath('icon', 777))!, 'icon')],
          [778, await fingerprint(hosted.get(assetPath('icon', 778))!, 'icon')],
        ]),
        plate: '',
      }),
      loadNetImage: () =>
        Effect.sync(() => {
          calls.net++
          return netImage
        }),
      loadHostedAsset: (path) =>
        Effect.sync(() => {
          calls.hosted.push(path)
          const asset = hosted.get(path)
          return asset ? new Uint8Array(asset) : undefined
        }),
    }
    return { value, calls }
  }

  it('matches a new file name with the index once, then answers from the table', async () => {
    const { value, calls } = await resolver()
    const url = 'https://shama.dxrating.net/assetbundle/icon/ui_icon_000777.png'
    expect(await runApp(resolveNetAsset(icon, value))).toBe(url)
    expect(await runApp(resolveNetAsset(icon, value))).toBe(url)
    expect(calls.net).toBe(1)
    expect(calls.hosted).toEqual(['assetbundle/icon/ui_icon_000777.png'])
    expect(await vocabulary()).toMatchObject([
      {
        source_key: icon.sourceKey,
        cdn_path: 'assetbundle/icon/ui_icon_000777.png',
        resolved_by: 'index',
        seen_count: 2,
      },
    ])
  })

  it('tries an unknown picture once per 6 hours, and two imports never both try', async () => {
    const { value, calls } = await resolver()
    const unknown: NetAssetReference = {
      ...icon,
      sourceKey: 'dead0000dead0000',
      sourceUrl: 'https://maimaidx.jp/maimai-mobile/img/Icon/dead0000dead0000.png',
    }
    // a picture we do not host: nothing in the index is close
    const notHosted = new Uint8Array(await syntheticIcon(40))
    const misses: NetAssetResolver<never> = {
      ...value,
      loadNetImage: () =>
        Effect.sync(() => {
          calls.net++
          return notHosted
        }),
    }
    const answers = await Promise.all([
      runApp(resolveNetAssetOutcome(unknown, misses)),
      runApp(resolveNetAssetOutcome(unknown, misses)),
    ])
    expect(answers.map((answer) => answer.outcome).sort()).toEqual(['claimed-elsewhere', 'no-candidate'])
    expect(answers.every((answer) => answer.url === undefined)).toBe(true)
    expect(calls.net).toBe(1)
    expect(await runApp(resolveNetAssetOutcome(unknown, misses))).toEqual({ outcome: 'claimed-elsewhere' })
    expect(calls.net).toBe(1)

    await pool.query(`UPDATE net_asset_vocabulary SET match_attempted_at = now() - interval '7 hours'`)
    expect(await runApp(resolveNetAsset(unknown, misses))).toBe(undefined)
    expect(calls.net).toBe(2)
    expect(await vocabulary()).toMatchObject([{ source_key: 'dead0000dead0000', cdn_path: null, seen_count: 4 }])
  })

  it('tells a picture that matches none of its close assets from one it cannot read', async () => {
    const { value } = await resolver()
    // close to 777 and 778 in the index, but the hosted copies are other pictures: compared, none the same
    const otherHosted: NetAssetResolver<never> = {
      ...value,
      loadHostedAsset: () => Effect.promise(async () => new Uint8Array(await syntheticIcon(5))),
    }
    expect(await runApp(resolveNetAssetOutcome(icon, otherHosted))).toEqual({ outcome: 'no-match' })
    const [row] = (
      await pool.query(`SELECT match_attempted_at > now() - interval '1 minute' AS kept FROM net_asset_vocabulary`)
    ).rows
    expect(row.kept).toBe(true)
  })

  it.each([
    [
      'the NET image cannot be read',
      'error',
      {
        loadNetImage: () =>
          Effect.fail(new NetRequestError({ operation: 'fetch maimai NET image', cause: new Error('503') })),
      },
    ],
    ['the NET image is not a picture', 'error', { loadNetImage: () => Effect.succeed(new Uint8Array()) }],
    ['a hosted asset read times out', 'timeout', { loadHostedAsset: () => Effect.succeed('timeout' as const) }],
    [
      'a hosted asset cannot be read',
      'error',
      { loadHostedAsset: () => Effect.sync((): Uint8Array | undefined => undefined) },
    ],
  ] as const)('tries again 2 minutes later, not 6 hours, when %s', async (_, outcome, override) => {
    const { value } = await resolver()
    const failing = { ...value, ...override } as NetAssetResolver<never>
    expect(await runApp(resolveNetAssetOutcome(icon, failing))).toEqual({ outcome })
    // within the 2 minutes: another import leaves it alone
    expect(await runApp(resolveNetAssetOutcome(icon, value))).toEqual({ outcome: 'claimed-elsewhere' })
    const [row] = (
      await pool.query(
        `SELECT match_attempted_at BETWEEN now() - interval '6 hours' + interval '1 minute'
             AND now() - interval '6 hours' + interval '3 minutes' AS soon FROM net_asset_vocabulary`,
      )
    ).rows
    expect(row.soon).toBe(true)
    // 2 minutes on, the next import matches it
    await pool.query(`UPDATE net_asset_vocabulary SET match_attempted_at = match_attempted_at - interval '3 minutes'`)
    expect(await runApp(resolveNetAssetOutcome(icon, value))).toEqual({
      outcome: 'matched',
      url: 'https://shama.dxrating.net/assetbundle/icon/ui_icon_000777.png',
    })
    expect(await runApp(resolveNetAssetOutcome(icon, value))).toEqual({
      outcome: 'cached',
      url: 'https://shama.dxrating.net/assetbundle/icon/ui_icon_000777.png',
    })
  })

  it('hands the attempt back when an import gives up mid-match, so the next import tries at once', async () => {
    const { value, calls } = await resolver()
    const slow: NetAssetResolver<never> = { ...value, loadNetImage: () => Effect.never }
    const gaveUp = await runApp(
      resolveNetAsset(icon, slow).pipe(Effect.timeoutOrElse({ duration: '200 millis', orElse: () => Effect.void })),
    )
    expect(gaveUp).toBe(undefined)
    expect(await vocabulary()).toMatchObject([{ source_key: icon.sourceKey, cdn_path: null }])
    expect((await pool.query(`SELECT match_attempted_at FROM net_asset_vocabulary`)).rows[0].match_attempted_at).toBe(
      null,
    )

    expect(await runApp(resolveNetAsset(icon, value))).toBe(
      'https://shama.dxrating.net/assetbundle/icon/ui_icon_000777.png',
    )
    expect(calls.net).toBe(1)
  })

  it('hands the attempt back when the import is interrupted after any step', async () => {
    const { value } = await resolver()
    const steps = await interruptAfterEachStep({
      program: () => resolveNetAssetOutcome(icon, value),
      reset: async () => {
        await pool.query('DELETE FROM net_asset_vocabulary')
      },
      released: async (step) => {
        const { rowCount } = await pool.query(
          `SELECT 1 FROM net_asset_vocabulary WHERE cdn_path IS NULL AND match_attempted_at IS NOT NULL`,
        )
        expect(rowCount, `claim still held after interruption at step ${step}`).toBe(0)
      },
    })
    // the sighting, the claim, the match
    expect(steps).toBe(3)
  })

  it('keeps a resolution the operator recorded while an import was matching', async () => {
    const { value } = await resolver()
    const racing: NetAssetResolver<never> = {
      ...value,
      loadNetImage: (asset) =>
        Effect.promise(() =>
          pool.query(
            `UPDATE net_asset_vocabulary SET cdn_path = 'assetbundle/net-icon/' || id || '.png', resolved_by = 'manual',
               resolved_at = now() WHERE source_key = $1`,
            [asset.sourceKey],
          ),
        ).pipe(Effect.andThen(value.loadNetImage(asset))),
    }
    const url = await runApp(resolveNetAsset(icon, racing))
    const [row] = await vocabulary()
    expect(url).toBe(`https://shama.dxrating.net/assetbundle/net-icon/${row!.id}.png`)
    expect(row!.resolved_by).toBe('manual')
  })

  it('refuses rows the schema does not allow', async () => {
    const insert = (values: { id: string; kind: string; key: string; url: string; cdnPath?: string; by?: string }) =>
      pool.query(
        `INSERT INTO net_asset_vocabulary (id, kind, source_key, source_url, cdn_path, resolved_by, resolved_at)
         VALUES ($1, $2, $3, $4, $5::text, $6::text, CASE WHEN $5::text IS NULL THEN NULL ELSE now() END)`,
        [values.id, values.kind, values.key, values.url, values.cdnPath ?? null, values.by ?? null],
      )
    const valid = {
      id: 'dpa_0123456789abcdef',
      kind: 'icon',
      key: 'abc',
      url: 'https://maimaidx.jp/maimai-mobile/img/Icon/abc.png',
    }
    await expect(insert({ ...valid, url: 'https://example.com/maimai-mobile/img/Icon/abc.png' })).rejects.toThrow()
    await expect(insert({ ...valid, id: 'ui_icon_000101' })).rejects.toThrow()
    await expect(insert({ ...valid, kind: 'frame' })).rejects.toThrow()
    await expect(insert({ ...valid, cdnPath: '../../etc/passwd.png', by: 'manual' })).rejects.toThrow()
    await expect(insert({ ...valid, cdnPath: 'assetbundle/icon/ui_icon_000101.png' })).rejects.toThrow()
    await insert(valid)
    await expect(insert({ ...valid, id: 'dpa_fedcba9876543210' })).rejects.toThrow(/net_asset_vocabulary_source_key/)
  })
})

describe('NET player profile report (telemetry)', () => {
  const iconRef: NetAssetReference = {
    kind: 'icon',
    sourceKey: 'beef0000beef0000',
    sourceUrl: 'https://maimaidx-eng.com/maimai-mobile/img/Icon/beef0000beef0000.png',
  }

  const setup = async () => {
    const hosted = await syntheticIcon(77)
    const resolver: NetAssetResolver<never> = {
      index: decodeNetAssetIndex({
        source: 'synthetic export',
        icon: packIndexEntries('icon', [[777, await fingerprint(hosted, 'icon')]]),
        plate: '',
      }),
      loadNetImage: () => Effect.promise(async () => new Uint8Array(await asServedByNet(hosted))),
      loadHostedAsset: () => Effect.succeed(new Uint8Array(hosted)),
    }
    const source = (pages: Effect.Effect<NetPlayerProfile>): PlayerProfileSource<never> => ({
      pages,
      fetchImageEffect: resolver.loadNetImage,
    })
    return { resolver, source }
  }

  it('says whether the page showed a name, title and icon, and what became of the icon', async () => {
    const { resolver, source } = await setup()
    const page = Effect.succeed({ name: 'ＳＹＮＴＨ☆', title: { text: 'シンセティック' }, icon: iconRef })
    const first = await runApp(playerProfileWithReportEffect(source(page), resolver))
    expect(first).toEqual({
      profile: {
        name: 'ＳＹＮＴＨ☆',
        title: { text: 'シンセティック' },
        iconUrl: 'https://shama.dxrating.net/assetbundle/icon/ui_icon_000777.png',
      },
      report: { page: 'read', name: true, title: true, icon: 'matched', plate: 'not-seen', index: 'synthetic export' },
    })
    expect((await runApp(playerProfileWithReportEffect(source(page), resolver))).report.icon).toBe('cached')
    // nothing on the page
    expect(await runApp(playerProfileWithReportEffect(source(Effect.succeed({})), resolver))).toEqual({
      report: {
        page: 'empty',
        name: false,
        title: false,
        icon: 'not-seen',
        plate: 'not-seen',
        index: 'synthetic export',
      },
    })
  })

  it('reports a database error at warning level and still answers the name', async () => {
    const { resolver, source } = await setup()
    captureException.mockClear()
    await pool.query('ALTER TABLE net_asset_vocabulary RENAME TO net_asset_vocabulary_hidden')
    try {
      const result = await runApp(
        playerProfileWithReportEffect(source(Effect.succeed({ name: 'ＳＹＮＴＨ☆', icon: iconRef })), resolver),
      )
      expect(result).toEqual({
        profile: { name: 'ＳＹＮＴＨ☆' },
        report: { page: 'read', name: true, title: false, icon: 'error', plate: 'not-seen', index: 'synthetic export' },
      })
    } finally {
      await pool.query('ALTER TABLE net_asset_vocabulary_hidden RENAME TO net_asset_vocabulary')
    }
    expect(captureException).toHaveBeenCalledTimes(1)
    expect(captureException.mock.calls[0]![1]).toMatchObject({
      level: 'warning',
      tags: { component: 'net-assets', 'net_asset.kind': 'icon' },
    })
  })

  it('reports a picture step that ran out of time as a timeout, and hands the attempt back', async () => {
    const { resolver, source } = await setup()
    const slow: NetAssetResolver<never> = { ...resolver, loadNetImage: () => Effect.never }
    const result = await runApp(playerProfileWithReportEffect(source(Effect.succeed({ icon: iconRef })), slow))
    expect(result.report).toMatchObject({ page: 'read', icon: 'timeout' })
    expect((await pool.query(`SELECT match_attempted_at FROM net_asset_vocabulary`)).rows).toEqual([
      { match_attempted_at: null },
    ])
  }, 15_000)
})
// The NET asset vocabulary (meta#88) on the real database: a NET file name gets our own id, is matched with a
// synthetic index and synthetic pictures (no game art), and is tried again at most every 6 hours.
import { Effect } from 'effect'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db/index'
import type { NetAssetReference } from '../lib/functions/parsePlayerProfile'
import { runApp } from '../runtime'
import { assetPath, decodeNetAssetIndex, packIndexEntries } from '../services/net-assets/asset-index'
import { fingerprint } from '../services/net-assets/fingerprint'
import { resolveNetAsset, type NetAssetResolver } from '../services/net-assets/vocabulary'
import { asServedByNet, syntheticIcon } from './net-profile-fixtures'
import { setupTestServer, teardownTestServer } from './setup'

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

  it('tries an unknown file name once per 6 hours, and two imports never both try', async () => {
    const { value, calls } = await resolver()
    const unknown: NetAssetReference = {
      ...icon,
      sourceKey: 'dead0000dead0000',
      sourceUrl: 'https://maimaidx.jp/maimai-mobile/img/Icon/dead0000dead0000.png',
    }
    const misses: NetAssetResolver<never> = {
      ...value,
      loadNetImage: () =>
        Effect.sync(() => {
          calls.net++
          return new Uint8Array()
        }),
    }
    const answers = await Promise.all([
      runApp(resolveNetAsset(unknown, misses)),
      runApp(resolveNetAsset(unknown, misses)),
    ])
    expect(answers).toEqual([undefined, undefined])
    expect(calls.net).toBe(1)
    expect(await runApp(resolveNetAsset(unknown, misses))).toBe(undefined)
    expect(calls.net).toBe(1)

    await pool.query(`UPDATE net_asset_vocabulary SET match_attempted_at = now() - interval '7 hours'`)
    expect(await runApp(resolveNetAsset(unknown, misses))).toBe(undefined)
    expect(calls.net).toBe(2)
    expect(await vocabulary()).toMatchObject([{ source_key: 'dead0000dead0000', cdn_path: null, seen_count: 4 }])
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
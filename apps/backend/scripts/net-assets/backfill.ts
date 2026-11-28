// Resolves the maimai NET icons and nameplates that no import could match (meta#88). Run locally by an operator with
// rclone set up for the bucket; the backend has no bucket credentials.
//
//   DATABASE_URL=... pnpm --filter @gekichumai/backend net-assets:backfill [--dry-run] [--no-upload]
//     [--remote galvinr2:dxrating-assets] [--export <SDEZ export dir>] [--limit 100]
//
// For each unresolved row (oldest first): fetch the public NET image, match it with the hosted assets (read from
// --export when given, else the CDN), else upload it as assetbundle/net-<kind>/<id>.png with
// `rclone copyto --ignore-existing` and check the CDN serves it. Only the dxrating-assets bucket is accepted.
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { parseArgs } from 'node:util'
import { Effect } from 'effect'
import pg from 'pg'
import { shippedNetAssetIndex } from '../../src/services/net-assets/asset-index'
import { assertAssetsRemote, backfillNetAssets, type UnresolvedNetAsset } from '../../src/services/net-assets/backfill'
import { NET_ASSET_CDN_ORIGIN } from '../../src/services/net-assets/vocabulary'

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    'no-upload': { type: 'boolean', default: false },
    remote: { type: 'string', default: 'galvinr2:dxrating-assets' },
    export: { type: 'string' },
    limit: { type: 'string', default: '100' },
  },
})
const remote = assertAssetsRemote(values.remote)
const limit = Number(values.limit)
if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit must be a positive integer')
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')

const run = promisify(execFile)
const read = async (url: string) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}
const readOptional = (url: string) => read(url).catch(() => undefined)

/** assetbundle/icon/ui_icon_000101.png -> <export>/icon/UI_Icon_000101.png */
const exportFile = (assetPath: string) => {
  const match = /^assetbundle\/(icon|nameplate)\/ui_(icon|plate)_(\d{6})\.png$/.exec(assetPath)
  if (!match || !values.export) return undefined
  const name = match[2] === 'icon' ? `UI_Icon_${match[3]}.png` : `UI_Plate_${match[3]}.png`
  return path.join(values.export, match[1]!, name)
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
const scratch = mkdtempSync(path.join(tmpdir(), 'dxrating-net-assets-'))
try {
  const { rows } = await pool.query<{ id: string; kind: 'icon' | 'plate'; source_url: string }>(
    `SELECT id, kind, source_url FROM net_asset_vocabulary WHERE cdn_path IS NULL ORDER BY first_seen_at LIMIT $1`,
    [limit],
  )
  const unresolved: UnresolvedNetAsset[] = rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    sourceUrl: row.source_url,
  }))
  console.log(`${unresolved.length} unresolved${values['dry-run'] ? ' (dry run)' : ''}`)

  const outcomes = await Effect.runPromise(
    backfillNetAssets(
      unresolved,
      {
        index: shippedNetAssetIndex(),
        fetchNetImage: read,
        loadHostedAsset: async (assetPath) => {
          const file = exportFile(assetPath)
          if (file) {
            try {
              return new Uint8Array(readFileSync(file))
            } catch {
              // not in the export: try the CDN
            }
          }
          return readOptional(`${NET_ASSET_CDN_ORIGIN}/${assetPath}`)
        },
        upload: async (bytes, assetPath) => {
          const file = path.join(scratch, path.basename(assetPath))
          writeFileSync(file, bytes)
          await run('rclone', ['copyto', '--ignore-existing', file, `${remote}/${assetPath}`])
        },
        readCdn: (assetPath) => readOptional(`${NET_ASSET_CDN_ORIGIN}/${assetPath}`),
        recordResolution: async (id, cdnPath, resolvedBy) => {
          const result = await pool.query(
            `UPDATE net_asset_vocabulary SET cdn_path = $2, resolved_by = $3, resolved_at = now()
           WHERE id = $1 AND cdn_path IS NULL`,
            [id, cdnPath, resolvedBy],
          )
          return result.rowCount === 1
        },
        log: (line) => console.log(line),
      },
      { dryRun: values['dry-run'], upload: !values['no-upload'] },
    ),
  )
  const counts = outcomes.reduce<Record<string, number>>((total, { outcome }) => {
    total[outcome] = (total[outcome] ?? 0) + 1
    return total
  }, {})
  for (const outcome of outcomes) if (outcome.outcome === 'failed') console.error(`${outcome.id}: ${outcome.reason}`)
  console.log(JSON.stringify(counts))
} finally {
  rmSync(scratch, { recursive: true, force: true })
  await pool.end()
}
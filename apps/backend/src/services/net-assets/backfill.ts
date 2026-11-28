/**
 * The operator's backfill of the NET asset vocabulary (meta#88), run locally by `scripts/net-assets/backfill.ts`:
 * every file name no import could resolve is fetched from maimai NET (a public URL) and published to the
 * `dxrating-assets` bucket under our own id (`assetbundle/net-<kind>/<id>.png`): the hosted asset it matches, else the
 * NET image itself. A row an import resolved to a hosted game asset (`assetbundle/icon/ui_icon_NNNNNN.png`) is
 * promoted the same way, so in the end no answered URL carries a game id. Uploads never overwrite
 * (`rclone copyto --ignore-existing`), and a row only points at an upload once the CDN serves exactly those bytes. The
 * backend itself holds no bucket credentials.
 */
import { Data, Effect, Result } from 'effect'
import sharp from 'sharp'
import type { NetAssetKind } from '../../lib/functions/parsePlayerProfile'
import type { NetAssetIndex } from './asset-index'
import { matchNetImage } from './match'
import { uploadedNetAssetPath } from './vocabulary'

/** The only bucket the backfill writes to */
export const ASSETS_BUCKET = 'dxrating-assets'

/** An rclone remote that names the assets bucket at its root, e.g. `galvinr2:dxrating-assets` */
export function assertAssetsRemote(remote: string): string {
  const match = /^([A-Za-z0-9_-]+):([^/]+)\/?$/.exec(remote)
  if (!match || match[2] !== ASSETS_BUCKET) {
    throw new Error(`refusing to upload to ${remote}: only <remote>:${ASSETS_BUCKET} is allowed`)
  }
  return `${match[1]}:${ASSETS_BUCKET}`
}

export interface UnresolvedNetAsset {
  readonly id: string
  readonly kind: NetAssetKind
  readonly sourceUrl: string
}

export interface BackfillDependencies {
  readonly index: NetAssetIndex
  readonly fetchNetImage: (url: string) => Promise<Uint8Array>
  /** A hosted asset at full size (the local export, else the CDN), or undefined */
  readonly loadHostedAsset: (path: string) => Promise<Uint8Array | undefined>
  /** Copies bytes to the bucket at `path` without overwriting an existing object */
  readonly upload: (bytes: Uint8Array, path: string) => Promise<void>
  /** The bytes the CDN serves at `path`, or undefined */
  readonly readCdn: (path: string) => Promise<Uint8Array | undefined>
  /** Resolves a row that is still unresolved; false when someone resolved it first */
  readonly recordResolution: (
    id: string,
    cdnPath: string,
    resolvedBy: 'operator_match' | 'operator_upload',
  ) => Promise<boolean>
  /** Moves a resolved row from `from` to `to`; false when its path is no longer `from` */
  readonly recordPromotion: (id: string, from: string, to: string) => Promise<boolean>
  readonly log?: (line: string) => void
}

export interface BackfillOptions {
  readonly dryRun?: boolean
  /**
   * false: no bucket writes. A match points the row at the game asset (promoted by a later run with uploads), and what
   * matches nothing is left for later.
   */
  readonly upload?: boolean
}

export type BackfillOutcome =
  | { readonly id: string; readonly outcome: 'matched' | 'uploaded' | 'promoted'; readonly cdnPath: string }
  | { readonly id: string; readonly outcome: 'unmatched' | 'raced' }
  | { readonly id: string; readonly outcome: 'failed'; readonly reason: string }

/** The largest picture we accept from maimai NET; icons are 128 px and nameplates 720 × 116 */
const MAX_DIMENSION = 2048

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, index) => byte === b[index])

/** A step of the backfill that failed: the NET image, the upload, the CDN check or the database */
export class NetAssetBackfillError extends Data.TaggedError('NetAssetBackfillError')<{ readonly cause: unknown }> {
  get message() {
    return this.cause instanceof Error ? this.cause.message : String(this.cause)
  }
}

const reasonOf = (error: NetAssetBackfillError) => error.message

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new NetAssetBackfillError({ cause }) })

/** Whether a bucket path is one of ours (`assetbundle/net-<kind>/<id>.png`), which carries no game id */
export const isOwnNetAssetPath = (path: string) => /^assetbundle\/net-(icon|plate)\/dpa_[a-z0-9]{16}\.png$/.test(path)

/** Uploads `bytes` to `path` without overwriting, and checks the CDN serves exactly them */
const publish = (dependencies: BackfillDependencies, bytes: Uint8Array, path: string) =>
  attempt(async () => {
    await dependencies.upload(bytes, path)
    const served = await dependencies.readCdn(path)
    if (!served || !sameBytes(served, bytes)) {
      throw new Error(`the CDN does not serve the uploaded image at ${path}`)
    }
  })

/** One row: never fails, its outcome says what happened */
export const backfillNetAsset = (
  row: UnresolvedNetAsset,
  dependencies: BackfillDependencies,
  options: BackfillOptions = {},
): Effect.Effect<BackfillOutcome> =>
  Effect.gen(function* () {
    const log = dependencies.log ?? (() => {})
    const image = yield* attempt(async () => {
      const bytes = await dependencies.fetchNetImage(row.sourceUrl)
      const metadata = await sharp(bytes).metadata()
      if (metadata.format !== 'png' || !metadata.width || !metadata.height) throw new Error('not a PNG image')
      if (metadata.width > MAX_DIMENSION || metadata.height > MAX_DIMENSION) throw new Error('image too large')
      return bytes
    }).pipe(Effect.result)
    if (Result.isFailure(image)) {
      return { id: row.id, outcome: 'failed', reason: `NET image: ${reasonOf(image.failure)}` } as const
    }

    const match = yield* matchNetImage(dependencies.index, row.kind, image.success, (path) =>
      Effect.promise(() => dependencies.loadHostedAsset(path).catch(() => undefined)),
    ).pipe(Effect.orElseSucceed(() => undefined))
    const record = (cdnPath: string, resolvedBy: 'operator_match' | 'operator_upload') =>
      attempt(() => dependencies.recordResolution(row.id, cdnPath, resolvedBy)).pipe(
        Effect.map(
          (recorded): BackfillOutcome =>
            recorded
              ? { id: row.id, outcome: resolvedBy === 'operator_match' ? 'matched' : 'uploaded', cdnPath }
              : { id: row.id, outcome: 'raced' },
        ),
        Effect.catch((error) =>
          Effect.succeed<BackfillOutcome>({ id: row.id, outcome: 'failed', reason: `record: ${reasonOf(error)}` }),
        ),
      )

    const path = uploadedNetAssetPath(row.kind, row.id)
    if (match && options.upload === false) {
      // no bucket writes: the row points at the game asset until a run with uploads promotes it
      log(`${row.id} ${row.kind}: matches ${match.path}`)
      if (options.dryRun) return { id: row.id, outcome: 'matched', cdnPath: match.path } as const
      return yield* record(match.path, 'operator_match')
    }
    if (match) {
      log(`${row.id} ${row.kind}: matches ${match.path}, publishing it as ${path}`)
      if (options.dryRun) return { id: row.id, outcome: 'matched', cdnPath: path } as const
      // the hosted asset under our own id, so the answered URL never carries the game's number
      const copied = yield* attempt(async () => {
        const hosted = await dependencies.loadHostedAsset(match.path)
        if (!hosted) throw new Error(`cannot read ${match.path}`)
        return hosted
      }).pipe(
        Effect.flatMap((hosted) => publish(dependencies, hosted, path)),
        Effect.result,
      )
      if (Result.isFailure(copied)) {
        return { id: row.id, outcome: 'failed', reason: `upload: ${reasonOf(copied.failure)}` } as const
      }
      return yield* record(path, 'operator_match')
    }
    if (options.upload === false) {
      log(`${row.id} ${row.kind}: matches nothing hosted`)
      return { id: row.id, outcome: 'unmatched' } as const
    }

    log(`${row.id} ${row.kind}: matches nothing hosted, uploading as ${path}`)
    if (options.dryRun) return { id: row.id, outcome: 'uploaded', cdnPath: path } as const
    const uploaded = yield* publish(dependencies, image.success, path).pipe(Effect.result)
    if (Result.isFailure(uploaded)) {
      return { id: row.id, outcome: 'failed', reason: `upload: ${reasonOf(uploaded.failure)}` } as const
    }
    return yield* record(path, 'operator_upload')
  })

export interface ResolvedNetAsset {
  readonly id: string
  readonly kind: NetAssetKind
  /** A hosted game asset, e.g. `assetbundle/icon/ui_icon_000101.png` */
  readonly cdnPath: string
}

/**
 * One row an import resolved to a hosted game asset: the same bytes are published under our own id and the row moves
 * there. Never fails; its outcome says what happened. The game asset itself is left untouched.
 */
export const promoteNetAsset = (
  row: ResolvedNetAsset,
  dependencies: BackfillDependencies,
  options: Pick<BackfillOptions, 'dryRun'> = {},
): Effect.Effect<BackfillOutcome> =>
  Effect.gen(function* () {
    const path = uploadedNetAssetPath(row.kind, row.id)
    if (isOwnNetAssetPath(row.cdnPath)) return { id: row.id, outcome: 'promoted', cdnPath: row.cdnPath } as const
    dependencies.log?.(`${row.id} ${row.kind}: ${row.cdnPath} -> ${path}`)
    if (options.dryRun) return { id: row.id, outcome: 'promoted', cdnPath: path } as const
    const promoted = yield* attempt(async () => {
      const hosted = await dependencies.loadHostedAsset(row.cdnPath)
      if (!hosted) throw new Error(`cannot read ${row.cdnPath}`)
      return hosted
    }).pipe(
      Effect.flatMap((hosted) => publish(dependencies, hosted, path)),
      Effect.flatMap(() => attempt(() => dependencies.recordPromotion(row.id, row.cdnPath, path))),
      Effect.result,
    )
    if (Result.isFailure(promoted)) {
      return { id: row.id, outcome: 'failed', reason: `promote: ${reasonOf(promoted.failure)}` } as const
    }
    return promoted.success
      ? ({ id: row.id, outcome: 'promoted', cdnPath: path } as const)
      : ({ id: row.id, outcome: 'raced' } as const)
  })

/** Promotes the rows one after another */
export const promoteNetAssets = (
  rows: readonly ResolvedNetAsset[],
  dependencies: BackfillDependencies,
  options: Pick<BackfillOptions, 'dryRun'> = {},
) => Effect.forEach(rows, (row) => promoteNetAsset(row, dependencies, options), { concurrency: 1 })

/** Backfills the rows one after another (gentle on maimai NET), and answers each row's outcome */
export const backfillNetAssets = (
  rows: readonly UnresolvedNetAsset[],
  dependencies: BackfillDependencies,
  options: BackfillOptions = {},
) => Effect.forEach(rows, (row) => backfillNetAsset(row, dependencies, options), { concurrency: 1 })
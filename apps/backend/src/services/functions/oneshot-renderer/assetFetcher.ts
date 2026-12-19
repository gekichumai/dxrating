import { createAssetLoader } from '@gekichumai/oneshot-renderer'
import { Effect, Data } from 'effect'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { currentEnvironment } from '../../../config'
import { reportFailure } from '../../../lib/functions/sentry'
import { runApp } from '../../../runtime'

export class RendererAssetError extends Data.TaggedError('RendererAssetError')<{
  readonly operation: string
  readonly cause: unknown
}> {
  get message() {
    return this.cause instanceof Error ? this.cause.message : this.operation + ' failed'
  }
}

export const getAssetSourceKey = () => {
  const environment = currentEnvironment()
  return JSON.stringify({
    baseDir: environment.ASSETS_BASE_DIR,
    cacheDir: environment.ASSETS_LOCAL_CACHE_DIR || path.join(os.tmpdir(), 'dxrating-assets'),
    remoteUrl: environment.ASSETS_REMOTE_URL || 'https://shama.dxrating.net',
  })
}

let source: string | undefined
let loader: ReturnType<typeof createAssetLoader> | undefined
let fallbackImageBuffer: Buffer | undefined

const fallbackImage = Effect.gen(function* () {
  if (fallbackImageBuffer) return fallbackImageBuffer
  const buffer = yield* Effect.tryPromise({
    try: () =>
      sharp({
        create: { width: 1, height: 1, channels: 4, background: { r: 128, g: 128, b: 128, alpha: 1 } },
      })
        .png()
        .toBuffer(),
    catch: (cause) => new RendererAssetError({ operation: 'create fallback image', cause }),
  })
  fallbackImageBuffer = buffer
  return buffer
})

export const fetchAssetEffect = (relativePath: string) =>
  Effect.suspend(() => {
    const currentSource = getAssetSourceKey()
    if (!loader || source !== currentSource) {
      source = currentSource
      loader = createAssetLoader({
        ...JSON.parse(currentSource),
        onCacheError: (error, path) => reportFailure(error, { extra: { relativePath: path } }),
      })
    }
    const load = loader
    // The shared renderer's asset adapter owns filesystem/HTTP caching and its timeout.
    return Effect.tryPromise({
      try: () => load(relativePath),
      catch: (cause) => new RendererAssetError({ operation: 'load renderer asset', cause }),
    })
  })

export const fetchImageAssetEffect = (relativePath: string) =>
  fetchAssetEffect(relativePath).pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        yield* Effect.sync(() => {
          console.warn(`Image asset not found, using gray fallback: ${relativePath}`)
          reportFailure(error.cause, { level: 'warning', extra: { relativePath } })
        })
        return yield* fallbackImage
      }),
    ),
  )

// The shared renderer package accepts Promise loaders at its integration boundary.
export const fetchAsset = (relativePath: string): Promise<Buffer> => runApp(fetchAssetEffect(relativePath))
export const fetchImageAsset = (relativePath: string): Promise<Buffer> => runApp(fetchImageAssetEffect(relativePath))
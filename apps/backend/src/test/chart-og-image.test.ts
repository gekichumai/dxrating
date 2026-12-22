import { createHash } from 'node:crypto'
import { Effect, Fiber } from 'effect'
import { Hono, type Handler } from 'hono'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { app } from '../app'
import type { PublishedSong } from '../services/mcp/catalog'
import { publishedCatalog, UMIYURI, UMIYURI_UTAGE } from '../services/mcp/test-fixture'
import {
  ChartOgBusyError,
  formatInternalLevelLabelParts,
  makeOgRenderGate,
  OG_RENDER_BUSY_RETRY_AFTER_SECONDS,
  OG_RENDER_CONCURRENCY,
  OG_RENDER_MAX_WAITING,
  renderChartOgImageOutputEffect,
  type ChartOgSongLookup,
  type RenderChartOgImage,
  getTitleLayout,
  layoutFacts,
  resolveChartOgImageData,
  resolveChartOgImageDataEffect,
  resolveOgLocale,
  resolveSongOgImageData,
} from '../services/functions/chart-og-image/index'
import { getHeroSuffixOffsets } from '../services/functions/chart-og-image/card'
import { baselineInsets, hasMeasuredInk, layoutInk } from '../services/functions/chart-og-image/optical-text'
import { setupTestServer, teardownTestServer } from './setup'

// The endpoint tests cover routing, catalog lookup and response headers without the network. The real renderer needs
// the fonts from the asset server, whose cold downloads made these tests time out in CI; chart-og-image-render.test.ts
// renders for real when ASSETS_BASE_DIR points at a local copy of the assets.
vi.mock('../services/functions/oneshot-renderer/assetFetcher', async (original) => {
  const { Effect } = await import('effect')
  const { default: sharp } = await import('sharp')
  const actual = await original<typeof import('../services/functions/oneshot-renderer/assetFetcher')>()
  const image = (format: 'jpeg' | 'png') =>
    sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 40, g: 120, b: 200 } } })
      .toFormat(format)
      .toBuffer()
  return {
    ...actual,
    fetchAssetEffect: (relativePath: string) =>
      relativePath.startsWith('/fonts/')
        ? Effect.succeed(Buffer.from(`stub font ${relativePath}`))
        : Effect.promise(() => image(relativePath.endsWith('.png') ? 'png' : 'jpeg')),
  }
})

// Renders the stand-in renderer started, and what its renders wait on before they finish (resolved unless a test holds
// them)
const nativeRenderer = vi.hoisted(() => ({ started: 0, hold: Promise.resolve() }))

// Stands in for the native renderer, which cannot load the stub fonts: a solid PNG whose colour follows the card's
// props, so the same inputs give the same image and another language gives another one.
vi.mock('@takumi-rs/image-response', async () => {
  const { createHash } = await import('node:crypto')
  const { default: sharp } = await import('sharp')
  return {
    ImageResponse: class {
      readonly ready: Promise<void>
      constructor(
        private readonly element: { props: unknown },
        private readonly options: { width: number; height: number },
      ) {
        nativeRenderer.started++
        this.ready = nativeRenderer.hold
      }
      async arrayBuffer() {
        const [r, g, b] = createHash('sha256').update(JSON.stringify(this.element.props)).digest()
        const png = await sharp({
          create: { width: this.options.width, height: this.options.height, channels: 3, background: { r, g, b } },
        })
          .png()
          .toBuffer()
        return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength)
      }
    },
  }
})

const song = publishedCatalog.songs.find((candidate) => candidate.id === UMIYURI)!
const sheet = song.sheets.find((candidate) => candidate.type === 'std' && candidate.difficulty === 'master')!
const utageSong = publishedCatalog.songs.find((candidate) => candidate.id === UMIYURI_UTAGE)!
const utageSheet = utageSong.sheets[0]!
const LEGACY_SONG_ID = 'ウミユリ海底譚'

// Answers the public ID and one legacy ID of the fixture song, as the catalog identities of the backend do
const lookupSong = (songId: string) =>
  Effect.succeed<PublishedSong | null>(
    songId === song.id || songId === LEGACY_SONG_ID
      ? song
      : (publishedCatalog.songs.find((candidate) => candidate.id === songId) ?? null),
  )

// The tables of the producer the catalog loader reads (see services/dxdata.ts)
const createPublishedCatalog = async (pool: pg.Pool, body: string) => {
  await pool.query(`
    CREATE SCHEMA dxdata;
    CREATE TABLE dxdata.catalog_build_runs (
      id BIGINT PRIMARY KEY,
      status TEXT NOT NULL,
      api_schema_version INTEGER NOT NULL
    );
    CREATE TABLE dxdata.catalog_publications (
      channel TEXT PRIMARY KEY,
      catalog_run_id BIGINT NOT NULL
    );
    CREATE TABLE dxdata.catalog_snapshots (
      catalog_run_id BIGINT PRIMARY KEY,
      api_schema_version INTEGER NOT NULL,
      body_sha256 TEXT NOT NULL,
      byte_length BIGINT NOT NULL,
      content_type TEXT NOT NULL,
      body_text TEXT NOT NULL
    );
  `)
  await pool.query(`INSERT INTO dxdata.catalog_build_runs (id, status, api_schema_version) VALUES (1, 'published', 1)`)
  await pool.query(`INSERT INTO dxdata.catalog_publications (channel, catalog_run_id) VALUES ('production-v1', 1)`)
  await pool.query(
    `
      INSERT INTO dxdata.catalog_snapshots (catalog_run_id, api_schema_version, body_sha256, byte_length, content_type, body_text)
      VALUES (1, 1, $1, $2, 'application/json', $3)
    `,
    [createHash('sha256').update(body).digest('hex'), Buffer.byteLength(body), body],
  )
}

describe('chart OG image endpoint', () => {
  let pool: pg.Pool

  beforeAll(async () => {
    await setupTestServer()
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
    await pool.query('DROP SCHEMA IF EXISTS dxdata CASCADE')
    await createPublishedCatalog(pool, JSON.stringify(publishedCatalog))
  })
  afterAll(async () => {
    await pool.query('DROP SCHEMA IF EXISTS dxdata CASCADE')
    await pool.end()
    await teardownTestServer()
  })

  it('serves chart images of public song IDs from the published catalog', async () => {
    const res = await app.request(`/api/v1/songs/${song.id}/${sheet.type}/${sheet.difficulty}/og-image`)

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toContain('public')
    expect(res.headers.get('content-disposition')).toBe(
      'inline; filename="chart-og.png"; filename*=utf-8\'\'chart-og.png',
    )
    expect(res.headers.get('etag')).toMatch(/^"sha256-[a-f0-9]{64}"$/)
    expect(res.headers.get('cache-tag')).toBe('og-image')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0)
  })

  it('renders the same chart image for the same inputs, and another one per language', async () => {
    const path = `/api/v1/songs/${song.id}/${sheet.type}/${sheet.difficulty}/og-image`
    const [english, again, japanese, unknown] = await Promise.all([
      app.request(path),
      app.request(path),
      app.request(`${path}?locale=ja`),
      app.request(`${path}?locale=xx`),
    ])

    expect(again.headers.get('etag')).toBe(english.headers.get('etag'))
    expect(japanese.headers.get('etag')).not.toBe(english.headers.get('etag'))
    expect(unknown.headers.get('etag')).toBe(english.headers.get('etag'))
  })

  it('serves song images, without a chart selected', async () => {
    const res = await app.request(`/api/v1/songs/${song.id}/og-image?locale=zh-Hans`)

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-disposition')).toBe(
      'inline; filename="song-og.png"; filename*=utf-8\'\'song-og.png',
    )
    expect(res.headers.get('cache-tag')).toBe('og-image')
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0)
  })

  it('answers 404 for a song image of a song the published catalog does not have', async () => {
    const res = await app.request('/api/v1/songs/dsng_zzzzzzzzzz/og-image')

    expect(res.status).toBe(404)
  })

  it('serves Utage chart images with custom difficulty labels', async () => {
    const res = await app.request(
      `/api/v1/songs/${utageSong.id}/${utageSheet.type}/${encodeURIComponent(utageSheet.difficulty)}/og-image`,
    )

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0)
  })

  it('answers 404 for a song the published catalog does not have', async () => {
    const res = await app.request(`/api/v1/songs/dsng_zzzzzzzzzz/${sheet.type}/${sheet.difficulty}/og-image`)

    expect(res.status).toBe(404)
  })

  it('answers 429 with Retry-After once every render slot and waiting place is taken, and serves the rest', async () => {
    let release!: () => void
    nativeRenderer.hold = new Promise((resolve) => (release = resolve))
    nativeRenderer.started = 0
    const capacity = OG_RENDER_CONCURRENCY + OG_RENDER_MAX_WAITING
    const settled: Response[] = []
    const requests = Array.from({ length: capacity + 3 }, (_, index) =>
      Promise.resolve(
        app.request(
          `/api/v1/songs/${song.id}/${sheet.type}/${sheet.difficulty}/og-image?locale=${index % 2 ? 'ja' : 'en'}`,
        ),
      ).then((res) => {
        settled.push(res)
        return res
      }),
    )
    try {
      // Only refused requests answer while the renders are held
      await vi.waitFor(() => {
        expect(settled).toHaveLength(3)
        expect(nativeRenderer.started).toBe(OG_RENDER_CONCURRENCY)
      })
      for (const refused of settled) {
        expect(refused.status).toBe(429)
        expect(refused.headers.get('retry-after')).toBe(String(OG_RENDER_BUSY_RETRY_AFTER_SECONDS))
        expect(refused.headers.get('cache-control')).toBeNull()
      }
    } finally {
      release()
      nativeRenderer.hold = Promise.resolve()
    }

    const responses = await Promise.all(requests)
    expect(responses.filter((res) => res.status === 200)).toHaveLength(capacity)
    expect(nativeRenderer.started).toBe(capacity)
    expect((await app.request(`/api/v1/songs/${song.id}/og-image`)).status).toBe(200)
  })

  it('keeps the internal chart image endpoint out of the OpenAPI spec', async () => {
    const res = await app.request('/spec.json')
    const spec = await res.json()

    expect(spec.paths).not.toHaveProperty('/songs/{songId}/{type}/{difficulty}/og-image')
    expect(spec.paths).not.toHaveProperty('/songs/{songId}/og-image')
  })
})

const createChartOgImageHandler =
  (lookupSong: ChartOgSongLookup, renderImage?: RenderChartOgImage): Handler =>
  (c) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const songId = c.req.param('songId')
        const type = c.req.param('type')
        const difficulty = c.req.param('difficulty')
        if (!songId || !type || !difficulty) return c.text('Chart not found', 404)
        const output = yield* renderChartOgImageOutputEffect(
          { songId, type, difficulty, locale: c.req.query('locale') },
          lookupSong,
          renderImage,
        )
        if (!output) return c.text('Chart not found', 404)
        return new Response(output.body, {
          headers: { ...output.headers, 'Content-Length': String(output.body.size) },
        })
      }),
      { signal: c.req.raw.signal },
    )

describe('chart OG image handler', () => {
  it('resolves chart data and returns a cacheable PNG response', async () => {
    const image = new Uint8Array([137, 80, 78, 71])
    const renderImage = vi.fn(async () => image)
    const app = new Hono()
    app.get('/og/:songId/:type/:difficulty', createChartOgImageHandler(lookupSong, renderImage))

    const res = await app.request(`/og/${song.id}/${sheet.type}/${sheet.difficulty}`)

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toContain('public')
    expect(res.headers.get('etag')).toBe('"sha256-0f4636c78f65d3639ece5a064b5ae753e3408614a14fb18ab4d7540d2c248543"')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await res.arrayBuffer()).toEqual(image.buffer)
    expect(renderImage).toHaveBeenCalledWith(
      expect.objectContaining({
        artist: song.artist,
        coverUrl: `https://shama.dxrating.net/images/cover/v3/${song.id}.jpg`,
        detailUrl: `https://dxrating.net/songs/${song.id}/${sheet.type}/${sheet.difficulty}`,
        difficulty: sheet.difficulty,
        levelLabel: `Lv ${sheet.internalLevelValue.toFixed(1)}`,
        level: sheet.level,
        noteDesigner: 'はっぴー',
        noteCounts: { tap: 648, hold: 21, slide: 76, touch: null, break: 14, total: 759 },
        songId: song.id,
        title: song.title,
        type: sheet.type,
        bpm: 120,
      }),
      'en',
    )
  })

  it('passes the page language on, and English for any other value', async () => {
    const renderImage = vi.fn(async () => new Uint8Array([1]))
    const app = new Hono()
    app.get('/og/:songId/:type/:difficulty', createChartOgImageHandler(lookupSong, renderImage))

    await app.request(`/og/${song.id}/${sheet.type}/${sheet.difficulty}?locale=zh-Hant`)
    await app.request(`/og/${song.id}/${sheet.type}/${sheet.difficulty}?locale=fr`)

    expect(renderImage).toHaveBeenNthCalledWith(1, expect.objectContaining({ songId: song.id }), 'zh-Hant')
    expect(renderImage).toHaveBeenNthCalledWith(2, expect.objectContaining({ songId: song.id }), 'en')
  })

  it('keeps serving legacy song IDs, also when crawlers encode them a second time', async () => {
    const renderImage = vi.fn(async () => new Uint8Array([1]))
    const app = new Hono()
    app.get('/og/:songId/:type/:difficulty', createChartOgImageHandler(lookupSong, renderImage))

    const once = await app.request(`/og/${encodeURIComponent(LEGACY_SONG_ID)}/${sheet.type}/${sheet.difficulty}`)
    const twice = await app.request(
      `/og/${encodeURIComponent(encodeURIComponent(LEGACY_SONG_ID))}/${sheet.type}/${sheet.difficulty}`,
    )

    expect(once.status).toBe(200)
    expect(twice.status).toBe(200)
    expect(renderImage).toHaveBeenCalledWith(expect.objectContaining({ songId: song.id }), 'en')
  })

  it('returns 404 without rendering when the chart does not exist', async () => {
    const renderImage = vi.fn(async () => new Uint8Array([1]))
    const app = new Hono()
    app.get('/og/:songId/:type/:difficulty', createChartOgImageHandler(lookupSong, renderImage))

    const missingSheet = await app.request(`/og/${song.id}/std/basic`)
    const missingSong = await app.request(`/og/${encodeURIComponent('no such song')}/std/master`)

    expect(missingSheet.status).toBe(404)
    expect(missingSong.status).toBe(404)
    expect(renderImage).not.toHaveBeenCalled()
  })
})

describe('OG render gate', () => {
  const heldRender = () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => (release = resolve))
    const state = { running: 0, peak: 0 }
    const render = Effect.promise(async () => {
      state.running++
      state.peak = Math.max(state.peak, state.running)
      await hold
      state.running--
      return 'rendered'
    })
    return { render, release, state }
  }
  const settle = (effect: Effect.Effect<string, ChartOgBusyError>, settled: unknown[]) =>
    Effect.runPromise(effect.pipe(Effect.catchTag('ChartOgBusyError', (error) => Effect.succeed(error)))).then(
      (result) => {
        settled.push(result)
        return result
      },
    )

  it('runs `concurrency` renders at once, lets `maxWaiting` wait, refuses the rest at once, then has room again', async () => {
    const gate = makeOgRenderGate(2, 1)
    const { render, release, state } = heldRender()
    const settled: unknown[] = []
    const runs = Array.from({ length: 5 }, () => settle(gate(render), settled))

    await vi.waitFor(() => expect(settled).toHaveLength(2))
    expect(settled.every((result) => result instanceof ChartOgBusyError)).toBe(true)
    expect(state.running).toBe(2)
    release()

    expect((await Promise.all(runs)).filter((result) => result === 'rendered')).toHaveLength(3)
    expect(state.peak).toBe(2)
    const again = heldRender()
    const afterwards: unknown[] = []
    const next = Array.from({ length: 4 }, () => settle(gate(again.render), afterwards))
    await vi.waitFor(() => expect(afterwards).toHaveLength(1))
    again.release()
    expect((await Promise.all(next)).filter((result) => result === 'rendered')).toHaveLength(3)
  })

  it('gives the place of a waiting request back when the request is interrupted', async () => {
    const gate = makeOgRenderGate(1, 1)
    const { render, release, state } = heldRender()
    const running = Effect.runFork(gate(render))
    await vi.waitFor(() => expect(state.running).toBe(1))
    const waiting = Effect.runFork(gate(render))
    // Full: one running, one waiting
    expect(await settle(gate(render), [])).toBeInstanceOf(ChartOgBusyError)
    await Effect.runPromise(Fiber.interrupt(waiting))

    const settled: unknown[] = []
    const runs = [settle(gate(render), settled), settle(gate(render), settled)]
    await vi.waitFor(() => expect(settled).toHaveLength(1))
    expect(settled[0]).toBeInstanceOf(ChartOgBusyError)
    release()

    expect(await Effect.runPromise(Fiber.join(running))).toBe('rendered')
    expect((await Promise.all(runs)).filter((result) => result === 'rendered')).toHaveLength(1)
  })
})

describe('chart OG image data resolution', () => {
  it('supports Utage charts with custom difficulty labels', () => {
    const data = resolveChartOgImageData(utageSong, utageSheet.type, utageSheet.difficulty)

    expect(data).toMatchObject({
      detailUrl: `https://dxrating.net/songs/${utageSong.id}/utage/${encodeURIComponent('【習】')}`,
      difficulty: '【習】',
      difficultyLabel: '【習】',
      level: '12+?',
      levelLabel: 'Lv 12.7',
      songId: utageSong.id,
      title: '[習]ウミユリ海底譚',
      type: 'utage',
      noteDesigner: null,
    })
  })

  it('decodes a double-encoded Utage difficulty', async () => {
    const data = await Effect.runPromise(
      resolveChartOgImageDataEffect(
        { songId: utageSong.id, type: 'utage', difficulty: encodeURIComponent('【習】') },
        lookupSong,
      ),
    )

    expect(data?.difficulty).toBe('【習】')
  })
})

describe('chart OG image level label', () => {
  it('splits the decimal part for separate visual emphasis', () => {
    expect(formatInternalLevelLabelParts(12)).toEqual({ prefix: 'Lv ', integer: '12', fraction: '.0' })
    expect(formatInternalLevelLabelParts(13.7)).toEqual({ prefix: 'Lv ', integer: '13', fraction: '.7' })
  })
})

describe('song OG image data', () => {
  it('groups the charts by type, in difficulty order', () => {
    const data = resolveSongOgImageData({
      ...song,
      sheets: [
        { ...sheet, type: 'dx', difficulty: 'remaster', internalLevelValue: 14.1 },
        { ...sheet, type: 'std', difficulty: 'master', internalLevelValue: 13.4 },
        { ...sheet, type: 'dx', difficulty: 'basic', internalLevelValue: 3 },
      ],
    })

    expect(
      data?.groups.map((group) => [group.type, group.sheets.map((s) => [s.difficultyLabel, s.internalLevelValue])]),
    ).toEqual([
      [
        'dx',
        [
          ['BASIC', 3],
          ['Re:MASTER', 14.1],
        ],
      ],
      ['std', [['MASTER', 13.4]]],
    ])
  })

  it('keeps Utage charts with their own difficulty labels', () => {
    expect(resolveSongOgImageData(utageSong)?.groups).toEqual([
      { type: 'utage', sheets: [expect.objectContaining({ difficultyLabel: '【習】', internalLevelValue: 12.7 })] },
    ])
  })
})

describe('OG image locale', () => {
  it('accepts the languages of the web app and falls back to English', () => {
    expect(resolveOgLocale('ja')).toBe('ja')
    expect(resolveOgLocale('zh-Hans')).toBe('zh-Hans')
    expect(resolveOgLocale('zh-hans')).toBe('en')
    expect(resolveOgLocale(undefined)).toBe('en')
  })
})

describe('chart OG image facts row', () => {
  it('keeps every fact within the column when the version and charter are long', () => {
    // 君の知らない物語 DX EXPERT in Japanese, the longest version, and the longest charter of the catalog
    const items: Array<[string, string]> = [
      ['ノーツ数', '1122'],
      ['BPM', '181'],
      ['バージョン', 'maimaiでらっくす PLUS'],
      ['譜面作者', 'サファ太 Vs. Safari Vs. Saf Vs. モリモリさふぁた'],
    ]
    const widths = layoutFacts(items, 568)

    expect(widths.reduce((sum, width) => sum + width, 0) + 30 * (items.length - 1)).toBeLessThanOrEqual(568)
    // Both text facts keep room for their label
    expect(widths[2]).toBeGreaterThanOrEqual(19 * 5)
    expect(widths[3]).toBeGreaterThanOrEqual(19 * 4)
  })

  it('gives short facts their natural width', () => {
    const widths = layoutFacts(
      [
        ['Notes', '708'],
        ['BPM', '126'],
        ['Version', 'MAGiCAL'],
        ['Charter', 'ぴちネコ'],
      ],
      568,
    )

    expect(widths[3]).toBe(4 * 28 + 2)
  })
})

describe('chart OG image title layout', () => {
  it('keeps short titles on one large line', () => {
    expect(getTitleLayout('ChaosBlue')).toEqual({ fontSize: 76, lines: 1 })
  })

  it('wraps long kana titles onto two lines', () => {
    expect(getTitleLayout('ガヴリールドロップキック')).toEqual({ fontSize: 60, lines: 2 })
  })

  it('uses the smallest size, cut to two lines, for the longest song title of the catalog', () => {
    expect(
      getTitleLayout(
        'False Amber (from the Black Bazaar, Or by A Kervan Trader from the Lands Afar, Or Buried Beneath the Shifting Sands That Lead Everywhere but Nowhere)',
      ),
    ).toEqual({ fontSize: 40, lines: 2 })
  })
})
describe('chart OG image level setting', () => {
  it('starts the first figure ink on the column edge and sets figures proportionally', () => {
    const { glyphs, width } = layoutInk('13.4', 150)
    expect(glyphs[0]!.inkLeft).toBe(0)
    // The "1" stem is far narrower than a tabular cell (0.816 em), so "13.4" is narrower than its tabular advance
    expect(glyphs[1]!.inkLeft - glyphs[0]!.inkLeft).toBeLessThan(0.5 * 150)
    expect(width).toBeLessThan(3 * 0.816 * 150)
    // Each glyph's origin sits its measured side bearing before its ink, so the "1" origin is pulled left of the edge
    expect(glyphs[0]!.left).toBeCloseTo(-0.169 * 150)
  })

  it('keeps the same ink gap between figures whether or not they include a "1"', () => {
    const gaps = (text: string) => {
      const { glyphs } = layoutInk(text, 100)
      return glyphs.slice(1).map((glyph, index) => glyph.inkLeft - glyphs[index]!.inkLeft - glyphs[index]!.inkWidth)
    }
    expect(gaps('11.0')[0]).toBeCloseTo(gaps('15.0')[0]!)
    expect(gaps('14.7')[1]).toBeCloseTo(gaps('15.0')[1]!)
  })

  it('moves "Lv" in after a figure that is open by the baseline, and "13" in after "Lv"', () => {
    const closed = getHeroSuffixOffsets('15.0', '15', 150)
    const open = getHeroSuffixOffsets('14.7', '14+', 150)
    expect(open.lv).toBeLessThan(closed.lv)
    // "1" leaves space under its flag, so the level after "Lv" moves in compared with a "9"
    expect(getHeroSuffixOffsets('9.8', '9+', 150).level).toBeGreaterThan(closed.level)
    expect(closed.lv).toBeGreaterThan(0)
    // Under the arm of the "7", but still clear of its foot (which ends 0.414 em into the 0.748 em wide glyph)
    expect(open.lv + (0.748 - 0.414) * 150).toBeGreaterThan(closed.lv)
  })

  it('falls back to plain text for characters without measured ink', () => {
    expect(hasMeasuredInk('13.4')).toBe(true)
    expect(hasMeasuredInk('Lv 13')).toBe(false)
    expect(baselineInsets('★')).toEqual({ left: 0, right: 0 })
  })
})
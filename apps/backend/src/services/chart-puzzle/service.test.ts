import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CategoryEnum, DifficultyEnum, ServerEnum, TypeEnum, VersionEnum, type Song } from '@gekichumai/dxdata'
import { dailyPuzzleStartsAt } from '@gekichumai/maimai-domain'
import { describe, expect, it } from 'vite-plus/test'
import { createDailyPuzzle, dailyPuzzleKey, type DailyPuzzleCatalog } from '../daily-puzzle'
import { computePoolHash, encryptChartPuzzlePool } from './pool'
import { bpmBandOf, createChartPuzzle, createChartPuzzlePoolLoader } from './service'
import type { ChartPuzzleExcerpt, ChartPuzzlePool } from './types'

const SYNTHETIC_EXCERPT: ChartPuzzleExcerpt = {
  resolution: 384,
  bars: [0, 384, 768, 1152, 1536],
  notes: [
    { t: 0, e: 0, k: 'tap', p: { on: 'button', key: 0 } },
    { t: 96, e: 288, k: 'hold', p: { on: 'button', key: 2 } },
    { t: 384, e: 384, k: 'tap', p: { on: 'button', key: 4 }, b: true },
  ],
  slides: [{ l: [{ t: 192, w: 48, e: 480, s: 'straight', sk: 1, ek: 5 }] }],
}

function makeSong(id: string, title: string, bpm: number, level: string, internalLevelValue: number): Song {
  return {
    id,
    songId: id,
    title,
    artist: `Artist ${id}`,
    category: CategoryEnum.Maimai,
    version: VersionEnum.FESTiVAL,
    bpm,
    isNew: false,
    isLocked: false,
    sheets: [
      {
        id: `dsht_${id.slice(5)}`,
        type: TypeEnum.DX,
        difficulty: DifficultyEnum.Master,
        level,
        internalLevelValue,
        releaseDate: '2023-01-01',
        serverIds: [ServerEnum.JP, ServerEnum.INTL, ServerEnum.CN],
        regions: { jp: true, intl: true, cn: true, usa: false },
      },
    ],
  } as unknown as Song
}

const SONGS = [
  makeSong('dsng_synth00001', 'Alpha', 175, '13+', 13.7),
  makeSong('dsng_synth00002', 'Beta', 192, '14', 14.3),
  makeSong('dsng_synth00003', 'Gamma', 148, '12+', 12.8),
  makeSong('dsng_synth00004', 'Delta', 210, '14+', 14.8),
]

const CATALOG: DailyPuzzleCatalog = {
  catalogRunId: 'test-run',
  songs: SONGS,
  getSong: (id) => SONGS.find((s) => s.id === id),
}

const POOL: ChartPuzzlePool = {
  schemaVersion: 1,
  generatedAt: '2026-12-20T00:00:00.000Z',
  songs: Object.fromEntries(
    SONGS.map((song) => [
      song.id,
      {
        type: 'dx' as const,
        difficulty: 'master' as const,
        level: song.sheets[0]!.level,
        internalLevel: song.sheets[0]!.internalLevelValue,
        excerpts: [SYNTHETIC_EXCERPT, SYNTHETIC_EXCERPT],
      },
    ]),
  ),
}

const NOW_DAY_5 = dailyPuzzleStartsAt(5) + 3_600_000

describe('chart-puzzle service', () => {
  it('formats 20-BPM bands cleanly', () => {
    expect(bpmBandOf(175)).toBe('160–179')
    expect(bpmBandOf(180)).toBe('180–199')
    expect(bpmBandOf(null)).toBe('–')
  })

  it('picks deterministically and excludes the same day song-puzzle answer', () => {
    const secret = 'test-auth-secret'
    const songPuzzle = createDailyPuzzle(dailyPuzzleKey(secret))
    const chartPuzzleA = createChartPuzzle(secret)
    const chartPuzzleB = createChartPuzzle(secret)

    const songOut = songPuzzle.guess(CATALOG, { number: 5, songId: SONGS[0]!.id, attempt: 8 }, NOW_DAY_5)
    expect(songOut.kind).toBe('ok')
    const songAnswerId = songOut.kind === 'ok' ? songOut.output.answer?.songId : null

    const chartOutA = chartPuzzleA.guess(CATALOG, POOL, { number: 5, songId: SONGS[0]!.id, attempt: 8 }, NOW_DAY_5)
    const chartOutB = chartPuzzleB.guess(CATALOG, POOL, { number: 5, songId: SONGS[0]!.id, attempt: 8 }, NOW_DAY_5)
    expect(chartOutA.kind).toBe('ok')
    expect(chartOutB.kind).toBe('ok')
    const chartAnswerA = chartOutA.kind === 'ok' ? chartOutA.output.answer?.songId : null
    const chartAnswerB = chartOutB.kind === 'ok' ? chartOutB.output.answer?.songId : null

    expect(chartAnswerA).toBeTruthy()
    expect(chartAnswerA).toBe(chartAnswerB)
    expect(chartAnswerA).not.toBe(songAnswerId)
  })

  it('unlocks progressive hints at wrong guesses 2, 4, and 6 and hides answer until solved or attempt 8', () => {
    const secret = 'hint-ladder-secret'
    const puzzle = createChartPuzzle(secret)

    // Determine answer via attempt 8 on a fresh instance
    const probe = createChartPuzzle(secret).guess(
      CATALOG,
      POOL,
      { number: 5, songId: SONGS[0]!.id, attempt: 8 },
      NOW_DAY_5,
    )
    expect(probe.kind).toBe('ok')
    const answerId = probe.kind === 'ok' ? probe.output.answer!.songId : ''
    const wrongSong = SONGS.find((s) => s.id !== answerId)!

    const g1 = puzzle.guess(CATALOG, POOL, { number: 5, songId: wrongSong.id, attempt: 1 }, NOW_DAY_5)
    expect(g1.kind).toBe('ok')
    expect(g1.kind === 'ok' ? g1.output.hints : null).toEqual({ wideAvailable: false, sheet: null, song: null })
    expect(g1.kind === 'ok' ? g1.output.answer : 'x').toBeNull()

    const g2 = puzzle.guess(CATALOG, POOL, { number: 5, songId: wrongSong.id, attempt: 2 }, NOW_DAY_5)
    expect(g2.kind === 'ok' ? g2.output.hints : null).toEqual({ wideAvailable: true, sheet: null, song: null })
    expect(g2.kind === 'ok' ? g2.output.answer : 'x').toBeNull()

    const g4 = puzzle.guess(CATALOG, POOL, { number: 5, songId: wrongSong.id, attempt: 4 }, NOW_DAY_5)
    expect(g4.kind === 'ok' ? g4.output.hints.wideAvailable : false).toBe(true)
    expect(g4.kind === 'ok' ? g4.output.hints.sheet : null).toEqual({
      type: 'dx',
      level: POOL.songs[answerId]!.level,
    })
    expect(g4.kind === 'ok' ? g4.output.hints.song : 'x').toBeNull()

    const g6 = puzzle.guess(CATALOG, POOL, { number: 5, songId: wrongSong.id, attempt: 6 }, NOW_DAY_5)
    expect(g6.kind === 'ok' ? g6.output.hints.song : null).toEqual({
      genre: CategoryEnum.Maimai,
      bpmBand: bpmBandOf(CATALOG.getSong(answerId)!.bpm),
    })

    // Attempt 7 wrong still hides answer; attempt 8 wrong reveals answer
    const g7 = puzzle.guess(CATALOG, POOL, { number: 5, songId: wrongSong.id, attempt: 7 }, NOW_DAY_5)
    expect(g7.kind === 'ok' ? g7.output.answer : 'x').toBeNull()
    const g8 = puzzle.guess(CATALOG, POOL, { number: 5, songId: wrongSong.id, attempt: 8 }, NOW_DAY_5)
    expect(g8.kind === 'ok' ? g8.output.answer?.songId : null).toBe(answerId)

    // Solving on threshold attempts (2, 4, 6) does NOT count the winning attempt as a wrong guess
    const solvedAt2 = puzzle.guess(CATALOG, POOL, { number: 5, songId: answerId, attempt: 2 }, NOW_DAY_5)
    expect(solvedAt2.kind === 'ok' ? solvedAt2.output.hints : null).toEqual({
      wideAvailable: false,
      sheet: null,
      song: null,
    })
    const solvedAt4 = puzzle.guess(CATALOG, POOL, { number: 5, songId: answerId, attempt: 4 }, NOW_DAY_5)
    expect(solvedAt4.kind === 'ok' ? solvedAt4.output.hints.wideAvailable : false).toBe(true)
    expect(solvedAt4.kind === 'ok' ? solvedAt4.output.hints.sheet : 'x').toBeNull()
    const solvedAt6 = puzzle.guess(CATALOG, POOL, { number: 5, songId: answerId, attempt: 6 }, NOW_DAY_5)
    expect(solvedAt6.kind === 'ok' ? solvedAt6.output.hints.sheet : null).not.toBeNull()
    expect(solvedAt6.kind === 'ok' ? solvedAt6.output.hints.song : 'x').toBeNull()

    // Solving on attempt 3 keeps previously unlocked wide hint (2 prior wrong guesses) and reveals full answer
    const solved = puzzle.guess(CATALOG, POOL, { number: 5, songId: answerId, attempt: 3 }, NOW_DAY_5)
    expect(solved.kind).toBe('ok')
    expect(solved.kind === 'ok' ? solved.output.feedback.solved : false).toBe(true)
    expect(solved.kind === 'ok' ? solved.output.hints.wideAvailable : false).toBe(true)
    expect(solved.kind === 'ok' ? solved.output.hints.sheet : 'x').toBeNull()
    expect(solved.kind === 'ok' ? solved.output.answer : null).toEqual({
      songId: answerId,
      type: 'dx',
      difficulty: 'master',
      level: POOL.songs[answerId]!.level,
    })
  })

  it('invalidates cached PNG when a catalog refresh replaces the pinned answer song', async () => {
    const altExcerpt: ChartPuzzleExcerpt = {
      ...SYNTHETIC_EXCERPT,
      notes: [
        { t: 0, e: 0, k: 'tap', p: { on: 'button', key: 7 }, b: true },
        { t: 192, e: 384, k: 'hold', p: { on: 'button', key: 6 } },
      ],
      slides: [],
    }
    const distinctPool: ChartPuzzlePool = {
      ...POOL,
      songs: Object.fromEntries(
        SONGS.map((song, idx) => [
          song.id,
          {
            type: 'dx' as const,
            difficulty: 'master' as const,
            level: song.sheets[0]!.level,
            internalLevel: song.sheets[0]!.internalLevelValue,
            excerpts: [idx % 2 === 0 ? SYNTHETIC_EXCERPT : altExcerpt],
          },
        ]),
      ),
    }
    const puzzle = createChartPuzzle('replace-secret')
    const poolHash = computePoolHash(distinctPool)
    const firstGuess = puzzle.guess(CATALOG, distinctPool, { number: 5, songId: SONGS[0]!.id, attempt: 8 }, NOW_DAY_5)
    const firstId = firstGuess.kind === 'ok' ? firstGuess.output.answer!.songId : ''
    const firstImg = await puzzle.renderImage(
      CATALOG,
      distinctPool,
      poolHash,
      { number: 5, stage: 'core', theme: 'light' },
      NOW_DAY_5,
    )
    expect(firstImg.kind).toBe('ok')

    // Remove the first song and pick a replacement with a distinct excerpt; poolHash is unchanged
    const firstIdx = SONGS.findIndex((s) => s.id === firstId)
    const remaining = SONGS.filter((_, idx) => idx % 2 !== firstIdx % 2)
    const replacedCatalog: DailyPuzzleCatalog = {
      catalogRunId: 'replaced-run',
      songs: remaining,
      getSong: (id) => remaining.find((s) => s.id === id),
    }
    const secondImg = await puzzle.renderImage(
      replacedCatalog,
      distinctPool,
      poolHash,
      { number: 5, stage: 'core', theme: 'light' },
      NOW_DAY_5,
    )
    expect(secondImg.kind).toBe('ok')
    expect(
      firstImg.kind === 'ok' && secondImg.kind === 'ok' ? firstImg.image.etag !== secondImg.image.etag : false,
    ).toBe(true)
  })

  it('rejects future puzzles for both guess and image rendering, and caches rendered PNGs', async () => {
    const puzzle = createChartPuzzle('image-secret')
    const poolHash = computePoolHash(POOL)

    expect(puzzle.guess(CATALOG, POOL, { number: 6, songId: SONGS[0]!.id, attempt: 1 }, NOW_DAY_5).kind).toBe(
      'not-open',
    )
    expect(
      (await puzzle.renderImage(CATALOG, POOL, poolHash, { number: 6, stage: 'core', theme: 'dark' }, NOW_DAY_5)).kind,
    ).toBe('not-open')

    const img1 = await puzzle.renderImage(
      CATALOG,
      POOL,
      poolHash,
      { number: 5, stage: 'core', theme: 'dark' },
      NOW_DAY_5,
    )
    const img2 = await puzzle.renderImage(
      CATALOG,
      POOL,
      poolHash,
      { number: 5, stage: 'core', theme: 'dark' },
      NOW_DAY_5,
    )
    expect(img1.kind).toBe('ok')
    expect(img2.kind).toBe('ok')
    expect(img1.kind === 'ok' ? img1.image.png.subarray(0, 8).toString('hex') : '').toBe('89504e470d0a1a0a')
    expect(img1.kind === 'ok' && img2.kind === 'ok' ? img1.image.etag === img2.image.etag : false).toBe(true)
  })

  it('loads and decrypts an encrypted pool file lazily once', async () => {
    const key = randomBytes(32)
    const dir = await mkdtemp(path.join(tmpdir(), 'chart-puzzle-pool-'))
    const file = path.join(dir, 'pool.v1.enc')
    try {
      await writeFile(file, encryptChartPuzzlePool(POOL, key))
      const loader = createChartPuzzlePoolLoader({
        poolKey: key.toString('hex'),
        poolUrl: 'https://unused.example/pool.v1.enc',
        poolFile: file,
      })
      const [a, b] = await Promise.all([loader.load(), loader.load()])
      expect(a.pool).toEqual(POOL)
      expect(a.poolHash).toBe(b.poolHash)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('deduplicates concurrent remote pool fetches with a timeout signal and recovers after transient failures', async () => {
    const key = randomBytes(32)
    const encrypted = encryptChartPuzzlePool(POOL, key)
    let fetchCalls = 0
    let sawSignal = false
    const flakyFetch: typeof fetch = async (_input, init) => {
      fetchCalls++
      sawSignal = init?.signal instanceof AbortSignal
      if (fetchCalls === 1) {
        return new Response('upstream unavailable', { status: 503 })
      }
      return new Response(new Uint8Array(encrypted), { status: 200 })
    }

    const loader = createChartPuzzlePoolLoader(
      {
        poolKey: key.toString('hex'),
        poolUrl: 'https://assets.example.test/pool.v1.enc',
        poolFile: undefined,
      },
      flakyFetch,
      5_000,
    )

    // First attempt fails (503) and clears inflight
    const first = await Promise.allSettled([loader.load(), loader.load()])
    expect(first.every((r) => r.status === 'rejected')).toBe(true)
    expect(fetchCalls).toBe(1)
    expect(sawSignal).toBe(true)

    // Retry succeeds with single-flight deduplication and caches result
    const [a, b] = await Promise.all([loader.load(), loader.load()])
    expect(fetchCalls).toBe(2)
    expect(a.pool).toEqual(POOL)
    expect(a.poolHash).toBe(b.poolHash)

    // Cached hit makes zero further fetches
    await loader.load()
    expect(fetchCalls).toBe(2)
  })
})
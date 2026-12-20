import { createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { ChartPuzzleGuessOutput, ChartPuzzleHintsDto, ChartPuzzleToday } from '@gekichumai/api-contract'
import type { Song } from '@gekichumai/dxdata'
import {
  compareDailyGuess,
  DAILY_PUZZLE_MAX_GUESSES,
  dailyPuzzleDate,
  dailyPuzzleNumberAt,
  isDailyAnswerCandidate,
  isGuessableSong,
  pickDailyAnswer,
} from '@gekichumai/maimai-domain'
import { dailyPuzzleKey, dailyPuzzleToday, type DailyPuzzleCatalog } from '../daily-puzzle'
import { computePoolHash, decryptChartPuzzlePool, parsePoolKey } from './pool'
import {
  createChartImageCache,
  renderChartExcerptPng,
  type ChartImageCache,
  type ChartPuzzleStage,
  type ChartPuzzleTheme,
  type RenderedChartImage,
} from './render'
import type { ChartPuzzlePool } from './types'

/**
 * The daily "guess the chart" puzzle (gekichumai/meta#144).
 *
 * Mirrors `daily-puzzle.ts`: deterministic keyed-hash selection from `BETTER_AUTH_SECRET` with a separate domain tag
 * (`dxrating chart-puzzle answer v1`), excluding that day's song-puzzle answer so players never receive the same song
 * in both modes on one day. Rendered PNGs are cached in a bounded LRU so each replica renders at most 4 images/day.
 */

export const chartPuzzleKey = (secret: string) =>
  createHmac('sha256', secret).update('dxrating chart-puzzle answer v1').digest()

export const chartPuzzleToday = (nowMs: number): ChartPuzzleToday => dailyPuzzleToday(nowMs)

export function bpmBandOf(bpm: number | null | undefined): string {
  if (bpm === null || bpm === undefined || !Number.isFinite(bpm) || bpm <= 0) return '–'
  const lower = Math.floor(bpm / 20) * 20
  return `${lower}–${lower + 19}`
}

export type ChartPuzzleGuessResult =
  | { readonly kind: 'ok'; readonly output: ChartPuzzleGuessOutput }
  | { readonly kind: 'not-open' }
  | { readonly kind: 'unknown-song' }
  | { readonly kind: 'no-answer' }

export type ChartPuzzleImageResult =
  | { readonly kind: 'ok'; readonly image: RenderedChartImage }
  | { readonly kind: 'not-open' }
  | { readonly kind: 'no-answer' }

const MAX_PINNED_ANSWERS = 16

interface PinnedChartAnswer {
  readonly songId: string
  readonly excerptIndex: number
}

export function createChartPuzzle(
  secret: string,
  imageCache: ChartImageCache = createChartImageCache(32),
  getSongPuzzleAnswer?: (catalog: DailyPuzzleCatalog, puzzleNumber: number) => Song | undefined,
) {
  const chartKey = chartPuzzleKey(secret)
  const songPuzzleKey = dailyPuzzleKey(secret)

  const rankChart = (puzzleNumber: number, songId: string) =>
    createHmac('sha256', chartKey).update(`${puzzleNumber}:${songId}`).digest('hex')
  const rankSongPuzzle = (puzzleNumber: number, songId: string) =>
    createHmac('sha256', songPuzzleKey).update(`${puzzleNumber}:${songId}`).digest('hex')
  const pickExcerptIndex = (puzzleNumber: number, songId: string, count: number) =>
    createHmac('sha256', chartKey).update(`${puzzleNumber}:${songId}:excerpt`).digest().readUInt32BE(0) % count

  const pinned = new Map<number, PinnedChartAnswer>()

  const resolveAnswer = (catalog: DailyPuzzleCatalog, pool: ChartPuzzlePool, puzzleNumber: number) => {
    const existing = pinned.get(puzzleNumber)
    if (existing) {
      const song = catalog.getSong(existing.songId)
      const entry = pool.songs[existing.songId]
      if (song && entry && isGuessableSong(song) && existing.excerptIndex < entry.excerpts.length) {
        return { song, entry, excerptIndex: existing.excerptIndex }
      }
    }

    const puzzleDate = dailyPuzzleDate(puzzleNumber)
    const songPuzzleAnswer = getSongPuzzleAnswer
      ? getSongPuzzleAnswer(catalog, puzzleNumber)
      : pickDailyAnswer(catalog.songs, puzzleNumber, rankSongPuzzle)
    const eligible = catalog.songs.filter(
      (song) => isDailyAnswerCandidate(song, puzzleDate) && (pool.songs[song.id]?.excerpts.length ?? 0) > 0,
    )
    const withoutSameDaySong =
      songPuzzleAnswer && eligible.length > 1 ? eligible.filter((song) => song.id !== songPuzzleAnswer.id) : eligible

    let best: { song: Song; rank: string } | undefined
    for (const song of withoutSameDaySong) {
      const rank = rankChart(puzzleNumber, song.id)
      if (!best || rank < best.rank) best = { song, rank }
    }
    if (!best) return undefined

    const entry = pool.songs[best.song.id]
    if (!entry || entry.excerpts.length === 0) return undefined

    const excerptIndex = pickExcerptIndex(puzzleNumber, best.song.id, entry.excerpts.length)
    pinned.set(puzzleNumber, { songId: best.song.id, excerptIndex })
    if (pinned.size > MAX_PINNED_ANSWERS) pinned.delete(Math.min(...pinned.keys()))
    return { song: best.song, entry, excerptIndex }
  }

  const guess = (
    catalog: DailyPuzzleCatalog,
    pool: ChartPuzzlePool,
    input: { number: number; songId: string; attempt: number },
    nowMs: number,
  ): ChartPuzzleGuessResult => {
    if (input.number < 1 || input.number > dailyPuzzleNumberAt(nowMs)) return { kind: 'not-open' }
    const guessed = catalog.getSong(input.songId)
    if (!guessed || !isGuessableSong(guessed)) return { kind: 'unknown-song' }
    const resolved = resolveAnswer(catalog, pool, input.number)
    if (!resolved) return { kind: 'no-answer' }

    const { song: answer, entry } = resolved
    const feedback = compareDailyGuess(guessed, answer)
    const wrongGuesses = feedback.solved ? Math.max(0, input.attempt - 1) : input.attempt
    const hints: ChartPuzzleHintsDto = {
      wideAvailable: wrongGuesses >= 2,
      sheet: wrongGuesses >= 4 ? { type: entry.type, level: entry.level } : null,
      song: wrongGuesses >= 6 ? { genre: answer.category, bpmBand: bpmBandOf(answer.bpm) } : null,
    }
    const over = feedback.solved || input.attempt >= DAILY_PUZZLE_MAX_GUESSES
    return {
      kind: 'ok',
      output: {
        feedback,
        hints,
        answer: over ? { songId: answer.id, type: entry.type, difficulty: entry.difficulty, level: entry.level } : null,
      },
    }
  }

  const renderImage = async (
    catalog: DailyPuzzleCatalog,
    pool: ChartPuzzlePool,
    poolHash: string,
    input: { number: number; stage: ChartPuzzleStage; theme: ChartPuzzleTheme },
    nowMs: number,
  ): Promise<ChartPuzzleImageResult> => {
    if (input.number < 1 || input.number > dailyPuzzleNumberAt(nowMs)) return { kind: 'not-open' }
    const resolved = resolveAnswer(catalog, pool, input.number)
    if (!resolved) return { kind: 'no-answer' }
    const excerpt = resolved.entry.excerpts[resolved.excerptIndex]
    if (!excerpt) return { kind: 'no-answer' }
    // Internal LRU key includes resolved song + excerpt so a catalog replacement never hits stale bytes; never exposed
    const cacheKey = `${poolHash}:${input.number}:${resolved.song.id}:${resolved.excerptIndex}:${input.stage}:${input.theme}`
    const image = await imageCache.getOrRender(cacheKey, () => renderChartExcerptPng(excerpt, input.stage, input.theme))
    return { kind: 'ok', image }
  }

  return { guess, renderImage }
}

export type ChartPuzzle = ReturnType<typeof createChartPuzzle>

export interface LoadedChartPuzzlePool {
  readonly pool: ChartPuzzlePool
  readonly poolHash: string
}

export interface ChartPuzzlePoolSettings {
  readonly poolKey: string | undefined
  readonly poolUrl: string
  readonly poolFile: string | undefined
}

const DEFAULT_POOL_FETCH_TIMEOUT_MS = 15_000

/**
 * Lazy, deduplicated encrypted pool loader. Never fetches or reads anything while the feature flag is off.
 */
export function createChartPuzzlePoolLoader(
  settings: ChartPuzzlePoolSettings,
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_POOL_FETCH_TIMEOUT_MS,
) {
  let cached: LoadedChartPuzzlePool | undefined
  let inflight: Promise<LoadedChartPuzzlePool> | undefined

  const load = async (): Promise<LoadedChartPuzzlePool> => {
    if (cached) return cached
    if (inflight) return inflight

    const work = (async () => {
      if (!settings.poolKey) {
        throw new Error('CHART_PUZZLE_POOL_KEY is not configured')
      }
      const key = parsePoolKey(settings.poolKey)
      let raw: Buffer
      if (settings.poolFile) {
        raw = await readFile(settings.poolFile)
      } else {
        const res = await fetchFn(settings.poolUrl, { signal: AbortSignal.timeout(timeoutMs) })
        if (!res.ok) {
          throw new Error(`Failed to fetch chart puzzle pool (${res.status})`)
        }
        raw = Buffer.from(await res.arrayBuffer())
      }
      const pool = decryptChartPuzzlePool(raw, key)
      const loaded: LoadedChartPuzzlePool = { pool, poolHash: computePoolHash(pool) }
      cached = loaded
      return loaded
    })().finally(() => {
      inflight = undefined
    })

    inflight = work
    return work
  }

  return { load }
}
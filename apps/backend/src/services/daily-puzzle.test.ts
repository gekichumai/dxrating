import { DailyPuzzleGuessOutputSchema } from '@gekichumai/api-contract'
import type { Song } from '@gekichumai/dxdata'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { describe, expect, it } from 'vite-plus/test'
import { createDailyPuzzle, dailyPuzzleKey, dailyPuzzleToday, type DailyPuzzleCatalog } from './daily-puzzle'

const songsById = new Map(catalogSnapshot.songs.map((song) => [song.id, song]))
const catalog = (songs: readonly Song[] = catalogSnapshot.songs, catalogRunId = 'run-1'): DailyPuzzleCatalog => ({
  catalogRunId,
  songs,
  getSong: (songId) => songsById.get(songId),
})

// 2026-12-03 12:00 UTC+8: puzzle #3
const NOW = Date.parse('2026-12-03T04:00:00Z')
/** Puzzle #3 is the running one at NOW; the pool tests also read later puzzles */
const LATER = Date.parse('2027-01-01T04:00:00Z')
const puzzle = createDailyPuzzle(dailyPuzzleKey('test-secret'))

/** The answer of a puzzle, as a player who runs out of guesses sees it */
const revealedAnswer = (number: number, instance = puzzle, songs?: readonly Song[]) => {
  const anySong = catalogSnapshot.songs.find((song) => song.category === 'maimai')!
  const result = instance.guess(catalog(songs), { number, songId: anySong.id, attempt: 8 }, LATER)
  if (result.kind !== 'ok') throw new Error(result.kind)
  return songsById.get(result.output.answer!.songId)!
}

describe('dailyPuzzleToday', () => {
  it('names the running puzzle and when the next starts, and nothing about the answer', () => {
    expect(dailyPuzzleToday(NOW)).toEqual({
      number: 3,
      date: '2026-12-03',
      nextPuzzleAt: '2026-12-03T16:00:00.000Z',
      maxGuesses: 8,
    })
  })
})

describe('daily puzzle guesses', () => {
  const answer = revealedAnswer(3)
  const wrong = catalogSnapshot.songs.find(
    (song) => song.id !== answer.id && song.category !== '宴会場' && song.artist !== answer.artist,
  )!

  it('answers a wrong guess with its clues and without the answer', () => {
    const result = puzzle.guess(catalog(), { number: 3, songId: wrong.id, attempt: 1 }, NOW)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(DailyPuzzleGuessOutputSchema.parse(result.output)).toEqual(result.output)
    expect(result.output.answer).toBeNull()
    expect(result.output.feedback.songId).toBe(wrong.id)
    const serialized = JSON.stringify(result.output)
    expect(serialized).not.toContain(answer.id)
    expect(serialized).not.toContain(JSON.stringify(answer.title).slice(1, -1))
  })

  it('reveals the answer when the guess solves the puzzle or is the last one', () => {
    const solved = puzzle.guess(catalog(), { number: 3, songId: answer.id, attempt: 2 }, NOW)
    expect(solved).toMatchObject({ kind: 'ok', output: { feedback: { solved: true }, answer: { songId: answer.id } } })
    const seventh = puzzle.guess(catalog(), { number: 3, songId: wrong.id, attempt: 7 }, NOW)
    expect(seventh).toMatchObject({ kind: 'ok', output: { answer: null } })
    const last = puzzle.guess(catalog(), { number: 3, songId: wrong.id, attempt: 8 }, NOW)
    expect(last).toMatchObject({ kind: 'ok', output: { answer: { songId: answer.id } } })
  })

  it('keeps future puzzles closed and past ones playable', () => {
    expect(puzzle.guess(catalog(), { number: 4, songId: wrong.id, attempt: 1 }, NOW)).toEqual({ kind: 'not-open' })
    expect(puzzle.guess(catalog(), { number: 2, songId: wrong.id, attempt: 1 }, NOW).kind).toBe('ok')
  })

  it('refuses songs that cannot be guessed', () => {
    const utage = catalogSnapshot.songs.find((song) => song.category === '宴会場')!
    expect(puzzle.guess(catalog(), { number: 3, songId: utage.id, attempt: 1 }, NOW)).toEqual({ kind: 'unknown-song' })
    expect(puzzle.guess(catalog(), { number: 3, songId: 'dsng_zzzzzzzzzz', attempt: 1 }, NOW)).toEqual({
      kind: 'unknown-song',
    })
  })

  it('picks one answer per key, from the candidate pool, varying by day', () => {
    const again = createDailyPuzzle(dailyPuzzleKey('test-secret'))
    const days = Array.from({ length: 10 }, (_, index) => index + 1)
    const answers = days.map((number) => revealedAnswer(number, again).id)
    expect(answers).toEqual(days.map((number) => revealedAnswer(number).id))
    expect(new Set(answers).size).toBeGreaterThan(5)
    const otherKey = createDailyPuzzle(dailyPuzzleKey('other-secret'))
    expect(days.map((number) => revealedAnswer(number, otherKey).id)).not.toEqual(answers)
    for (const id of answers) expect(songsById.get(id)!.category).not.toBe('宴会場')
  })

  it('keeps the answer when a catalog update adds or removes other songs', () => {
    const others = catalogSnapshot.songs.filter((song) => song.id !== answer.id)
    const smaller = [answer, ...others.slice(0, Math.floor(others.length / 2))]
    expect(revealedAnswer(3, createDailyPuzzle(dailyPuzzleKey('test-secret')), smaller).id).toBe(answer.id)
  })

  it('keeps a running puzzle answer when a later publication adds a candidate that outranks it', () => {
    // Without the full catalog's answer, the morning catalog picks another song; the afternoon publication then adds
    // back a candidate that outranks it, as when an older song gains `cn` or `intl`
    const morning = catalogSnapshot.songs.filter((song) => song.id !== answer.id)
    const instance = createDailyPuzzle(dailyPuzzleKey('test-secret'))
    const morningAnswer = revealedAnswer(3, instance, morning)
    expect(morningAnswer.id).not.toBe(answer.id)
    const afternoon = instance.guess(
      catalog(catalogSnapshot.songs, 'run-2'),
      { number: 3, songId: answer.id, attempt: 1 },
      NOW,
    )
    expect(afternoon).toMatchObject({ kind: 'ok', output: { feedback: { solved: false }, answer: null } })
    expect(revealedAnswer(3, instance).id).toBe(morningAnswer.id)
  })

  it('picks again when the catalog no longer has the pinned answer', () => {
    const instance = createDailyPuzzle(dailyPuzzleKey('test-secret'))
    expect(revealedAnswer(3, instance).id).toBe(answer.id)
    const withoutAnswer = catalogSnapshot.songs.filter((song) => song.id !== answer.id)
    const gone: DailyPuzzleCatalog = {
      catalogRunId: 'run-2',
      songs: withoutAnswer,
      getSong: (songId) => (songId === answer.id ? undefined : songsById.get(songId)),
    }
    const result = instance.guess(gone, { number: 3, songId: wrong.id, attempt: 8 }, LATER)
    expect(result).toMatchObject({ kind: 'ok' })
    if (result.kind !== 'ok') return
    expect(result.output.answer!.songId).not.toBe(answer.id)
  })

  it('derives its key from the secret without containing it', () => {
    const key = dailyPuzzleKey('test-secret')
    expect(key.toString('utf8')).not.toContain('test-secret')
    expect(key.equals(dailyPuzzleKey('test-secret'))).toBe(true)
  })
})
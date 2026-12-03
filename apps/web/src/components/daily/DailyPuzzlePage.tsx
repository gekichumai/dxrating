import type { DailyGuessFeedbackDto, DailyPuzzleToday } from '@gekichumai/api-contract'
import { coverUrl } from '@gekichumai/dxdata'
import { Autocomplete, Button, CircularProgress, TextField } from '@mui/material'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type CSSProperties, type FC, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { ScorePageFrame, ScorePageHeader } from '@/components/scores/ScorePage'
import { songHubPath } from '@/components/sheet/sheetLinks'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { DAILY_PUZZLE_FLAG, useFeatureFlag } from '@/lib/featureFlags'
import { asyncHandler } from '@/lib/rejections'
import { requestQuery } from '@/lib/query'
import { m } from '@/paraglide/messages'
import { type FlattenedSheet, useSheetsSearchEngine, useSongs } from '@/songs'
import {
  currentStreak,
  dailyPuzzleShareText,
  type DailyPuzzleState,
  readDailyPuzzleState,
  withGuess,
  writeDailyPuzzleState,
} from './dailyPuzzleState'

const SHARE_URL = 'https://dxrating.net/daily'

/** The daily puzzle routes are private (an experiment, not part of the public contract); load their client on demand */
const loadDailyPuzzleApi = () => import('@/lib/dailyPuzzleApi').then((module) => module.dailyPuzzleApiClient)
const todayQuery = requestQuery('dailyPuzzle.today', {}, async () => (await loadDailyPuzzleApi()).dailyPuzzle.today())

type Clue = keyof Pick<DailyGuessFeedbackDto, 'genre' | 'version' | 'bpm' | 'level' | 'artist'>
const CLUES: Clue[] = ['genre', 'version', 'bpm', 'level', 'artist']

const VERDICT_STYLE: Record<'match' | 'near' | 'miss', CSSProperties> = {
  match: { backgroundColor: 'color-mix(in oklab, var(--status-positive) 22%, transparent)' },
  near: { backgroundColor: 'color-mix(in oklab, var(--status-warning) 22%, transparent)' },
  miss: { backgroundColor: 'rgb(var(--ink-rgb) / 0.05)' },
}

export const DailyPuzzlePage: FC = () => {
  const locale = useLocale()
  const enabled = useFeatureFlag(DAILY_PUZZLE_FLAG)
  const today = useQuery({ ...todayQuery, enabled: enabled === true })

  return (
    <ScorePageFrame width="3xl">
      <ScorePageHeader
        title={m.daily_title({}, { locale })}
        description={m.daily_description({ max: today.data?.maxGuesses ?? 8 }, { locale })}
      />
      {enabled === false ? (
        <MaterialSurface className="p-4 text-sm text-fg-1">{m.daily_unavailable({}, { locale })}</MaterialSurface>
      ) : today.data ? (
        <DailyPuzzleGame today={today.data} />
      ) : today.isError ? (
        <MaterialSurface className="p-4 text-sm text-fg-1">{m.daily_error({}, { locale })}</MaterialSurface>
      ) : (
        <CircularProgress size="1.5rem" aria-label={m.daily_loading({}, { locale })} />
      )}
    </ScorePageFrame>
  )
}

const DailyPuzzleGame: FC<{ today: DailyPuzzleToday }> = ({ today }) => {
  const locale = useLocale()
  const [state, setState] = useState<DailyPuzzleState>(readDailyPuzzleState)
  const [submitting, setSubmitting] = useState(false)
  const [failed, setFailed] = useState(false)
  const game = state.games[today.number] ?? { guesses: [], answerSongId: null }
  const over = game.answerSongId !== null
  const streak = currentStreak(state.streak, today.number)

  const viewed = useRef(false)
  useEffect(() => {
    if (viewed.current) return
    viewed.current = true
    const status = over ? (game.guesses.at(-1)?.solved ? 'solved' : 'failed') : game.guesses.length ? 'playing' : 'new'
    captureAnalyticsEvent('daily_puzzle_viewed', { puzzle_number: today.number, status })
  }, [over, game.guesses, today.number])

  const submit = async (songId: string) => {
    setSubmitting(true)
    setFailed(false)
    const attempt = game.guesses.length + 1
    try {
      const client = await loadDailyPuzzleApi()
      const { feedback, answer } = await client.dailyPuzzle.guess({ number: today.number, songId, attempt })
      // Read the stored state again: another tab may have played meanwhile
      const next = withGuess(readDailyPuzzleState(), today.number, feedback, answer?.songId ?? null)
      writeDailyPuzzleState(next)
      setState(next)
      captureAnalyticsEvent('daily_puzzle_guessed', { puzzle_number: today.number, attempt, solved: feedback.solved })
      if (answer) {
        captureAnalyticsEvent('daily_puzzle_finished', {
          puzzle_number: today.number,
          solved: feedback.solved,
          guess_count: attempt,
          streak: currentStreak(next.streak, today.number),
        })
      }
    } catch {
      setFailed(true)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-sm text-fg-2">
        {m.daily_meta({ number: today.number }, { locale })}
        {streak > 0 && ` · ${m.daily_streak({ current: streak, best: state.streak.best }, { locale })}`}
      </p>

      {over ? (
        <DailyPuzzleResult today={today} state={state} />
      ) : (
        <MaterialSurface className="flex flex-col gap-2 p-4">
          <SongGuessInput
            guessed={game.guesses.map((guess) => guess.songId)}
            disabled={submitting}
            onGuess={asyncHandler(submit)}
          />
          <span className="text-sm text-fg-2 num">
            {m.daily_guessCount({ guess: game.guesses.length + 1, max: today.maxGuesses }, { locale })}
          </span>
          {failed && (
            <span role="alert" className="text-sm text-danger">
              {m.daily_error({}, { locale })}
            </span>
          )}
        </MaterialSurface>
      )}

      {game.guesses.length > 0 && <GuessBoard guesses={game.guesses} />}
      <p className="m-0 text-xs leading-normal text-fg-2 text-pretty">{m.daily_legend({}, { locale })}</p>
    </div>
  )
}

const SongGuessInput: FC<{ guessed: string[]; disabled: boolean; onGuess: (songId: string) => void }> = ({
  guessed,
  disabled,
  onGuess,
}) => {
  const locale = useLocale()
  const search = useSheetsSearchEngine()
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  // One option per song: the search returns charts
  const options = useMemo(() => {
    if (!deferredQuery.trim()) return []
    const seen = new Set(guessed)
    const songs: FlattenedSheet[] = []
    for (const sheet of search(deferredQuery)) {
      if (seen.has(sheet.songId) || sheet.category === '宴会場' || sheet.type.startsWith('utage')) continue
      seen.add(sheet.songId)
      songs.push(sheet)
      if (songs.length === 20) break
    }
    return songs
  }, [deferredQuery, guessed, search])

  return (
    <Autocomplete<FlattenedSheet>
      fullWidth
      disabled={disabled}
      options={options}
      filterOptions={(all) => all}
      open={query.trim().length > 0}
      inputValue={query}
      value={null}
      onInputChange={(_, value, reason) => setQuery(reason === 'input' ? value : '')}
      onChange={(_, sheet) => {
        if (!sheet) return
        setQuery('')
        onGuess(sheet.songId)
      }}
      getOptionLabel={(sheet) => sheet.title}
      getOptionKey={(sheet) => sheet.songId}
      noOptionsText={m.daily_noMatch({}, { locale })}
      renderOption={(attributes, sheet) => (
        <li {...attributes} key={sheet.songId}>
          <span className="flex min-w-0 flex-col">
            <span lang="ja" className="font-semibold break-words">
              {sheet.title}
            </span>
            <span lang="ja" className="text-xs text-fg-2 break-words">
              {sheet.artist}
            </span>
          </span>
        </li>
      )}
      renderInput={(params) => <TextField {...params} label={m.daily_inputLabel({}, { locale })} />}
    />
  )
}

const ClueValue: FC<{ guess: DailyGuessFeedbackDto; clue: Clue }> = ({ guess, clue }) => {
  switch (clue) {
    case 'genre':
      return <span lang="ja">{guess.genre.value}</span>
    case 'version':
      return <span>{guess.version.value}</span>
    case 'bpm':
      return <span className="num">{guess.bpm.value ?? '–'}</span>
    case 'level':
      return <span className="num">{guess.level.value ?? '–'}</span>
    case 'artist':
      return <span lang="ja">{guess.artist.value}</span>
  }
}

const GuessBoard: FC<{ guesses: DailyGuessFeedbackDto[] }> = ({ guesses }) => {
  const locale = useLocale()
  const { data: songs } = useSongs()
  const titles = useMemo(() => new Map(songs?.map((song) => [song.id, song.title])), [songs])
  const labels: Record<Clue, string> = {
    genre: m.daily_clue_genre({}, { locale }),
    version: m.daily_clue_version({}, { locale }),
    bpm: m.sheet_details_bpm({}, { locale }),
    level: m.daily_clue_level({}, { locale }),
    artist: m.daily_clue_artist({}, { locale }),
  }
  const verdicts = {
    match: m.daily_verdict_match({}, { locale }),
    near: m.daily_verdict_near({}, { locale }),
    miss: m.daily_verdict_miss({}, { locale }),
  }
  const directions = { higher: '↑', lower: '↓' }

  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-0">
      {guesses.map((guess, index) => (
        <li key={guess.songId}>
          <MaterialSurface variant="thin" className="flex flex-col gap-2 p-3">
            <span className="flex items-baseline gap-2">
              <span className="text-sm text-fg-2 num">{index + 1}</span>
              <span lang="ja" className="min-w-0 font-semibold break-words">
                {titles.get(guess.songId) ?? guess.songId}
              </span>
            </span>
            <span className="grid grid-cols-5 gap-1">
              {CLUES.map((clue) => {
                const value = guess[clue]
                const direction: 'higher' | 'lower' | null = 'direction' in value ? value.direction : null
                const { verdict } = value
                return (
                  <span
                    key={clue}
                    className="flex min-w-0 flex-col gap-0.5 rounded-[var(--radius-sm)] p-1 text-xs leading-snug sm:p-1.5"
                    style={VERDICT_STYLE[verdict]}
                  >
                    <span className="text-[0.6875rem] leading-tight text-fg-2 break-words">{labels[clue]}</span>
                    <span className="font-semibold break-words line-clamp-3">
                      <ClueValue guess={guess} clue={clue} />
                      {direction && <span aria-hidden> {directions[direction]}</span>}
                    </span>
                    <span className="sr-only">
                      {verdicts[verdict]}
                      {direction &&
                        ` ${direction === 'higher' ? m.daily_direction_higher({}, { locale }) : m.daily_direction_lower({}, { locale })}`}
                    </span>
                  </span>
                )
              })}
            </span>
          </MaterialSurface>
        </li>
      ))}
    </ol>
  )
}

const DailyPuzzleResult: FC<{ today: DailyPuzzleToday; state: DailyPuzzleState }> = ({ today, state }) => {
  const locale = useLocale()
  const { data: songs } = useSongs()
  const game = state.games[today.number]!
  const answer = songs?.find((song) => song.id === game.answerSongId)
  const solved = game.guesses.at(-1)?.solved === true
  const nextAt = new Date(today.nextPuzzleAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })

  const share = async () => {
    const text = dailyPuzzleShareText({
      title: `DXRating ${m.daily_title({}, { locale })}`,
      puzzleNumber: today.number,
      game,
      maxGuesses: today.maxGuesses,
      url: SHARE_URL,
    })
    let outcome: 'shared' | 'copied' | 'failed' = 'failed'
    try {
      if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ text })
        outcome = 'shared'
      } else {
        await navigator.clipboard.writeText(text)
        toast.success(m.root_share_copySucceeded({}, { locale }))
        outcome = 'copied'
      }
    } catch {
      // Cancelled, or no clipboard access
    }
    captureAnalyticsEvent('daily_puzzle_shared', { puzzle_number: today.number, outcome })
  }

  return (
    <MaterialSurface className="flex flex-col gap-3 p-4" aria-live="polite">
      <h2 className="section-title m-0">
        {solved
          ? m.daily_solved({ guesses: game.guesses.length, max: today.maxGuesses }, { locale })
          : m.daily_failed({}, { locale })}
      </h2>
      {answer && (
        <Link
          to={songHubPath(answer.id)}
          onClick={() => captureAnalyticsEvent('daily_puzzle_answer_opened', { puzzle_number: today.number })}
          className="-m-1 flex items-start gap-3 rounded-[var(--radius-md)] p-1 text-fg-1 no-underline hover:bg-black/4"
        >
          <img
            src={coverUrl(answer.id)}
            alt=""
            width={72}
            height={72}
            className="size-18 shrink-0 rounded-[var(--radius-md)] outline outline-1 outline-black/10 -outline-offset-1"
          />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span lang="ja" className="text-lg font-semibold leading-snug break-words">
              {answer.title}
            </span>
            <span lang="ja" className="text-sm text-fg-2 break-words">
              {answer.artist}
            </span>
            <span className="link text-sm font-semibold">{m.daily_openSong({}, { locale })}</span>
          </span>
        </Link>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="contained" onClick={asyncHandler(share)}>
          {m.daily_share({}, { locale })}
        </Button>
        <span className="text-sm text-fg-2 num">{m.daily_nextPuzzle({ time: nextAt }, { locale })}</span>
      </div>
    </MaterialSurface>
  )
}
import type { DailyPuzzleToday } from '@gekichumai/api-contract'
import { coverUrl } from '@gekichumai/dxdata'
import { Button, CircularProgress } from '@mui/material'
import { useQuery } from '@tanstack/react-query'
import { Link, useRouter } from '@tanstack/react-router'
import { type FC, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import IconXLogo from '~icons/simple-icons/x'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { DailyChartPuzzleEntry } from './DailyChartPuzzleEntry'
import { GuessBoard, SongGuessInput } from './DailyGuessBoard'
import { DailyPuzzleHintPanel } from './DailyPuzzleHintPanel'
import { ScorePageFrame, ScorePageHeader } from '@/components/scores/ScorePage'
import { songHubPath } from '@/components/sheet/sheetLinks'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { asyncHandler, reportRejection } from '@/lib/rejections'
import { requestQuery } from '@/lib/query'
import { m } from '@/paraglide/messages'
import { useSongs } from '@/songs'
import {
  DAILY_PUZZLE_HASHTAG,
  DAILY_PUZZLE_SHARE_URL,
  DAILY_PUZZLE_X_SHARE_URL,
  type DailyPuzzleEntry,
  dailyGuessErrorKind,
  readDailyPuzzleEntry,
  withoutDailyPuzzleEntry,
} from './dailyPuzzleEntry'
import {
  currentStreak,
  dailyPuzzleShareText,
  type DailyPuzzleState,
  readDailyPuzzleState,
  withGuess,
  writeDailyPuzzleState,
  xPostIntentUrl,
} from './dailyPuzzleState'
import { claimDailyPuzzleView } from './dailyPuzzleView'

/** Load the private puzzle client only when the page needs it. */
const loadDailyPuzzleApi = () => import('@/lib/dailyPuzzleApi').then((module) => module.dailyPuzzleApiClient)
/** Today's puzzle, as the server answers it */
export const dailyPuzzleTodayQuery = requestQuery('dailyPuzzle.today', {}, async () =>
  (await loadDailyPuzzleApi()).dailyPuzzle.today(),
)

export { GuessBoard, SongGuessInput } from './DailyGuessBoard'

export const DailyPuzzlePage: FC = () => {
  const locale = useLocale()
  const today = useQuery(dailyPuzzleTodayQuery)
  // Read once, on the first render: the page then drops `from` from the address, so a copied address carries none
  const [entry] = useState(() => readDailyPuzzleEntry(window.location.search))
  const router = useRouter()
  useEffect(() => {
    const search = withoutDailyPuzzleEntry(window.location.search)
    if (search === null) return
    // A replace that keeps the language prefix and the other parameters; PostHog counts a page view only when the path
    // changes, so this adds none
    router
      .navigate({ href: `${window.location.pathname}${search}${window.location.hash}`, replace: true })
      .catch(reportRejection)
  }, [router])

  return (
    <ScorePageFrame width="3xl">
      <ScorePageHeader
        title={m.daily_title({}, { locale })}
        description={m.daily_description({ max: today.data?.maxGuesses ?? 8 }, { locale })}
      />
      {today.data ? (
        <DailyPuzzleGame today={today.data} entry={entry} />
      ) : today.isError ? (
        <MaterialSurface className="p-4 text-sm text-fg-1">{m.daily_error({}, { locale })}</MaterialSurface>
      ) : (
        <CircularProgress size="1.5rem" aria-label={m.daily_loading({}, { locale })} />
      )}
    </ScorePageFrame>
  )
}

const DailyPuzzleGame: FC<{ today: DailyPuzzleToday; entry: DailyPuzzleEntry }> = ({ today, entry }) => {
  const locale = useLocale()
  const [state, setState] = useState<DailyPuzzleState>(readDailyPuzzleState)
  const [submitting, setSubmitting] = useState(false)
  const [failed, setFailed] = useState(false)
  const game = state.games[today.number] ?? { guesses: [], answerSongId: null }
  const over = game.answerSongId !== null
  const streak = currentStreak(state.streak, today.number)

  // Once per puzzle per tab (dailyPuzzleView.ts): Back from a hint link mounts the page again, on an address that has
  // lost its `?from=`, and a guess re-runs this effect
  useEffect(() => {
    if (!claimDailyPuzzleView(today.number)) return
    const status = over ? (game.guesses.at(-1)?.solved ? 'solved' : 'failed') : game.guesses.length ? 'playing' : 'new'
    captureAnalyticsEvent('daily_puzzle_viewed', { puzzle_number: today.number, status, entry })
  }, [over, game.guesses, today.number, entry])

  const submit = async (songId: string) => {
    setSubmitting(true)
    setFailed(false)
    const attempt = game.guesses.length + 1
    let stage: 'load' | 'request' = 'load'
    try {
      const client = await loadDailyPuzzleApi()
      stage = 'request'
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
    } catch (error) {
      setFailed(true)
      captureAnalyticsEvent('daily_puzzle_guess_failed', {
        puzzle_number: today.number,
        attempt,
        error_kind: dailyGuessErrorKind(error, stage),
      })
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
        <>
          <DailyPuzzleResult today={today} state={state} />
          <DailyChartPuzzleEntry />
        </>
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

      {!over && <DailyPuzzleHintPanel puzzleNumber={today.number} guesses={game.guesses} />}
      {game.guesses.length > 0 && <GuessBoard guesses={game.guesses} />}
      <p className="m-0 text-xs leading-normal text-fg-2 text-pretty">{m.daily_legend({}, { locale })}</p>
      {!over && <DailyChartPuzzleEntry />}
    </div>
  )
}

const DailyPuzzleResult: FC<{ today: DailyPuzzleToday; state: DailyPuzzleState }> = ({ today, state }) => {
  const locale = useLocale()
  const { data: songs } = useSongs()
  const game = state.games[today.number]!
  const answer = songs?.find((song) => song.id === game.answerSongId)
  const solved = game.guesses.at(-1)?.solved === true
  const nextAt = new Date(today.nextPuzzleAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })

  const shareText = (url: string, hashtag?: string) =>
    dailyPuzzleShareText({
      title: `DXRating ${m.daily_title({}, { locale })}`,
      puzzleNumber: today.number,
      game,
      maxGuesses: today.maxGuesses,
      url,
      hashtag,
    })

  const share = async () => {
    const text = shareText(DAILY_PUZZLE_SHARE_URL)
    const native = typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches
    let outcome: 'shared' | 'copied' | 'failed' = 'failed'
    try {
      if (native) {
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
    captureAnalyticsEvent('daily_puzzle_shared', {
      puzzle_number: today.number,
      outcome,
      target: native ? 'native' : 'copy',
    })
  }

  // A plain link to X's composer, opened in a new tab: no X account, app or API on our side. `opened` because whether
  // the player then posts happens on X
  const xPostUrl = xPostIntentUrl(shareText(DAILY_PUZZLE_X_SHARE_URL, DAILY_PUZZLE_HASHTAG))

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
        <Button
          variant="outlined"
          href={xPostUrl}
          target="_blank"
          rel="noopener noreferrer"
          startIcon={<IconXLogo aria-hidden className="size-3.5" />}
          onClick={() =>
            captureAnalyticsEvent('daily_puzzle_shared', {
              puzzle_number: today.number,
              outcome: 'opened',
              target: 'x',
            })
          }
        >
          {m.daily_shareToX({}, { locale })}
        </Button>
        <span className="text-sm text-fg-2 num">{m.daily_nextPuzzle({ time: nextAt }, { locale })}</span>
      </div>
    </MaterialSurface>
  )
}
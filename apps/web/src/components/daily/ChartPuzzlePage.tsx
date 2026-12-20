import type { ChartPuzzleStageDto, ChartPuzzleThemeDto, ChartPuzzleToday } from '@gekichumai/api-contract'
import { coverUrl } from '@gekichumai/dxdata'
import { Button, CircularProgress } from '@mui/material'
import { useColorScheme } from '@mui/material/styles'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useRouter } from '@tanstack/react-router'
import { type FC, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import IconMdiMagnify from '~icons/mdi/magnify'
import IconXLogo from '~icons/simple-icons/x'
import { useCompleteSongCatalog } from '@/catalog/CatalogContext'
import { InternalLink } from '@/components/global/InternalLink'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { ScorePageFrame, ScorePageHeader } from '@/components/scores/ScorePage'
import { sheetFilterLinkSearch } from '@/components/sheet/sheetFilterLink'
import { songHubPath } from '@/components/sheet/sheetLinks'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { requestQuery } from '@/lib/query'
import { asyncHandler, reportRejection } from '@/lib/rejections'
import { useAppContextDXDataVersion } from '@/models/context/useAppContext'
import { m } from '@/paraglide/messages'
import { useSongs } from '@/songs'
import { GuessBoard, SongGuessInput } from './DailyGuessBoard'
import { HINT_PANEL_FROM_GUESS } from './DailyPuzzleHintPanel'
import {
  chartPuzzleCombinedSearchPreset,
  chartPuzzleSheetSearchPreset,
  chartPuzzleSongSearchPreset,
  sheetFilterSearchHref,
} from './dailyPuzzleHints'
import { type DailyPuzzleEntry, dailyGuessErrorKind, withoutDailyPuzzleEntry } from './dailyPuzzleEntry'
import { currentStreak, xPostIntentUrl } from './dailyPuzzleState'
import {
  CHART_PUZZLE_HASHTAG,
  CHART_PUZZLE_SHARE_URL,
  CHART_PUZZLE_X_SHARE_URL,
  type ChartPuzzleGame as ChartPuzzleGameState,
  type ChartPuzzleState,
  chartPuzzleImageUrl,
  chartPuzzleShareText,
  claimChartPuzzleView,
  emptyChartPuzzleGame,
  latestChartPuzzleState,
  markChartUsedWide,
  readChartPuzzleEntry,
  readChartPuzzleState,
  withChartGuess,
  writeChartPuzzleState,
} from './chartPuzzleState'

const loadChartPuzzleApi = () => import('@/lib/dailyPuzzleApi').then((module) => module.dailyPuzzleApiClient)

export const isChartPuzzleEnabled = (): boolean => import.meta.env.VITE_CHART_PUZZLE_ENABLED === 'true'

export const chartPuzzleTodayQuery = requestQuery('chartPuzzle.today', {}, async () =>
  (await loadChartPuzzleApi()).chartPuzzle.today(),
)

const sheetTypeLabel = (type: string) => (type === 'dx' ? 'DX' : type === 'std' ? 'STD' : type.toUpperCase())

export const ChartPuzzlePage: FC = () => {
  const locale = useLocale()
  if (!isChartPuzzleEnabled()) {
    return (
      <ScorePageFrame width="3xl">
        <ScorePageHeader
          title={m.chartPuzzle_title({}, { locale })}
          description={m.chartPuzzle_description({ max: 8 }, { locale })}
        />
        <MaterialSurface className="p-4 text-sm text-fg-2">{m.chartPuzzle_unavailable({}, { locale })}</MaterialSurface>
      </ScorePageFrame>
    )
  }

  return <ChartPuzzleEnabledPage />
}

const ChartPuzzleEnabledPage: FC = () => {
  const locale = useLocale()
  const queryClient = useQueryClient()
  const today = useQuery(chartPuzzleTodayQuery)
  const [entry] = useState(() => readChartPuzzleEntry(window.location.search))
  const router = useRouter()

  useEffect(() => {
    const search = withoutDailyPuzzleEntry(window.location.search)
    if (search === null) return
    router
      .navigate({ href: `${window.location.pathname}${search}${window.location.hash}`, replace: true })
      .catch(reportRejection)
  }, [router])

  // Refresh today's puzzle when the advertised UTC+8 rollover arrives so an open tab does not stay on yesterday's
  const nextPuzzleAt = today.data?.nextPuzzleAt
  useEffect(() => {
    if (!nextPuzzleAt) return
    const delayMs = Date.parse(nextPuzzleAt) - Date.now()
    if (!Number.isFinite(delayMs) || delayMs <= 0) return
    // Cap timer at 24h to stay well within setTimeout's 32-bit signed int limit
    const timer = window.setTimeout(
      () => {
        queryClient.invalidateQueries({ queryKey: chartPuzzleTodayQuery.queryKey }).catch(reportRejection)
      },
      Math.min(delayMs + 1_000, 86_400_000),
    )
    return () => window.clearTimeout(timer)
  }, [nextPuzzleAt, queryClient])

  return (
    <ScorePageFrame width="3xl">
      <ScorePageHeader
        title={m.chartPuzzle_title({}, { locale })}
        description={m.chartPuzzle_description({ max: today.data?.maxGuesses ?? 8 }, { locale })}
      />
      {today.data ? (
        <ChartPuzzleGame key={today.data.number} today={today.data} entry={entry} />
      ) : today.isError ? (
        <MaterialSurface className="p-4 text-sm text-fg-1">{m.daily_error({}, { locale })}</MaterialSurface>
      ) : (
        <CircularProgress size="1.5rem" aria-label={m.daily_loading({}, { locale })} />
      )}
    </ScorePageFrame>
  )
}

const useChartImageTheme = (): ChartPuzzleThemeDto => {
  const { mode, systemMode } = useColorScheme()
  const resolved = mode === 'system' ? systemMode : mode
  return resolved === 'dark' ? 'dark' : 'light'
}

const ChartExcerptCard: FC<{
  puzzleNumber: number
  stage: ChartPuzzleStageDto
  wideAvailable: boolean
  onStageChange: (stage: ChartPuzzleStageDto) => void
}> = ({ puzzleNumber, stage, wideAvailable, onStageChange }) => {
  const locale = useLocale()
  const theme = useChartImageTheme()
  const [retryCount, setRetryCount] = useState(0)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const baseSrc = chartPuzzleImageUrl(puzzleNumber, stage, theme)
  const src = retryCount > 0 ? `${baseSrc}?r=${retryCount}` : baseSrc
  const loadFailed = failedSrc === src

  return (
    <MaterialSurface className="flex flex-col gap-3 p-4">
      {wideAvailable && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="small"
            variant={stage === 'core' ? 'contained' : 'outlined'}
            aria-pressed={stage === 'core'}
            onClick={() => onStageChange('core')}
          >
            {m.chartPuzzle_stage_core({}, { locale })}
          </Button>
          <Button
            size="small"
            variant={stage === 'wide' ? 'contained' : 'outlined'}
            aria-pressed={stage === 'wide'}
            onClick={() => onStageChange('wide')}
          >
            {m.chartPuzzle_stage_wide({}, { locale })}
          </Button>
        </div>
      )}

      <div className="relative overflow-hidden rounded-[var(--radius-md)] border border-[rgb(var(--ink-rgb)/0.1)] bg-[rgb(var(--ink-rgb)/0.03)]">
        {loadFailed ? (
          <div className="flex flex-col items-center justify-center gap-2 p-8 text-center text-sm text-fg-2">
            <span>{m.chartPuzzle_imageError({}, { locale })}</span>
            <Button
              size="small"
              variant="outlined"
              onClick={() => {
                setFailedSrc(null)
                setRetryCount((count) => count + 1)
              }}
            >
              {m.chartPuzzle_retryImage({}, { locale })}
            </Button>
          </div>
        ) : (
          <img
            src={src}
            crossOrigin="anonymous"
            alt={m.chartPuzzle_imageAlt({ number: puzzleNumber }, { locale })}
            width={1200}
            height={stage === 'wide' ? 1160 : 600}
            className="block h-auto w-full select-none"
            onError={() => setFailedSrc(src)}
          />
        )}
      </div>

      <p className="m-0 text-xs leading-normal text-fg-2 text-pretty">{m.chartPuzzle_chartLegend({}, { locale })}</p>
    </MaterialSurface>
  )
}

const HINT_CHIP_CLASS =
  'inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] bg-[rgb(var(--ink-rgb)/0.07)] px-2.5 py-1 text-xs font-semibold text-fg-1 no-underline transition-[background-color] duration-150 hover:bg-[rgb(var(--ink-rgb)/0.12)]'

const ChartPuzzleHintsBar: FC<{ game: ChartPuzzleGameState }> = ({ game }) => {
  const locale = useLocale()
  const version = useAppContextDXDataVersion()
  const catalog = useCompleteSongCatalog()
  const { sheet, song } = game.hints

  const sheetHref = useMemo(() => {
    if (!sheet) return null
    const preset = chartPuzzleSheetSearchPreset(sheet, { version, catalog })
    return preset ? sheetFilterSearchHref(sheetFilterLinkSearch(preset)) : null
  }, [sheet, version, catalog])

  const songHref = useMemo(() => {
    if (!song) return null
    const preset = chartPuzzleSongSearchPreset(song)
    return preset ? sheetFilterSearchHref(sheetFilterLinkSearch(preset)) : null
  }, [song])

  const allHref = useMemo(() => {
    if (!sheet && !song && game.guesses.length < HINT_PANEL_FROM_GUESS) return null
    const preset = chartPuzzleCombinedSearchPreset(game.guesses, game.hints, { version, catalog })
    return preset ? sheetFilterSearchHref(sheetFilterLinkSearch(preset)) : null
  }, [sheet, song, game.guesses, game.hints, version, catalog])

  const showAllLink =
    allHref !== null &&
    (sheet || song ? allHref !== sheetHref && allHref !== songHref : game.guesses.length >= HINT_PANEL_FROM_GUESS)

  if (!sheet && !song) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-xs text-fg-2">{m.chartPuzzle_hint_schedule({}, { locale })}</p>
        {showAllLink && (
          <InternalLink href={allHref} className="link text-xs font-semibold">
            {m.daily_hint_searchAll({}, { locale })}
            <span aria-hidden> →</span>
          </InternalLink>
        )}
      </div>
    )
  }

  return (
    <MaterialSurface variant="thin" className="flex flex-col gap-2 p-3">
      <span className="text-xs font-semibold text-fg-2">{m.chartPuzzle_hintsTitle({}, { locale })}</span>
      <div className="flex flex-wrap items-center gap-2">
        {sheet &&
          (sheetHref ? (
            <InternalLink href={sheetHref} className={HINT_CHIP_CLASS}>
              <IconMdiMagnify aria-hidden className="size-3.5 shrink-0 text-fg-2" />
              <span>
                {m.chartPuzzle_hint_sheet({ type: sheetTypeLabel(sheet.type), level: sheet.level }, { locale })}
              </span>
            </InternalLink>
          ) : (
            <span className="rounded-[var(--radius-sm)] bg-[rgb(var(--ink-rgb)/0.07)] px-2.5 py-1 text-xs font-semibold text-fg-1">
              {m.chartPuzzle_hint_sheet({ type: sheetTypeLabel(sheet.type), level: sheet.level }, { locale })}
            </span>
          ))}
        {song &&
          (songHref ? (
            <InternalLink href={songHref} className={HINT_CHIP_CLASS}>
              <IconMdiMagnify aria-hidden className="size-3.5 shrink-0 text-fg-2" />
              <span>{m.chartPuzzle_hint_song({ genre: song.genre, bpmBand: song.bpmBand }, { locale })}</span>
            </InternalLink>
          ) : (
            <span className="rounded-[var(--radius-sm)] bg-[rgb(var(--ink-rgb)/0.07)] px-2.5 py-1 text-xs font-semibold text-fg-1">
              {m.chartPuzzle_hint_song({ genre: song.genre, bpmBand: song.bpmBand }, { locale })}
            </span>
          ))}
      </div>
      {showAllLink && (
        <InternalLink href={allHref} className="link self-start text-xs font-semibold">
          {m.daily_hint_searchAll({}, { locale })}
          <span aria-hidden> →</span>
        </InternalLink>
      )}
    </MaterialSurface>
  )
}

const ChartPuzzleGame: FC<{ today: ChartPuzzleToday; entry: DailyPuzzleEntry }> = ({ today, entry }) => {
  const locale = useLocale()
  const [state, setState] = useState<ChartPuzzleState>(readChartPuzzleState)
  const [submitting, setSubmitting] = useState(false)
  const [failed, setFailed] = useState(false)
  const game = state.games[today.number] ?? emptyChartPuzzleGame()
  const over = game.answer !== null
  const wideAvailable = game.hints.wideAvailable || over
  const [stage, setStage] = useState<ChartPuzzleStageDto>(() => (wideAvailable ? 'wide' : 'core'))
  const streak = currentStreak(state.streak, today.number)

  useEffect(() => {
    if (!claimChartPuzzleView(today.number)) return
    const status = over ? (game.guesses.at(-1)?.solved ? 'solved' : 'failed') : game.guesses.length ? 'playing' : 'new'
    captureAnalyticsEvent('chart_puzzle_viewed', { puzzle_number: today.number, status, entry })
  }, [over, game.guesses, today.number, entry])

  const handleStageChange = (nextStage: ChartPuzzleStageDto) => {
    if (nextStage === stage) return
    setStage(nextStage)
    if (nextStage === 'wide') {
      const next = markChartUsedWide(latestChartPuzzleState(state, today.number), today.number)
      writeChartPuzzleState(next)
      setState(next)
    }
    captureAnalyticsEvent('chart_puzzle_stage_toggled', { puzzle_number: today.number, stage: nextStage })
  }

  const submit = async (songId: string) => {
    setSubmitting(true)
    setFailed(false)
    const baseState = latestChartPuzzleState(state, today.number)
    const baseGame = baseState.games[today.number] ?? emptyChartPuzzleGame()
    if (baseGame.answer !== null) {
      setState(baseState)
      setSubmitting(false)
      return
    }
    const attempt = baseGame.guesses.length + 1
    const activeStage = stage
    let loadStage: 'load' | 'request' = 'load'
    try {
      const client = await loadChartPuzzleApi()
      loadStage = 'request'
      const { feedback, hints, answer } = await client.chartPuzzle.guess({ number: today.number, songId, attempt })
      const latest = latestChartPuzzleState(state, today.number)
      const prevHints = (latest.games[today.number] ?? emptyChartPuzzleGame()).hints
      const next = withChartGuess(latest, today.number, feedback, hints, answer)
      writeChartPuzzleState(next)
      setState(next)

      if (!prevHints.wideAvailable && hints.wideAvailable) {
        setStage('wide')
        captureAnalyticsEvent('chart_puzzle_hint_unlocked', { puzzle_number: today.number, hint: 'wide', attempt })
      }
      if (!prevHints.sheet && hints.sheet) {
        captureAnalyticsEvent('chart_puzzle_hint_unlocked', { puzzle_number: today.number, hint: 'sheet', attempt })
      }
      if (!prevHints.song && hints.song) {
        captureAnalyticsEvent('chart_puzzle_hint_unlocked', { puzzle_number: today.number, hint: 'song', attempt })
      }

      captureAnalyticsEvent('chart_puzzle_guessed', {
        puzzle_number: today.number,
        attempt,
        solved: feedback.solved,
        stage: activeStage,
      })
      if (answer) {
        const savedGame = next.games[today.number]
        captureAnalyticsEvent('chart_puzzle_finished', {
          puzzle_number: today.number,
          solved: feedback.solved,
          guess_count: attempt,
          streak: currentStreak(next.streak, today.number),
          used_wide: savedGame?.usedWide ?? activeStage === 'wide',
        })
      }
    } catch (error) {
      setFailed(true)
      captureAnalyticsEvent('chart_puzzle_guess_failed', {
        puzzle_number: today.number,
        attempt,
        error_kind: dailyGuessErrorKind(error, loadStage),
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-sm text-fg-2">
        {m.chartPuzzle_meta({ number: today.number }, { locale })}
        {streak > 0 && ` · ${m.daily_streak({ current: streak, best: state.streak.best }, { locale })}`}
      </p>

      <ChartExcerptCard
        puzzleNumber={today.number}
        stage={stage}
        wideAvailable={wideAvailable}
        onStageChange={handleStageChange}
      />

      {!over && <ChartPuzzleHintsBar game={game} />}

      {over ? (
        <ChartPuzzleResult today={today} state={state} />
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

const ChartPuzzleResult: FC<{ today: ChartPuzzleToday; state: ChartPuzzleState }> = ({ today, state }) => {
  const locale = useLocale()
  const { data: songs } = useSongs()
  const game = state.games[today.number]!
  const answerDto = game.answer
  const answer = songs?.find((song) => song.id === answerDto?.songId)
  const solved = game.guesses.at(-1)?.solved === true
  const nextAt = new Date(today.nextPuzzleAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })

  const shareText = (url: string, hashtag?: string) =>
    chartPuzzleShareText({
      title: `DXRating ${m.chartPuzzle_title({}, { locale })}`,
      puzzleNumber: today.number,
      game,
      maxGuesses: today.maxGuesses,
      url,
      hashtag,
    })

  const share = async () => {
    const text = shareText(CHART_PUZZLE_SHARE_URL)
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
      // Cancelled or clipboard blocked
    }
    captureAnalyticsEvent('chart_puzzle_shared', {
      puzzle_number: today.number,
      outcome,
      target: native ? 'native' : 'copy',
    })
  }

  const xPostUrl = xPostIntentUrl(shareText(CHART_PUZZLE_X_SHARE_URL, CHART_PUZZLE_HASHTAG))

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
          onClick={() => captureAnalyticsEvent('chart_puzzle_answer_opened', { puzzle_number: today.number })}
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
            {answerDto && (
              <span className="text-xs font-semibold text-fg-2">
                {m.chartPuzzle_answerSheet(
                  { type: sheetTypeLabel(answerDto.type), level: answerDto.level },
                  { locale },
                )}
              </span>
            )}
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
            captureAnalyticsEvent('chart_puzzle_shared', {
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
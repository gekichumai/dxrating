import { coverUrl, type DifficultyEnum } from '@gekichumai/dxdata'
import type { SongCatalog, VersionedSheet } from '@gekichumai/maimai-domain'
import { Link } from '@tanstack/react-router'
import { type FC, type ReactNode, useEffect, useId, useMemo } from 'react'
import { buildSheetPath } from '@/components/sheet/sheetLinks'
import { PracticeButton } from '@/components/practice/PracticeButton'
import { getSheetTypeDisplayName } from '@/components/song/sheetDisplay'
import { useLocale } from '@/i18n/LocaleProvider'
import { type AnalyticsEventProperties, captureAnalyticsEvent, type RatingImportSource } from '@/lib/analytics'
import { DAILY_PUZZLE_FLAG, useFeatureFlag } from '@/lib/featureFlags'
import { useAppContext, useAppContextDXDataVersion } from '@/models/context/useAppContext'
import { DIFFICULTIES } from '@/models/difficulties'
import { m } from '@/paraglide/messages'
import { difficultyInkClassName, difficultyInkStyle } from '@/utils/difficultyInk'
import { buildSessionRecap, type SessionRecap as Recap, type SessionRecapInput } from './recapModel'
import IconMdiCalendarQuestionOutline from '~icons/mdi/calendar-question-outline'
import IconMdiChevronRight from '~icons/mdi/chevron-right'

/** Recaps already reported, so a recap that is shown again (the panel closed and reopened) counts once */
const reported = new Set<string>()

const formatPlayedAt = (timestamp: number, locale: string, now: number) => {
  const sameDay = new Date(timestamp).toDateString() === new Date(now).toDateString()
  try {
    return new Intl.DateTimeFormat(
      locale,
      sameDay
        ? { hour: 'numeric', minute: '2-digit' }
        : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' },
    ).format(timestamp)
  } catch {
    return new Date(timestamp).toLocaleString()
  }
}

const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : '0')

/** A chart on one line: jacket, title, difficulty, type and internal level; `trailing` on the right */
const ChartRow: FC<{ sheet: VersionedSheet; trailing: ReactNode }> = ({ sheet, trailing }) => {
  const locale = useLocale()
  const difficulty = DIFFICULTIES[sheet.difficulty as DifficultyEnum]
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {/* A fixed box with a fill behind the jacket: the row has its height before the image arrives */}
      <img
        src={coverUrl(sheet.songId)}
        alt=""
        width={32}
        height={32}
        decoding="async"
        className="size-8 shrink-0 rounded-[var(--radius-sm)] bg-[var(--glass-inset-bg)] outline outline-1 outline-black/10 -outline-offset-1"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span lang="ja" className="truncate text-sm font-semibold text-fg-1">
          {sheet.title}
        </span>
        <span className="flex gap-x-1.5 text-xs text-fg-2">
          <span
            className={`whitespace-nowrap font-semibold ${difficultyInkClassName}`}
            style={difficultyInkStyle(sheet.difficulty)}
          >
            {difficulty?.title ?? sheet.difficulty}
          </span>
          <span className="whitespace-nowrap">{getSheetTypeDisplayName(sheet.type, locale)}</span>
          <span className="whitespace-nowrap num">{sheet.internalLevelValue.toFixed(1)}</span>
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end text-sm num">{trailing}</span>
    </span>
  )
}

export interface SessionRecapProps {
  /** One per import: the `session_recap_viewed` event is sent once for it */
  id: string
  input: SessionRecapInput
  source: RatingImportSource
  /** The complete catalog the import used */
  catalog: SongCatalog
  trigger: 'manual' | 'automatic'
  /** The import opened its panel on the recap; false when the visitor opened the panel themselves */
  revealed: boolean
  /** The time the recap is read against ("today"); the import's end */
  now: number
}

const LINK_ROW =
  '-mx-1.5 rounded-[var(--radius-md)] px-1.5 py-1 text-fg-1 no-underline outline-offset-[-2px] transition-colors duration-[var(--duration-fast)] hover:bg-black/4 dark:hover:bg-white/6'

const trackLink = (target: AnalyticsEventProperties['session_recap_link_clicked']['target']) =>
  captureAnalyticsEvent('session_recap_link_clicked', { target })

/**
 * "Since your last import": the rating before and after, the new bests, the latest session's plays and one chart to
 * try next. Everything is computed before the first paint from data the import already has, so it renders at its
 * final size.
 */
export const SessionRecap: FC<SessionRecapProps> = ({ id, input, source, catalog, trigger, revealed, now }) => {
  const locale = useLocale()
  const version = useAppContextDXDataVersion()
  const { region } = useAppContext()
  const titleId = useId()
  const recap = useMemo(() => buildSessionRecap({ input, catalog, version, region }), [input, catalog, version, region])
  // The recap mounts after an import has finished, never during hydration, so the flag has had its chance to load
  const dailyPuzzle = useFeatureFlag(DAILY_PUZZLE_FLAG) === true

  useEffect(() => {
    if (reported.has(id)) return
    reported.add(id)
    captureAnalyticsEvent('session_recap_viewed', recapEventProperties(recap, source, trigger, revealed))
  }, [id, recap, source, trigger, revealed])

  const delta = recap.ratingBefore === null ? null : recap.ratingAfter - recap.ratingBefore
  const moreBests = recap.newBestCount - recap.newBests.length

  return (
    <section aria-labelledby={titleId} className="mt-3 flex flex-col gap-3">
      <h3 id={titleId} className="m-0 text-sm font-semibold text-fg-1">
        {m.sessionRecap_title({}, { locale })}
      </h3>
      <dl className="glass-inset m-0 grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1.5 px-3 py-2.5 text-sm">
        <dt className="text-fg-2">{m.home_stats_rating({}, { locale })}</dt>
        <dd className="m-0 flex flex-wrap items-baseline justify-end gap-x-1.5 num">
          {recap.ratingBefore !== null && (
            <>
              <span className="text-fg-2">{recap.ratingBefore}</span>
              <span aria-hidden className="text-fg-2">
                →
              </span>
            </>
          )}
          <strong className="text-base font-semibold text-fg-1">{recap.ratingAfter}</strong>
          {delta !== null && (
            <span className={delta > 0 ? 'font-semibold text-status-positive' : 'text-fg-2'}>
              {delta === 0 ? m.sessionRecap_noChange({}, { locale }) : signed(delta)}
            </span>
          )}
        </dd>
        {recap.session && (
          <>
            <dt className="text-fg-2">{m.sessionRecap_lastSession({}, { locale })}</dt>
            <dd className="m-0 text-right">
              {recap.session.atLeast
                ? m.sessionRecap_playCountAtLeast({ count: recap.session.playCount }, { locale })
                : m.sessionRecap_playCount({ count: recap.session.playCount }, { locale })}
              <span className="text-fg-2"> · {formatPlayedAt(recap.session.lastPlayedAt, locale, now)}</span>
            </dd>
          </>
        )}
      </dl>

      {recap.newBestCount > 0 && (
        <div className="flex flex-col gap-1.5">
          <h4 className="m-0 flex items-baseline justify-between text-xs font-semibold text-fg-2">
            <span>{m.sessionRecap_newBests({}, { locale })}</span>
            <span className="num">{recap.newBestCount}</span>
          </h4>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {recap.newBests.map((best) => (
              <li key={best.sheet.id}>
                <ChartRow
                  sheet={best.sheet}
                  trailing={
                    <>
                      <span className="font-semibold text-fg-1">{best.after.achievementRate.toFixed(4)}%</span>
                      {best.before && best.after.achievementRate > best.before.achievementRate && (
                        <span className="text-xs text-status-positive">
                          +{(best.after.achievementRate - best.before.achievementRate).toFixed(4)}
                        </span>
                      )}
                    </>
                  }
                />
              </li>
            ))}
          </ul>
          {moreBests > 0 && (
            <p className="m-0 text-xs text-fg-2">{m.sessionRecap_moreNewBests({ count: moreBests }, { locale })}</p>
          )}
        </div>
      )}

      {recap.nextTarget && (
        <div className="flex flex-col gap-1.5">
          <h4 className="m-0 text-xs font-semibold text-fg-2">{m.sessionRecap_nextTarget({}, { locale })}</h4>
          <Link
            to={buildSheetPath(recap.nextTarget.sheet)}
            onClick={() => trackLink('next_target')}
            className={LINK_ROW}
          >
            <ChartRow
              sheet={recap.nextTarget.sheet}
              trailing={
                <>
                  <span className="whitespace-nowrap">
                    {recap.nextTarget.currentAchievement === null
                      ? m.recommend_unplayed({}, { locale })
                      : `${recap.nextTarget.currentAchievement.toFixed(4)}%`}
                    {' → '}
                    <strong className="font-semibold">{recap.nextTarget.targetAchievement}%</strong>
                  </span>
                  <span className="text-xs font-semibold text-status-positive">
                    {m.recommend_gain({ gain: recap.nextTarget.gain }, { locale })}
                  </span>
                </>
              }
            />
          </Link>
          <div className="self-start">
            <PracticeButton sheet={recap.nextTarget.sheet} target={recap.nextTarget.targetAchievement} />
          </div>
        </div>
      )}

      {dailyPuzzle && (
        <Link
          to="/daily"
          search={{ from: 'recap' }}
          onClick={() => trackLink('daily_puzzle')}
          className={`flex items-center gap-2.5 ${LINK_ROW}`}
        >
          <span className="flex size-8 shrink-0 items-center justify-center">
            <IconMdiCalendarQuestionOutline aria-hidden="true" className="size-5 text-accent-strong" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-semibold">{m.daily_title({}, { locale })}</span>
            <span className="text-xs text-fg-2">{m.home_features_daily_description({}, { locale })}</span>
          </span>
          <IconMdiChevronRight aria-hidden="true" className="size-5 shrink-0 text-fg-2" />
        </Link>
      )}
    </section>
  )
}

export function recapEventProperties(
  recap: Recap,
  source: RatingImportSource,
  trigger: 'manual' | 'automatic',
  revealed: boolean,
): AnalyticsEventProperties['session_recap_viewed'] {
  return {
    source,
    trigger,
    opened_by: revealed ? 'import' : 'visitor',
    rating_after: recap.ratingAfter,
    ...(recap.ratingBefore !== null && { rating_delta: recap.ratingAfter - recap.ratingBefore }),
    new_best_count: recap.newBestCount,
    ...(recap.session && { session_play_count: recap.session.playCount }),
    has_next_target: recap.nextTarget !== null,
  }
}
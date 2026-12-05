import { DAILY_PUZZLE_MAX_GUESSES, dailyPuzzleNumberAt } from '@gekichumai/maimai-domain'
import { Link } from '@tanstack/react-router'
import { type FC, useState } from 'react'
import IconMdiCalendarCheckOutline from '~icons/mdi/calendar-check-outline'
import IconMdiCalendarQuestionOutline from '~icons/mdi/calendar-question-outline'
import IconMdiChevronRight from '~icons/mdi/chevron-right'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { useLocale } from '@/i18n/LocaleProvider'
import { DAILY_PUZZLE_FLAG, useFeatureFlagAtMount } from '@/lib/featureFlags'
import { m } from '@/paraglide/messages'
import { readDailyPuzzleState } from './dailyPuzzleState'

/** Guesses it took to solve today's puzzle on this device, or null. Reads the clock and localStorage: browser only */
const solvedTodayIn = (): number | null => {
  const game = readDailyPuzzleState().games[dailyPuzzleNumberAt(Date.now())]
  return game?.answerSongId && game.guesses.at(-1)?.solved ? game.guesses.length : null
}

/**
 * Today's puzzle on /rating (gekichumai/meta#99): one row under the records' tools while the puzzle's flag is on,
 * linking with `?from=rating`. The calculator renders in the browser only, so reading this device's game never meets
 * hydration. Whether it shows is decided once, at mount: on phones the records table follows the tools column, and a
 * row appearing when the flag loads would push the table and its switches down under the reader's finger.
 */
export const DailyPuzzleRatingEntry: FC = () => {
  const locale = useLocale()
  const enabled = useFeatureFlagAtMount(DAILY_PUZZLE_FLAG)
  const [solvedIn] = useState(solvedTodayIn)
  if (!enabled) return null
  const Icon = solvedIn === null ? IconMdiCalendarQuestionOutline : IconMdiCalendarCheckOutline
  return (
    <Link
      to="/daily"
      search={{ from: 'rating' }}
      className="mt-4 block w-full rounded-[var(--radius-lg)] text-fg-1 no-underline"
    >
      <MaterialSurface className="flex items-center gap-2.5 px-4 py-2.5 transition-colors duration-[var(--duration-fast)] hover:bg-black/4 dark:hover:bg-white/6">
        <Icon aria-hidden className="size-5 shrink-0 text-accent-strong" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold">{m.daily_title({}, { locale })}</span>
          <span className="text-xs text-fg-2 text-pretty">
            {solvedIn === null
              ? m.home_features_daily_description({}, { locale })
              : m.daily_solved({ guesses: solvedIn, max: DAILY_PUZZLE_MAX_GUESSES }, { locale })}
          </span>
        </span>
        <IconMdiChevronRight aria-hidden className="size-5 shrink-0 text-fg-2" />
      </MaterialSurface>
    </Link>
  )
}
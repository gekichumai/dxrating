import { DAILY_PUZZLE_MAX_GUESSES } from '@gekichumai/maimai-domain'
import { Link } from '@tanstack/react-router'
import type { FC } from 'react'
import IconMdiChevronRight from '~icons/mdi/chevron-right'
import IconMdiMusicNoteEighth from '~icons/mdi/music-note-eighth'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { isChartPuzzleEnabled } from './chartPuzzleState'

/**
 * The song puzzle's link to the chart puzzle (gekichumai/meta#99): shown while playing and after the result, and only
 * while the chart puzzle is on. The chart puzzle reports `entry: 'daily'` with its view.
 */
export const DailyChartPuzzleEntry: FC = () => {
  const locale = useLocale()
  if (!isChartPuzzleEnabled()) return null
  return (
    <Link
      to="/daily/chart"
      search={{ from: 'daily' }}
      className="block w-full rounded-[var(--radius-lg)] text-fg-1 no-underline"
    >
      <MaterialSurface className="flex items-center gap-2.5 px-4 py-2.5 transition-colors duration-[var(--duration-fast)] hover:bg-black/4 dark:hover:bg-white/6">
        <IconMdiMusicNoteEighth aria-hidden className="size-5 shrink-0 text-accent-strong" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold">{m.chartPuzzle_title({}, { locale })}</span>
          <span className="text-xs text-fg-2 text-pretty">
            {m.chartPuzzle_description({ max: DAILY_PUZZLE_MAX_GUESSES }, { locale })}
          </span>
        </span>
        <IconMdiChevronRight aria-hidden className="size-5 shrink-0 text-fg-2" />
      </MaterialSurface>
    </Link>
  )
}
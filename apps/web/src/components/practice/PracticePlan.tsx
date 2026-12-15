import { coverUrl, type DifficultyEnum } from '@gekichumai/dxdata'
import { Link } from '@tanstack/react-router'
import { useId } from 'react'
import IconMdiClose from '~icons/mdi/close'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { buildSheetPath } from '@/components/sheet/sheetLinks'
import { getSheetTypeDisplayName } from '@/components/song/sheetDisplay'
import { useLocale } from '@/i18n/LocaleProvider'
import { DIFFICULTIES } from '@/models/difficulties'
import { m } from '@/paraglide/messages'
import { difficultyInkClassName, difficultyInkStyle } from '@/utils/difficultyInk'
import { goalProgress, PRACTICE_LIMIT, practiceSheet } from './model'
import { SharePractice } from './SharePractice'
import { targetLabel } from './targetLabel'
import { usePractice } from './usePractice'

export function PracticePlan() {
  const locale = useLocale()
  const titleId = useId()
  const { goals, ready, catalog, region, remove, score, record } = usePractice()
  if (!ready || !catalog || !goals.length) return null

  // A retired chart can still be removed. Only send available chart IDs and targets to the sharing surface.
  const rows = goals.map((goal) => ({ goal, sheet: practiceSheet(catalog, region, goal.sheetId) }))
  const shareable = rows.flatMap(({ goal, sheet }) => (sheet ? [{ sheetId: goal.sheetId, target: goal.target }] : []))
  return (
    <section data-attr="practice-plan" className="section-stack min-w-0" aria-labelledby={titleId}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 px-1">
        <div>
          <h2 id={titleId} className="section-title m-0">
            {m.practice_title({}, { locale })}{' '}
            <span className="text-sm text-fg-2 num">
              {goals.length}/{PRACTICE_LIMIT}
            </span>
          </h2>
          <p className="m-0 text-xs text-fg-2">{m.practice_local({}, { locale })}</p>
        </div>
        {shareable.length === goals.length && <SharePractice goals={shareable} />}
      </div>
      <MaterialSurface as="ol" className="m-0 list-none p-1">
        {rows.map(({ goal, sheet }) => {
          const current = score(goal.sheetId)
          const { reached, improvement } = goalProgress(goal, current, record(goal.sheetId))
          const title = sheet?.title ?? m.practice_unavailable({}, { locale })
          return (
            <li key={goal.sheetId} className="flex items-center">
              {sheet ? (
                <Link
                  to={buildSheetPath(sheet)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[var(--radius-md)] px-2 py-2 text-sm text-fg-1 no-underline hover:bg-black/4 dark:hover:bg-white/6"
                >
                  <img
                    src={coverUrl(sheet.songId)}
                    alt=""
                    width={44}
                    height={44}
                    className="size-11 shrink-0 rounded-[var(--radius-sm)] bg-[var(--glass-inset-bg)]"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <strong lang="ja" className="truncate font-semibold">
                        {title}
                      </strong>
                      <span className="flex flex-wrap gap-x-1.5 text-xs text-fg-2">
                        <span
                          className={`font-semibold ${difficultyInkClassName}`}
                          style={difficultyInkStyle(sheet.difficulty)}
                        >
                          {DIFFICULTIES[sheet.difficulty as DifficultyEnum]?.title ?? sheet.difficulty}
                        </span>
                        <span>{getSheetTypeDisplayName(sheet.type, locale)}</span>
                        <span className="num">{sheet.internalLevelValue.toFixed(1)}</span>
                      </span>
                    </span>
                    <span className="flex flex-wrap items-baseline gap-x-2 text-xs num sm:shrink-0 sm:flex-col sm:items-end sm:text-sm">
                      <span className="text-fg-2">
                        {current === null ? m.recommend_unplayed({}, { locale }) : `${current.toFixed(4)}%`}
                        {' → '}
                        <strong className="text-fg-1">{targetLabel(goal.target, locale)}</strong>
                      </span>
                      {(reached || improvement !== null) && (
                        <span className="flex flex-wrap gap-x-1.5 font-semibold text-status-positive">
                          {reached && <span>{m.practice_reached({}, { locale })}</span>}
                          {improvement !== null && <span>+{improvement.toFixed(4)}</span>}
                        </span>
                      )}
                    </span>
                  </span>
                </Link>
              ) : (
                <span className="flex-1 px-2 text-sm text-fg-2">{title}</span>
              )}
              <button
                type="button"
                data-attr="practice-remove"
                aria-label={`${m.practice_remove({}, { locale })} · ${title}`}
                className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border-0 bg-transparent text-fg-2 hover:bg-black/4 hover:text-fg-1 dark:hover:bg-white/6"
                onClick={() => remove(goal.sheetId)}
              >
                <IconMdiClose className="size-4" aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </MaterialSurface>
    </section>
  )
}
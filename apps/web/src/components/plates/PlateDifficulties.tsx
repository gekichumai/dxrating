import { DifficultyEnum } from '@gekichumai/dxdata'
import type { PlateKind } from '@gekichumai/maimai-domain'
import { useState } from 'react'
import { difficultyTextClassName, difficultyTextStyle } from '@/components/completion/TableChrome'
import { PracticeAction } from '@/components/practice/PracticeButton'
import { platePracticeTarget, practiceSheet } from '@/components/practice/model'
import type { usePractice } from '@/components/practice/usePractice'
import { useLocale } from '@/i18n/LocaleProvider'
import { DIFFICULTIES } from '@/models/difficulties'
import { m } from '@/paraglide/messages'
import type { PlateChartStatus, PlatePageSheet } from './plateData'

/** Selecting a difficulty only expands this row. All rows share the page's single save subscription. */
export function PlateDifficulties({
  kind,
  sheets,
  met,
  practice,
}: {
  kind: PlateKind
  sheets: readonly PlatePageSheet[]
  met: PlateChartStatus['met']
  practice: ReturnType<typeof usePractice> | null
}) {
  const locale = useLocale()
  const [selected, setSelected] = useState<string | null>(null)
  const current = sheets.find((sheet) => sheet.id === selected)
  const active = current && practice?.catalog && practiceSheet(practice.catalog, practice.region, current.id)
  return (
    <>
      <div className="flex flex-wrap gap-1 shrink-0 basis-full xs:basis-auto ps-[52px] xs:ps-0">
        {sheets.map((sheet) => {
          const done = met.get(sheet.id)
          const style = DIFFICULTIES[sheet.difficulty]
          const title = `${style?.title ?? sheet.difficulty} ${sheet.level}${done ? ` · ${m.plates_done({}, { locale })}` : ''}`
          const available = practice?.catalog && practiceSheet(practice.catalog, practice.region, sheet.id)
          const expanded = active?.id === sheet.id
          const label = available ? `${title} · ${available.title} · ${m.practice_title({}, { locale })}` : title
          return (
            <button
              key={sheet.id}
              type="button"
              disabled={!available}
              data-attr="plate-practice-sheet"
              title={label}
              aria-label={label}
              aria-expanded={available ? expanded : undefined}
              onClick={() => setSelected(expanded ? null : sheet.id)}
              className={`min-w-8 px-1 h-6 rounded-[var(--radius-sm)] text-xs font-semibold num inline-flex items-center justify-center border bg-transparent ${
                available ? 'cursor-pointer hover:underline' : ''
              } ${expanded ? 'outline outline-2 outline-offset-1 outline-accent-strong' : ''} ${
                sheet.difficulty === DifficultyEnum.ReMaster ? 'border-dashed' : 'border-solid'
              } ${done ? '' : difficultyTextClassName}`}
              style={
                done
                  ? { backgroundColor: style?.solid, borderColor: style?.solid, color: '#fff' }
                  : { ...difficultyTextStyle(sheet.difficulty), borderColor: style?.color }
              }
            >
              {sheet.level}
            </button>
          )
        })}
      </div>
      {active && current && practice && (
        <div className="flex basis-full flex-wrap items-center justify-end gap-x-2 text-sm text-fg-2">
          <span>{DIFFICULTIES[current.difficulty]?.title ?? current.difficulty}</span>
          <PracticeAction
            sheet={active}
            practice={practice}
            target={met.get(current.id) ? undefined : platePracticeTarget(kind)}
            showTarget
          />
        </div>
      )}
    </>
  )
}
import type { VersionedSheet } from '@gekichumai/maimai-domain'
import toast from 'react-hot-toast'
import IconMdiPlaylistPlus from '~icons/mdi/playlist-plus'
import IconMdiPlaylistCheck from '~icons/mdi/playlist-check'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { nextPracticeTarget, practiceSheet, type PracticeObjective } from './model'
import { targetLabel } from './targetLabel'
import { usePractice } from './usePractice'

interface ButtonProps {
  sheet: VersionedSheet
  target?: PracticeObjective
  showTarget?: boolean
}

export function PracticeButton(props: ButtonProps) {
  const practice = usePractice()
  return <PracticeAction practice={practice} {...props} />
}

/** A long recommendation list subscribes to the save once, above the rows. */
export function PracticeAction({
  practice,
  sheet,
  target,
  showTarget = target === undefined,
  compact,
}: ButtonProps & {
  practice: ReturnType<typeof usePractice>
  compact?: boolean
}) {
  const locale = useLocale()
  const { goals, ready, catalog, region, score, add, remove } = practice
  if (!ready || !catalog || !practiceSheet(catalog, region, sheet.id)) return null
  const pinned = goals.find((goal) => goal.sheetId === sheet.id)
  const objective = pinned?.target ?? target ?? nextPracticeTarget(score(sheet.id))
  const display = targetLabel(objective, locale)
  const label = pinned ? m.practice_remove({}, { locale }) : m.practice_pin({}, { locale })
  const caption = pinned ? m.practice_pinned({}, { locale }) : label
  const Icon = pinned ? IconMdiPlaylistCheck : IconMdiPlaylistPlus
  return (
    <button
      type="button"
      data-attr="practice-pin"
      aria-label={`${pinned ? caption + ' · ' : ''}${label} · ${sheet.title} · ${display}`}
      title={label}
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-md)] border-0 bg-transparent px-2 text-sm font-semibold font-inherit text-accent-strong cursor-pointer hover:bg-black/4 dark:hover:bg-white/6"
      onClick={() => {
        if (pinned) {
          remove(sheet.id)
        } else if (!add([{ sheetId: sheet.id, target: objective }])) {
          toast.error(m.practice_full({}, { locale }))
        } else {
          toast.success(m.practice_pinned({}, { locale }))
        }
      }}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      {!compact && caption}
      {!compact && showTarget && <span className="num">{display}</span>}
    </button>
  )
}
import { type DifficultyEnum } from '@gekichumai/dxdata'
import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import IconMdiLink from '~icons/mdi/link-variant'
import IconMdiClose from '~icons/mdi/close'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { buildSheetPath } from '@/components/sheet/sheetLinks'
import { getSheetTypeDisplayName } from '@/components/song/sheetDisplay'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { asyncHandler } from '@/lib/rejections'
import { DIFFICULTIES } from '@/models/difficulties'
import { m } from '@/paraglide/messages'
import { PRACTICE_LIMIT, practiceSheet, type PracticeTarget } from './model'
import { practiceLink, readPracticeLink } from './practiceLink'
import { targetLabel } from './targetLabel'
import { usePractice } from './usePractice'

const linkStyle =
  'inline-flex min-h-11 items-center justify-center gap-1.5 px-2 border-0 bg-transparent text-sm font-semibold text-accent-strong font-inherit cursor-pointer rounded-[var(--radius-md)] hover:bg-black/4 dark:hover:bg-white/6'

export function SharePractice({ goals }: { goals: readonly PracticeTarget[] }) {
  const locale = useLocale()
  const [manual, setManual] = useState('')
  const link = practiceLink(typeof window === 'undefined' ? '' : window.location.origin, goals, locale)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
    } catch {
      setManual(link)
      return
    }
    setManual('')
    toast.success(m.sheet_copyLink_toastSuccess({}, { locale }))
    captureAnalyticsEvent('practice_share', { action: 'copied', goal_count: goals.length })
  }
  return (
    <>
      <button type="button" className={linkStyle} data-attr="practice-copy" onClick={asyncHandler(copy)}>
        <IconMdiLink className="size-4" aria-hidden="true" />
        {m.practice_share({}, { locale })}
      </button>
      {manual === link && (
        <input
          readOnly
          className="w-full box-border p-2"
          value={link}
          aria-label={m.sheet_copyLink_tooltip({}, { locale })}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </>
  )
}

export function SharedPracticePreview() {
  const hash = useRouterState({ select: (state) => state.location.hash })
  const targets = readPracticeLink(hash)
  return targets === null ? null : <Preview key={hash} targets={targets} />
}

function Preview({ targets }: { targets: readonly PracticeTarget[] }) {
  const locale = useLocale()
  const { goals, ready, catalog, region, add } = usePractice()
  const navigate = useNavigate()
  const dismiss = asyncHandler(() => navigate({ to: '/me/recommend', hash: '', replace: true }))
  const rows = targets.map((target) => ({
    ...target,
    sheet: catalog && practiceSheet(catalog, region, target.sheetId),
  }))
  const valid = ready && rows.length > 0 && rows.every((row) => row.sheet)
  const seen = useRef(false)
  useEffect(() => {
    if (!valid || seen.current) return
    seen.current = true
    captureAnalyticsEvent('practice_share', { action: 'opened', goal_count: targets.length })
  }, [valid, targets.length])

  if (!ready) return null
  const missing = targets.filter((target) => !goals.some((goal) => goal.sheetId === target.sheetId))
  const fits = goals.length + missing.length <= PRACTICE_LIMIT
  const accept = () => {
    if (!add(missing)) {
      toast.error(m.practice_full({}, { locale }))
      return
    }
    captureAnalyticsEvent('practice_share', { action: 'accepted', goal_count: missing.length })
    toast.success(m.practice_pinned({}, { locale }))
    dismiss()
  }

  return (
    <MaterialSurface as="section" className="px-4 pb-3 pt-1" data-attr="practice-preview">
      <div className="flex items-center justify-between gap-2">
        <h2 className="section-title m-0">{m.practice_shared({}, { locale })}</h2>
        <button
          type="button"
          className={linkStyle + ' min-w-11'}
          aria-label={m.global_dialog_close({}, { locale })}
          onClick={dismiss}
        >
          <IconMdiClose aria-hidden="true" className="size-5" />
        </button>
      </div>
      {valid ? (
        <>
          <ul className="m-0 list-none p-0">
            {rows.map(
              ({ sheet, sheetId, target }) =>
                sheet && (
                  <li key={sheetId} className="flex items-center justify-between gap-3 text-sm">
                    <Link
                      to={buildSheetPath(sheet)}
                      className="inline-flex min-w-0 min-h-11 flex-col justify-center text-fg-1 no-underline hover:underline"
                    >
                      <strong lang="ja" className="truncate">
                        {sheet.title}
                      </strong>
                      <span className="text-xs text-fg-2">
                        {getSheetTypeDisplayName(sheet.type, locale)} ·{' '}
                        {DIFFICULTIES[sheet.difficulty as DifficultyEnum]?.title ?? sheet.difficulty}
                      </span>
                    </Link>
                    <span className="num font-semibold text-right">{targetLabel(target, locale)}</span>
                  </li>
                ),
            )}
          </ul>
          <p className="text-sm my-2 text-fg-2">
            {!fits
              ? m.practice_full({}, { locale })
              : missing.length === 0
                ? m.practice_pinned({}, { locale })
                : m.practice_keep({}, { locale })}
          </p>
          {fits && missing.length > 0 && (
            <button type="button" className={linkStyle} data-attr="practice-accept" onClick={accept}>
              {m.practice_accept({}, { locale })}
            </button>
          )}
        </>
      ) : (
        <p className="text-sm m-0 text-fg-2">{m.practice_invalidLink({}, { locale })}</p>
      )}
    </MaterialSurface>
  )
}
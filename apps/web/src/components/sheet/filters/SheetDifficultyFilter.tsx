import type { DifficultyEnum } from '@gekichumai/dxdata'
import { ButtonBase, Chip } from '@mui/material'
import { type FC, useMemo } from 'react'
import MdiAutoFix from '~icons/mdi/auto-fix'
import { type Control, useController } from 'react-hook-form'
import { LongPressCallbackReason, useLongPress } from 'use-long-press'
import { GestureHint } from '../../global/GestureHint'
import type { SheetSortFilterForm } from '../SheetSortFilter'
import { SheetFilterSection } from './SheetFilterSection'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { SHEET_DIFFICULTIES, SHEET_DIFFICULTY_NAMES } from '../sheetDifficultyPreference'

const SheetDifficultyFilterInputDifficulty = ({
  difficulty,
  selected,
  onToggle,
  onOnly,
}: {
  difficulty: DifficultyEnum
  selected: boolean
  onToggle: () => void
  onOnly: () => void
}) => {
  const bind = useLongPress(onOnly, {
    threshold: 300,
    captureEvent: true,
    cancelOnMovement: true,
    onCancel: (_, meta) => {
      if (meta.reason === LongPressCallbackReason.CancelledByRelease) {
        onToggle()
      }
    },
  })

  return (
    <ButtonBase
      {...bind()}
      aria-pressed={selected}
      className="rounded-lg overflow-hidden"
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        // Shift+Enter is the keyboard path to "select only", which pointers get by holding
        if (e.shiftKey) onOnly()
        else onToggle()
      }}
      focusRipple
    >
      <Chip
        label={SHEET_DIFFICULTY_NAMES[difficulty]}
        color={selected ? 'primary' : 'default'}
        // Filled when selected, outlined when not: the state does not rest on colour alone
        variant={selected ? 'filled' : 'outlined'}
        size="small"
        className="!rounded-lg"
      />
    </ButtonBase>
  )
}

const SheetDifficultyFilterInput = ({
  value,
  auto,
  onChange,
  onAuto,
}: {
  value: DifficultyEnum[]
  auto: boolean
  onChange: (value: DifficultyEnum[]) => void
  onAuto: () => void
}) => {
  const locale = useLocale()
  const allEnums = useMemo(
    () =>
      SHEET_DIFFICULTIES.map((v) => ({
        id: v,
        selected: value.includes(v),
      })),
    [value],
  )

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* "Auto" is a mode, not a difficulty: on, the chips beside it show what it picked for this visitor */}
      <ButtonBase
        aria-pressed={auto}
        className="rounded-lg overflow-hidden"
        // Also while it is on: it brings back Auto's level range after one was entered by hand
        onClick={onAuto}
        focusRipple
      >
        <Chip
          icon={<MdiAutoFix aria-hidden="true" />}
          label={m.sheet_filter_difficulty_auto({}, { locale })}
          color={auto ? 'primary' : 'default'}
          variant={auto ? 'filled' : 'outlined'}
          size="small"
          className="!rounded-lg"
        />
      </ButtonBase>
      <span aria-hidden="true" className="h-5 w-px bg-[var(--glass-border)]" />
      {allEnums.map((e) => (
        <SheetDifficultyFilterInputDifficulty
          key={e.id}
          difficulty={e.id}
          selected={e.selected}
          onToggle={() => {
            const toggled = !e.selected

            if (toggled) {
              onChange([...value, e.id])
            } else {
              if (value.length === 1) {
                onChange([...SHEET_DIFFICULTIES])
              } else {
                onChange(value.filter((k) => k !== e.id))
              }
            }
          }}
          onOnly={() => {
            onChange([e.id])
          }}
        />
      ))}
    </div>
  )
}

/**
 * Where the difficulties shown come from: "Auto", the visitor's own choice kept in this browser, or the link that
 * opened the list (which is neither: it holds until the visitor changes a difficulty, and is never stored)
 */
export type SheetDifficultiesSource = 'auto' | 'choice' | 'link'

/**
 * The difficulties the list shows. Unlike the other filters, the choice is kept in this browser (SheetSortFilter),
 * and until the visitor makes one the list follows "Auto": picking a difficulty by hand leaves it, the Auto chip or
 * the section's reset returns to it.
 */
export const SheetDifficultyFilter: FC<{
  control: Control<SheetSortFilterForm>
  from: SheetDifficultiesSource
  onChoose: (difficulties: DifficultyEnum[]) => void
  /** The Auto chip: Auto for the difficulties and the level range */
  onAuto: () => void
  /** The section's reset: Auto for the difficulties alone */
  onReset: () => void
}> = ({ control, from, onChoose, onAuto, onReset }) => {
  const locale = useLocale()
  const {
    field: { value },
  } = useController<SheetSortFilterForm, 'filters.difficulties'>({
    control,
    name: 'filters.difficulties',
  })
  return (
    <SheetFilterSection
      titleLeft={m.sheet_filter_difficulty_title({}, { locale })}
      titleRight={
        <>
          <GestureHint gesture="tap" description={m.sheet_filter_difficulty_gestureHint_tap({}, { locale })} />
          <GestureHint gesture="tap-hold" description={m.sheet_filter_difficulty_gestureHint_tapHold({}, { locale })} />
        </>
      }
      reset={onReset}
    >
      <div className="flex flex-col gap-2">
        <SheetDifficultyFilterInput value={value} auto={from === 'auto'} onChange={onChoose} onAuto={onAuto} />
        {/* A link's difficulties are not the visitor's and are not kept: no caption claims they are */}
        {from !== 'link' && (
          <p className="m-0 text-xs text-fg-2 text-pretty">
            {from === 'auto'
              ? m.sheet_filter_difficulty_autoDescription({}, { locale })
              : m.sheet_filter_difficulty_chosenDescription({}, { locale })}
          </p>
        )}
      </div>
    </SheetFilterSection>
  )
}
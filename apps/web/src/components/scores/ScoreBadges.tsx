import type { ComboFlag, SyncFlag } from '@gekichumai/maimai-domain'
import { TypeEnum } from '@gekichumai/dxdata'
import clsx from 'clsx'
import type { CSSProperties, FC } from 'react'
import { achievementRankLabel, COMBO_LABELS, SYNC_LABELS } from '@/components/completion/completion'
import { getSheetTypeAltText } from '@/components/sheet/sheetTypeAssets'
import { SHEET_TYPE_BADGE_LABELS } from '@/components/song/sheetDisplay'
import { FixedWidthText } from '@/components/global/FixedWidthText'
import { useLocale } from '@/i18n/LocaleProvider'
import { DIFFICULTIES, DIFFICULTY_SHORT_TITLES } from '@/models/difficulties'

/**
 * Score badges shared with the iOS app (DesignSystem/DXBadges.swift and ChartIndicators.swift): the same words and
 * fills, so a lamp, rank or chart type reads the same on both. Every solid fill carries its label at 4.5:1 or more, and
 * the fills are the same in light and dark themes, like the game's own plates.
 */

const BADGE =
  'inline-flex h-[18px] shrink-0 items-center rounded-[var(--radius-sm)] px-1.5 text-[11px] leading-none font-extrabold tracking-[0.02em] whitespace-nowrap num'

const COMBO_FILLS: Record<NonNullable<ComboFlag>, string> = {
  fc: '#15803D',
  fcp: '#15803D',
  ap: '#A16207',
  app: '#A16207',
}
const SYNC_FILLS: Record<NonNullable<SyncFlag>, string> = {
  sync: '#4B5563',
  fs: '#1D4ED8',
  fsp: '#1D4ED8',
  fsd: '#B45309',
  fsdp: '#B45309',
}

/** A combo lamp (FC, FC+, AP, AP+) and a sync lamp (SYNC, FS, FS+, FDX, FDX+), each labelled */
export const LampBadges: FC<{ comboFlag?: ComboFlag | null; syncFlag?: SyncFlag | null; className?: string }> = ({
  comboFlag,
  syncFlag,
  className,
}) => {
  if (!comboFlag && !syncFlag) return null
  return (
    <span className={clsx('inline-flex items-center gap-1', className)}>
      {comboFlag && (
        <span className={clsx(BADGE, 'text-white')} style={{ backgroundColor: COMBO_FILLS[comboFlag] }}>
          {COMBO_LABELS[comboFlag]}
        </span>
      )}
      {syncFlag && (
        <span className={clsx(BADGE, 'text-white')} style={{ backgroundColor: SYNC_FILLS[syncFlag] }}>
          {SYNC_LABELS[syncFlag]}
        </span>
      )}
    </span>
  )
}

const rankColors = (rank: string): { fill: string; ink: string } => {
  if (rank === 'SSS' || rank === 'SSS+') return { fill: '#B7791F', ink: '#1C1300' }
  if (rank.startsWith('S')) return { fill: '#B45309', ink: '#FFFFFF' }
  return { fill: '#6B7280', ink: '#FFFFFF' }
}

/** The achievement rank (SSS+, SS, AAA…): gold for SSS and up, amber for S to SS+, grey below */
export const RankBadge: FC<{ achievementRate: number; className?: string }> = ({ achievementRate, className }) => {
  const rank = achievementRankLabel(achievementRate)
  const { fill, ink } = rankColors(rank)
  return (
    <span className={clsx(BADGE, className)} style={{ backgroundColor: fill, color: ink }}>
      {rank}
    </span>
  )
}

/**
 * DX or STD, in the colours of the game's own chart-type plates (tokens.css --chart-type-*, from
 * packages/maimai-domain/src/chart-type-colors.ts): DX is the white でらっくす plate with the blue outline and
 * multicoloured lettering, STD the solid blue plate. Both plates look the same in light and dark themes.
 */
export const SheetTypeBadge: FC<{ type: TypeEnum; className?: string }> = ({ type, className }) => {
  const locale = useLocale()
  const label = getSheetTypeAltText(type, locale)
  if (type === TypeEnum.DX) {
    return (
      <span
        className={clsx(
          BADGE,
          'bg-chart-dx-plate border-[1.5px] border-solid border-chart-dx-outline px-[5px]',
          className,
        )}
        title={label}
      >
        <span aria-hidden className="dx-lettering-on-plate">
          {SHEET_TYPE_BADGE_LABELS[TypeEnum.DX]}
        </span>
        <span className="sr-only">{label}</span>
      </span>
    )
  }
  return (
    <span
      className={clsx(
        BADGE,
        type === TypeEnum.STD ? 'bg-chart-std text-chart-std-ink' : 'bg-[#6B21A8] text-white',
        className,
      )}
      title={label}
    >
      <span aria-hidden>{SHEET_TYPE_BADGE_LABELS[type]}</span>
      <span className="sr-only">{label}</span>
    </span>
  )
}

/** Utage sheets carry their 【…】 label as the difficulty; the pill shows 宴 and keeps the label for screen readers */
const UTAGE_SHORT_TITLE = '宴'
/** The widest internal level, with tabular numbers: every constant segment takes this width */
const LEVEL_WIDTH_SAMPLE = '00.0'

/**
 * The difficulty name on its solid colour, followed by the internal level on a tint of the same colour, like the iOS
 * app's two-tone difficulty pill. Both halves have a fixed width (the longest short name, the widest level), so in a
 * list the level and whatever follows the pill line up on every row. Short names (BAS … Re:MAS) keep it compact; the
 * full name is in the title and read out to screen readers.
 */
export const DifficultyLevelBadge: FC<{
  difficulty: string
  level: string
  className?: string
  /** On the level half, e.g. to hide it where the level has a column of its own */
  levelClassName?: string
}> = ({ difficulty, level, className, levelClassName }) => {
  const entry = DIFFICULTIES[difficulty as keyof typeof DIFFICULTIES]
  const solid = entry?.solid ?? '#6B7280'
  const fullTitle = entry?.title ?? difficulty
  const shortTitle = entry?.shortTitle ?? UTAGE_SHORT_TITLE
  return (
    <span
      className={clsx(
        'inline-flex h-[18px] shrink-0 items-stretch overflow-hidden rounded-[var(--radius-sm)] border border-solid text-[11px] leading-none font-extrabold whitespace-nowrap',
        'border-[var(--difficulty-solid)]',
        className,
      )}
      style={{ '--difficulty-solid': solid } as CSSProperties}
      title={`${fullTitle} ${level}`}
    >
      <span aria-hidden className="flex items-center bg-[var(--difficulty-solid)] px-1.5 tracking-[0.02em] text-white">
        <FixedWidthText
          text={shortTitle}
          sizers={[...DIFFICULTY_SHORT_TITLES, UTAGE_SHORT_TITLE]}
          className="justify-items-center"
        />
      </span>
      <span
        aria-hidden
        className={clsx(
          'flex items-center px-1.5 text-fg-1 num bg-[color-mix(in_oklab,var(--difficulty-solid)_14%,transparent)] dark:bg-[color-mix(in_oklab,var(--difficulty-solid)_30%,transparent)]',
          levelClassName,
        )}
      >
        <FixedWidthText text={level} sizers={[LEVEL_WIDTH_SAMPLE]} className="justify-items-end" />
      </span>
      <span className="sr-only">{`${fullTitle} ${level}`}</span>
    </span>
  )
}
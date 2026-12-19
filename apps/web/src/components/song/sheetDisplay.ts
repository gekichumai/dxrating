import { type DifficultyEnum, TypeEnum } from '@gekichumai/dxdata'
import type { PlainMessage } from '@/i18n/message'
import { m } from '@/paraglide/messages'
import type { SupportedLocale } from '@/setup/locale'
import { DIFFICULTIES } from '../../models/difficulties'

/**
 * A chart type's full name (Standard / DX, スタンダード / でらっくす, 标准 / DX, UTAGE / 宴, Buddy / バディ …), the one
 * the catalog gives. Text, headings, filters, breadcrumbs, list meta lines, alt text and SEO all use it.
 */
const SHEET_TYPE_NAMES = {
  [TypeEnum.DX]: m.song_type_dx,
  [TypeEnum.STD]: m.song_type_std,
  [TypeEnum.UTAGE]: m.song_type_utage,
  [TypeEnum.UTAGE2P]: m.song_type_utage2p,
} satisfies Record<TypeEnum, PlainMessage>

/**
 * The short codes of compact, fixed-width type badges and of the chart code on share images. They are the same in
 * every language, like the game's own plates. Anything that is not a badge says the full name instead.
 */
export const SHEET_TYPE_BADGE_LABELS: Record<TypeEnum, string> = {
  [TypeEnum.DX]: 'DX',
  [TypeEnum.STD]: 'STD',
  [TypeEnum.UTAGE]: '宴',
  [TypeEnum.UTAGE2P]: '宴 2P',
}

/** A type the catalog has no name for (a newer dxdata, a new NET type) shows its raw id rather than throwing */
export function getSheetTypeDisplayName(type: TypeEnum | string, locale: SupportedLocale) {
  return SHEET_TYPE_NAMES[type as TypeEnum]?.({}, { locale }) ?? String(type)
}

/** A difficulty as the game spells it (Re:MASTER, not REMASTER); an utage chart's 【…】 label as it is */
export function getDifficultyTitle(difficulty: DifficultyEnum | string) {
  return DIFFICULTIES[difficulty as DifficultyEnum]?.title ?? difficulty
}

export function getSheetTitleLabel(
  sheet: {
    type: TypeEnum
    difficulty: DifficultyEnum | string
  },
  locale: SupportedLocale,
) {
  return `${getSheetTypeDisplayName(sheet.type, locale)} ${getDifficultyTitle(sheet.difficulty)}`
}

export function getSheetPageTitle(
  song: {
    title: string
  },
  sheet: {
    type: TypeEnum
    difficulty: DifficultyEnum | string
  },
  locale: SupportedLocale,
) {
  return `${song.title} [${getSheetTitleLabel(sheet, locale)}] - DXRating`
}
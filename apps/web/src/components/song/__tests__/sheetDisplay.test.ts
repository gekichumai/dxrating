import { DifficultyEnum, TypeEnum } from '@gekichumai/dxdata'
import { describe, expect, it } from 'vite-plus/test'
import { m } from '@/paraglide/messages'
import { SUPPORTED_LOCALES } from '@/setup/locale'
import {
  getDifficultyTitle,
  getSheetPageTitle,
  getSheetTitleLabel,
  getSheetTypeDisplayName,
  SHEET_TYPE_BADGE_LABELS,
} from '../sheetDisplay'

describe('sheet display labels', () => {
  it('formats page-title sheet labels with player-facing names', () => {
    expect(getSheetTitleLabel({ type: TypeEnum.DX, difficulty: DifficultyEnum.ReMaster }, 'en')).toBe('DX Re:MASTER')
    expect(getSheetTitleLabel({ type: TypeEnum.STD, difficulty: DifficultyEnum.Master }, 'en')).toBe('Standard MASTER')
    expect(getSheetTitleLabel({ type: TypeEnum.UTAGE2P, difficulty: '【協】' }, 'en')).toBe('Buddy 【協】')
    expect(getSheetTitleLabel({ type: TypeEnum.UTAGE, difficulty: '【協】' }, 'en')).toBe(
      `${m.song_type_utage({}, { locale: 'en' })} 【協】`,
    )
    expect(
      getSheetPageTitle({ title: 'Song Title' }, { type: TypeEnum.DX, difficulty: DifficultyEnum.ReMaster }, 'en'),
    ).toBe('Song Title [DX Re:MASTER] - DXRating')
  })

  it('spells difficulties as the game does, and keeps utage labels', () => {
    expect(getDifficultyTitle(DifficultyEnum.ReMaster)).toBe('Re:MASTER')
    expect(getDifficultyTitle('【協】')).toBe('【協】')
  })

  it('takes the full type names from the catalog, in each locale', () => {
    expect(getSheetTypeDisplayName(TypeEnum.STD, 'zh-Hans')).toBe('标准')
    expect(getSheetTypeDisplayName(TypeEnum.STD, 'zh-Hant')).toBe('標準')
    expect(getSheetTypeDisplayName(TypeEnum.UTAGE, 'zh-Hans')).toBe('宴')
    expect(getSheetTypeDisplayName(TypeEnum.DX, 'ja')).toBe('でらっくす')
    expect(getSheetTypeDisplayName(TypeEnum.STD, 'ja')).toBe('スタンダード')
    expect(getSheetTypeDisplayName(TypeEnum.UTAGE2P, 'ja')).toBe('バディ')
    expect(getSheetTypeDisplayName(TypeEnum.STD, 'ko')).toBe('스탠다드')
    for (const locale of SUPPORTED_LOCALES) {
      expect(getSheetTypeDisplayName(TypeEnum.STD, locale)).toBe(m.song_type_std({}, { locale }))
      expect(getSheetTypeDisplayName(TypeEnum.UTAGE2P, locale)).toBe(m.song_type_utage2p({}, { locale }))
      // Never a raw id or the badge code: those are for badges
      expect(getSheetTypeDisplayName(TypeEnum.STD, locale)).not.toMatch(/^(std|STD|STANDARD)$/)
    }
  })

  it('shows the raw id of a type the catalog has no name for, rather than throwing', () => {
    expect(getSheetTypeDisplayName('future-type', 'en')).toBe('future-type')
    expect(getSheetTypeDisplayName('future-type', 'ja')).toBe('future-type')
  })

  it('keeps the badge codes the same in every locale', () => {
    expect(SHEET_TYPE_BADGE_LABELS).toEqual({ dx: 'DX', std: 'STD', utage: '宴', utage2p: '宴 2P' })
  })
})
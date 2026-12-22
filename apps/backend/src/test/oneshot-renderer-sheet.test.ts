import { DifficultyEnum, TypeEnum, VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { describe, expect, it } from 'vite-plus/test'
import { isRenderableRatingSheet } from '../services/functions/oneshot-renderer/index'

describe('oneshot renderer sheet guard', () => {
  it('rejects UTAGE sheets with custom difficulty labels', () => {
    const catalog = getSongCatalog(catalogSnapshot, VersionEnum.CiRCLE)
    const utageSheet = catalog.sheets.find(
      (sheet) => sheet.isTypeUtage && !Object.values(DifficultyEnum).includes(sheet.difficulty as DifficultyEnum),
    )
    if (!utageSheet) throw new Error('Expected dxdata catalog to include a custom UTAGE difficulty label')

    expect(isRenderableRatingSheet(utageSheet)).toBe(false)
  })

  it('accepts rating-eligible standard sheets with enum difficulties', () => {
    const catalog = getSongCatalog(catalogSnapshot, VersionEnum.CiRCLE)
    const standardSheet = catalog.sheets.find(
      (sheet) => sheet.type === TypeEnum.DX && sheet.difficulty === DifficultyEnum.Master && sheet.isRatingEligible,
    )
    if (!standardSheet) throw new Error('Expected dxdata catalog to include a renderable standard sheet')

    expect(isRenderableRatingSheet(standardSheet)).toBe(true)
  })
})
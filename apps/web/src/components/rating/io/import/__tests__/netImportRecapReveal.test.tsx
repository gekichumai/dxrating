import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { DifficultyEnum, TypeEnum, VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { fetchEventSource } from '@microsoft/fetch-event-source'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { importReviewController } from '@/models/scores/importReview'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import { importFromNETRecords } from '../importFromNETRecords'
import { netImportProgress } from '../netImportProgressStore'
import { netCredentials } from '../netImportStorage'

vi.mock('@microsoft/fetch-event-source', () => ({ fetchEventSource: vi.fn() }))

const catalog = getSongCatalog(catalogSnapshot, VersionEnum.PRiSMPLUS)
const chart = catalog.sheets.find(
  (sheet) => sheet.isRatingEligible && sheet.type === TypeEnum.DX && sheet.difficulty === DifficultyEnum.Master,
)!
const SAVED = { region: 'jp' as const, username: 'synthetic', password: 'saved' }

/** maimai NET reports one MASTER score of `chart`, at `rate` in 1/10000 % */
const netReports = (rate: number) =>
  vi.mocked(fetchEventSource).mockImplementationOnce(async (_url, options) => {
    await options.onopen?.(new Response(null, { status: 200 }))
    const music = [
      {
        sheet: { songId: chart.title, type: 'dx', difficulty: 'master' },
        achievement: { rate, dxScore: { achieved: 2400, total: 3000 }, flags: [] },
      },
    ]
    options.onmessage?.({ id: '', event: 'data', data: JSON.stringify({ music, recent: [] }) })
  })

let repository: LocalScoreRepository
let stopConfirming: () => void

beforeEach(() => {
  netCredentials.set(SAVED)
  localStorage.setItem('rating-calculator-entries', JSON.stringify([{ sheetId: chart.id, achievementRate: 99.5 }]))
  repository = new LocalScoreRepository(localStorage)
  // The visitor confirms the preview of a manual import
  stopConfirming = importReviewController.subscribe(() => importReviewController.getRequest()?.resolve(true))
})

afterEach(() => {
  stopConfirming()
  localStorage.clear()
  netImportProgress.update(null)
})

describe('when a maimai NET import opens its panel on the recap', () => {
  it('opens after an automatic import with a new best', async () => {
    netReports(1_005_000)

    await importFromNETRecords(catalog, repository, 'merge')

    expect(repository.entries()).toEqual([expect.objectContaining({ sheetId: chart.id, achievementRate: 100.5 })])
    expect(netImportProgress.getSnapshot()).toMatchObject({ status: 'success', reveal: true })
  })

  it('stays closed after an automatic import with nothing new', async () => {
    netReports(990_000)

    await importFromNETRecords(catalog, repository, 'merge')

    expect(repository.entries()).toEqual([expect.objectContaining({ sheetId: chart.id, achievementRate: 99.5 })])
    expect(netImportProgress.getSnapshot()).toMatchObject({ status: 'success', reveal: false })
  })

  it('opens after a manual import with nothing new', async () => {
    netReports(990_000)

    await importFromNETRecords(catalog, repository, 'merge', undefined, SAVED)

    expect(netImportProgress.getSnapshot()).toMatchObject({ status: 'success', reveal: true })
  })
})
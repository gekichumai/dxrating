import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import type { ReactNode } from 'react'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { CatalogSliceProvider } from '@/catalog/CatalogContext'
import { setLoadedCatalogDocumentForTests } from '@/catalog/clientCatalog'
import type { PlayEntry } from '@/components/rating/RatingCalculatorAddEntryForm'
import { attachAnalyticsClient, resetAnalyticsForTests } from '@/lib/analytics'
import { AppContextProvider } from '@/models/context/AppContext'
import { CloudScoreRepository } from '@/models/scores/CloudScoreRepository'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import {
  FakeCloudSaveServer,
  manualProvenance,
  verifiedProvenance,
} from '@/models/scores/__tests__/fakeCloudSaveServer'
import { ScoreRepositoryContext } from '@/models/scores/useScoreRepository'
import { LocaleProvider } from '@/i18n/LocaleProvider'
import { ExportMenu } from '../../ExportMenu'

const { toast, toastSuccess } = vi.hoisted(() => {
  const toastSuccess = vi.fn()
  return { toastSuccess, toast: Object.assign(vi.fn(), { success: toastSuccess }) }
})

vi.mock('react-hot-toast', () => ({ default: toast }))

const STD_SHEET = 'dsht_36ncrs5g4j' // 君の知らない物語 STD Master (internalId: 181)
const DX_SHEET = 'dsht_e5nsvt8k2a' // 君の知らない物語 DX Master (internalId: 10181)
const UTAGE_SHEET = 'dsht_r6g5dkpmvn' // [協]ぽっぴっぽー UTAGE
const UNKNOWN_SHEET = 'dsht_unmapped00'

interface CapturedDownload {
  filename: string
  mimeType: string
  content: string
}

async function captureDownload(action: () => void): Promise<CapturedDownload> {
  let downloadedBlob: Blob | null = null
  let downloadedFilename = ''

  const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation((obj: Blob | MediaSource) => {
    downloadedBlob = obj as Blob
    return 'blob:test-export'
  })
  const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloadedFilename = this.download
  })

  try {
    action()
    const content = await downloadedBlob!.text()
    return {
      filename: downloadedFilename,
      mimeType: downloadedBlob!.type,
      content,
    }
  } finally {
    createObjectURLSpy.mockRestore()
    revokeObjectURLSpy.mockRestore()
    anchorClickSpy.mockRestore()
  }
}

function renderExportMenu(repository: WebScoreRepository, locale: 'en' | 'ja' = 'en') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <LocaleProvider initialLocale={locale}>
        <AppContextProvider>
          <CatalogSliceProvider slice={null}>
            <ScoreRepositoryContext.Provider value={repository}>{children}</ScoreRepositoryContext.Provider>
          </CatalogSliceProvider>
        </AppContextProvider>
      </LocaleProvider>
    </QueryClientProvider>
  )
  return render(<ExportMenu />, { wrapper })
}

describe('ExportMenu CSV and Kamaitachi exports', () => {
  const analyticsCapture = vi.fn()
  const openedRepos: CloudScoreRepository[] = []

  beforeEach(() => {
    vi.clearAllMocks()
    resetAnalyticsForTests()
    attachAnalyticsClient({
      capture: analyticsCapture,
      get_property: () => undefined,
      identify: vi.fn(),
      register: vi.fn(),
      reset: vi.fn(),
    })
    setLoadedCatalogDocumentForTests(catalogSnapshot)
  })

  afterEach(async () => {
    cleanup()
    await Promise.all(openedRepos.splice(0).map((repo) => repo.dispose({ flushTimeoutMs: 0 })))
  })

  afterAll(() => {
    setLoadedCatalogDocumentForTests(catalogSnapshot)
  })

  it('lists JSON, CSV, and Kamaitachi menu items and disables CSV/Kamaitachi until catalog loads', () => {
    setLoadedCatalogDocumentForTests(null)
    const repo = LocalScoreRepository.inMemory([])
    renderExportMenu(repo)

    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))

    const csvItem = screen.getByRole('menuitem', { name: 'Export to CSV (all records)' })
    const kamaitachiItem = screen.getByRole('menuitem', { name: 'Export to Kamaitachi (BATCH-MANUAL JSON)' })
    expect(csvItem.getAttribute('aria-disabled')).toBe('true')
    expect(kamaitachiItem.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('menuitem', { name: 'Export to JSON (all records)' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Export to JSON (B50 records only)' })).toBeTruthy()
  })

  it('exports empty local saves cleanly without omitted toasts', async () => {
    const repo = LocalScoreRepository.inMemory([])
    renderExportMenu(repo)

    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    const csvDownload = await captureDownload(() => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Export to CSV (all records)' }))
    })
    expect(csvDownload.filename).toMatch(/^dxrating\.export-.*\.csv$/)
    expect(csvDownload.content).toBe(
      '\uFEFFsheetId,songId,title,type,difficulty,internalLevel,achievementRate,dxScore,comboFlag,syncFlag,best50Bucket,source,verification',
    )
    expect(toastSuccess).toHaveBeenCalledTimes(1)
    expect(toast).not.toHaveBeenCalled()
    expect(analyticsCapture).toHaveBeenCalledWith('rating_exported', {
      format: 'csv',
      scope: 'all',
      entry_count: 0,
    })

    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    const kamaitachiDownload = await captureDownload(() => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Export to Kamaitachi (BATCH-MANUAL JSON)' }))
    })
    expect(kamaitachiDownload.filename).toMatch(/^dxrating\.kamaitachi-.*\.json$/)
    expect(JSON.parse(kamaitachiDownload.content)).toEqual({
      meta: { game: 'maimaidx', playtype: 'Single', service: 'DXRating' },
      scores: [],
    })
    expect(toast).not.toHaveBeenCalled()
    expect(analyticsCapture).toHaveBeenCalledWith('rating_exported', {
      format: 'kamaitachi_batch_manual',
      scope: 'all',
      entry_count: 0,
    })
  })

  it('exports local save entries with dxScore, best50Bucket, source, and announces omitted UTAGE/unmapped counts', async () => {
    const entries: PlayEntry[] = [
      {
        sheetId: DX_SHEET,
        achievementRate: 100.5432,
        comboFlag: 'ap',
        syncFlag: 'fsd',
        dxScore: 2410,
        source: { provider: 'diving-fish', best50Bucket: 'b35' },
        providerConfig: { divingFish: { ratingEligibility: 'b35' } },
      },
      {
        sheetId: UTAGE_SHEET,
        achievementRate: 99.1234,
        comboFlag: 'fc',
      },
      {
        sheetId: UNKNOWN_SHEET,
        achievementRate: 95.0,
      },
    ]
    const repo = LocalScoreRepository.inMemory(entries)
    renderExportMenu(repo)

    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    const csvDownload = await captureDownload(() => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Export to CSV (all records)' }))
    })
    expect(csvDownload.content.startsWith('\uFEFF')).toBe(true)
    const csvLines = csvDownload.content.slice(1).split('\n')
    expect(csvLines).toHaveLength(3)
    expect(csvLines[1]).toContain(`${DX_SHEET},`)
    expect(csvLines[1]).toContain(',100.5432,2410,ap,fsd,b35,diving-fish,')
    expect(csvLines[2]).toContain(`${UTAGE_SHEET},`)
    expect(csvLines[2]).toContain(',utage,【協】,,99.1234,,fc,,,,')
    expect(toast).toHaveBeenCalledWith('1 unmapped record was omitted from the export.')

    vi.clearAllMocks()
    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    const kamaitachiDownload = await captureDownload(() => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Export to Kamaitachi (BATCH-MANUAL JSON)' }))
    })
    expect(JSON.parse(kamaitachiDownload.content)).toEqual({
      meta: { game: 'maimaidx', playtype: 'Single', service: 'DXRating' },
      scores: [
        {
          identifier: '10181',
          matchType: 'inGameID',
          difficulty: 'DX Master',
          percent: 100.5432,
          lamp: 'ALL PERFECT',
        },
      ],
    })
    expect(toast).toHaveBeenCalledWith('1 UTAGE chart was omitted from the export.')
    expect(toast).toHaveBeenCalledWith('1 unmapped record was omitted from the export.')
    expect(analyticsCapture).toHaveBeenCalledWith('rating_exported', {
      format: 'kamaitachi_batch_manual',
      scope: 'all',
      entry_count: 1,
    })
  })

  it('exports cloud save entries with full provenance (source, verification), dxScore, and best50Bucket', async () => {
    const server = new FakeCloudSaveServer()
    server.put(STD_SHEET, 1005432, verifiedProvenance({ source: 'maimai-net-jp' }), {
      comboFlag: 'app',
      syncFlag: 'fsdp',
      dxScore: 2500,
      best50Bucket: 'b35',
    })
    server.put(DX_SHEET, 800000, manualProvenance({ source: 'manual', verification: 'user_edited' }), {
      comboFlag: null,
      syncFlag: null,
      dxScore: null,
      best50Bucket: null,
    })
    server.put(UNKNOWN_SHEET, 990000, verifiedProvenance())

    const catalog = getSongCatalog(catalogSnapshot, catalogSnapshot.versions[0]!.version)
    const repo = await CloudScoreRepository.open({
      userId: 'user-1',
      saveId: 'dsav_one',
      api: server.api,
      indexedDB: new IDBFactory(),
      locks: null,
      createChannel: null,
      eventTarget: null,
      isVisible: () => true,
    })
    openedRepos.push(repo)
    repo.setIdentityResolver((sheetId) => catalog.getById(sheetId)?.identity)
    await repo.sync()

    renderExportMenu(repo)

    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    const csvDownload = await captureDownload(() => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Export to CSV (all records)' }))
    })
    const csvLines = csvDownload.content.slice(1).split('\n')
    expect(csvLines).toHaveLength(3)
    expect(csvLines[1]).toContain(`${STD_SHEET},`)
    expect(csvLines[1]).toContain(',100.5432,2500,app,fsdp,b35,maimai-net-jp,verified')
    expect(csvLines[2]).toContain(`${DX_SHEET},`)
    expect(csvLines[2]).toContain(',80.0000,,,,,manual,user_edited')
    expect(toast).toHaveBeenCalledWith('1 unmapped record was omitted from the export.')

    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    const kamaitachiDownload = await captureDownload(() => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Export to Kamaitachi (BATCH-MANUAL JSON)' }))
    })
    expect(JSON.parse(kamaitachiDownload.content)).toEqual({
      meta: { game: 'maimaidx', playtype: 'Single', service: 'DXRating' },
      scores: [
        {
          identifier: '181',
          matchType: 'inGameID',
          difficulty: 'Master',
          percent: 100.5432,
          lamp: 'ALL PERFECT+',
        },
        {
          identifier: '10181',
          matchType: 'inGameID',
          difficulty: 'DX Master',
          percent: 80,
          lamp: 'CLEAR',
        },
      ],
    })
  })
})
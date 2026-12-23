import type { ImportJobDTO } from '@gekichumai/api-contract'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { CloudImportConfirmDialog } from '@/components/cloud-save/CloudImportConfirmDialog'
import { fetchEventSource } from '@microsoft/fetch-event-source'
import { autoNetImportKey, ServerImportFailedError } from '@/models/scores/cloudImports'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import type {
  ImportProgress,
  ServerImportArgs,
  ServerImportKind,
  WebScoreRepository,
} from '@/models/scores/ScoreRepository'
import { importReviewController } from '@/models/scores/importReview'
import { migrateLegacyImportEntries } from '@/catalog/savedDataMigration'
import {
  IMPORT_COUNT_MESSAGES,
  importFallbackEntries,
  importFileEntries,
  importPath,
  impossibleScoresNotice,
  jobImpossibleScoreCount,
  maskedRowsNotice,
} from '../cloudImport'
import { importFromNETRecords } from '../importFromNETRecords'
import { netImportProgress } from '../netImportProgressStore'
import { m } from '@/paraglide/messages'

vi.mock('@microsoft/fetch-event-source', () => ({ fetchEventSource: vi.fn() }))

const catalog = getSongCatalog(catalogSnapshot, VersionEnum.PRiSMPLUS)
const ENTRY = { sheetId: 'dsht_e5nsvt8k2a', achievementRate: 100.5 }
const OTHER_ENTRY = { sheetId: 'dsht_5mk3yr8gme', achievementRate: 99 }

const job: ImportJobDTO = {
  id: 'dimp_1',
  saveId: 'dsav_one',
  source: 'maimai-net-jp',
  fetchedBy: 'server',
  trigger: 'auto',
  sourceAccountId: null,
  sourceAccountKind: null,
  status: 'succeeded',
  startedAt: '2026-11-03T00:00:00.000Z',
  fetchedAt: null,
  finishedAt: null,
  rawPayloadSha256: null,
  rejections: [],
  counts: {
    fetched: 10,
    inserted: 2,
    improved: 3,
    provenanceUpgraded: 0,
    unchanged: 5,
    keptUserEdit: 0,
    skippedDeleted: 0,
    skippedUnknownSheet: 0,
    skippedMasked: 0,
    rejected: 0,
  },
  errorCode: null,
}

/** A cloud repository whose calls are recorded */
function fakeCloud(serverImportsEnabled = true, failure?: Error) {
  const serverImports: { kind: ServerImportKind; args: unknown }[] = []
  const repository = {
    kind: 'cloud',
    serverImportsEnabled,
    applyImport: vi.fn(async (entries: unknown[]) => ({ count: entries.length })),
    async *runServerImport<K extends ServerImportKind>(
      kind: K,
      args: ServerImportArgs[K],
    ): AsyncGenerator<ImportProgress> {
      serverImports.push({ kind, args })
      yield { stage: 'auth:in-progress', progress: 0.1 }
      if (failure) throw failure
      yield { stage: 'done', progress: 1, job }
    },
  } as unknown as WebScoreRepository & { applyImport: ReturnType<typeof vi.fn> }
  return { repository, serverImports }
}

afterEach(() => {
  localStorage.clear()
  netImportProgress.update(null)
})

describe('maskedRowsNotice', () => {
  const withMasked = (skippedMasked: number | undefined) =>
    ({ ...job, counts: { ...job.counts, skippedMasked } }) as ImportJobDTO

  it('names rows the player hid on Diving-Fish apart from failed ones, in every locale', () => {
    expect(maskedRowsNotice(withMasked(3), 'en')).toBe(
      "3 records are hidden by the player's privacy settings on Diving-Fish and can't be imported.",
    )
    expect(maskedRowsNotice(withMasked(1), 'en')).toBe(
      "1 record is hidden by the player's privacy settings on Diving-Fish and can't be imported.",
    )
    expect(maskedRowsNotice(withMasked(2), 'zh-Hans')).toContain('隐私')
    expect(IMPORT_COUNT_MESSAGES.skippedMasked({ count: 2 }, { locale: 'en' })).toBe('2 hidden by privacy settings')
  })

  it('says nothing when no row was hidden, or when the backend does not count them yet', () => {
    expect(maskedRowsNotice(withMasked(0), 'en')).toBeNull()
    expect(maskedRowsNotice(withMasked(undefined), 'en')).toBeNull()
  })
})

describe('jobImpossibleScoreCount', () => {
  const listed = (count: number) =>
    Array.from({ length: count }, () => ({ sheetId: 'dsht_e5nsvt8k2a', rules: ['R5' as const] }))

  it('counts past the 100 rejections the backend lists (meta#82)', () => {
    const count = jobImpossibleScoreCount({ rejections: listed(100), rejectionsTotal: 400 })
    expect(count).toBe(400)
    expect(impossibleScoresNotice(count, 'en')).toContain('400')
  })

  it('counts the list of a backend that sends no total', () => {
    expect(jobImpossibleScoreCount({ rejections: listed(2) })).toBe(2)
    expect(jobImpossibleScoreCount({ rejections: [] })).toBe(0)
  })
})

describe('importPath', () => {
  it('keeps the local save local and picks the server or the §7.4 fallback for a cloud save', () => {
    expect(importPath(new LocalScoreRepository(null))).toBe('local')
    expect(importPath({ kind: 'cloud', serverImportsEnabled: true })).toBe('server')
    expect(importPath({ kind: 'cloud' })).toBe('server')
    expect(importPath({ kind: 'cloud', serverImportsEnabled: false })).toBe('client-fallback')
  })
})

describe('importFileEntries', () => {
  it('previews an import into the local save and applies it once confirmed, without the cloud dialog', async () => {
    render(<CloudImportConfirmDialog />)
    const repository = LocalScoreRepository.inMemory([{ sheetId: 'dsht_5mk3yr8gme', achievementRate: 99 }])
    const applyImport = vi.spyOn(repository, 'applyImport')

    const pending = importFileEntries(repository, [ENTRY], { source: 'aqua-dx', mode: 'replace' })
    // The local save's import preview (meta#35), not the cloud save's merge / clear-first choice
    await vi.waitFor(() => expect(importReviewController.getRequest()).not.toBeNull())
    expect(screen.queryByRole('dialog')).toBeNull()
    importReviewController.getRequest()!.resolve(true)

    await expect(pending).resolves.toEqual({ count: 1 })
    expect(applyImport).toHaveBeenCalledWith([ENTRY], { source: 'aqua-dx', mode: 'replace' })
    expect(repository.entries()).toEqual([ENTRY])
  })

  it('leaves the local save as it was when its preview is cancelled', async () => {
    const saved = [{ sheetId: 'dsht_5mk3yr8gme', achievementRate: 99 }]
    const repository = LocalScoreRepository.inMemory(saved)
    const applyImport = vi.spyOn(repository, 'applyImport')

    const pending = importFileEntries(repository, [ENTRY], { source: 'aqua-dx', mode: 'replace' })
    await vi.waitFor(() => expect(importReviewController.getRequest()).not.toBeNull())
    importReviewController.getRequest()!.resolve(false)

    await expect(pending).resolves.toBeNull()
    expect(applyImport).not.toHaveBeenCalled()
    expect(repository.entries()).toEqual(saved)
  })

  it('asks a cloud save to merge by default', async () => {
    render(<CloudImportConfirmDialog />)
    const { repository } = fakeCloud()
    const pending = importFileEntries(repository, [ENTRY], { source: 'aqua-dx', mode: 'replace' })

    expect((await screen.findByRole('dialog')).textContent).toContain('Import 1 score into your cloud save?')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Import' })))

    await expect(pending).resolves.toEqual({ count: 1 })
    expect(repository.applyImport).toHaveBeenCalledWith([ENTRY], { source: 'aqua-dx', mode: 'merge' })
  })

  it('moves the legacy sheet IDs of an old rating file to public ones before a cloud save sees them', async () => {
    render(<CloudImportConfirmDialog />)
    const { repository } = fakeCloud()
    const legacy = { sheetId: '君の知らない物語__dxrt__std__dxrt__expert', achievementRate: 98 }
    const unknown = { sheetId: 'retired song__dxrt__dx__dxrt__master', achievementRate: 97 }
    const pending = importFileEntries(
      repository,
      [ENTRY, legacy, unknown],
      { source: 'dxrating-json', mode: 'replace' },
      (entries) => migrateLegacyImportEntries(entries, async () => catalogSnapshot),
    )

    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Import' })))
    await pending

    const [uploaded] = repository.applyImport.mock.calls[0]! as [{ sheetId: string }[]]
    expect(uploaded[0]).toEqual(ENTRY)
    expect(uploaded[1]?.sheetId).toMatch(/^dsht_/)
    // No chart matches: it keeps its ID, and the upload leaves it out
    expect(uploaded[2]?.sheetId).toBe(unknown.sheetId)
  })

  it('clears the cloud save first only after a second confirmation', async () => {
    render(<CloudImportConfirmDialog />)
    const { repository } = fakeCloud()
    const pending = importFileEntries(repository, [ENTRY, OTHER_ENTRY], { source: 'mu-net', mode: 'replace' })

    // The destructive path is not next to the primary action
    const buttons = (await screen.findAllByRole('button')).map((button) => button.textContent)
    expect(buttons).toEqual(['Clear save first…', 'Cancel', 'Import'])
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Clear save first…' })))
    expect(screen.getByRole('dialog').textContent).toContain('Clear the save, then import?')
    // Focus moves to the new step's heading, not to the page
    expect(document.activeElement?.textContent).toBe('Clear the save, then import?')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Back' })))
    expect(document.activeElement?.textContent).toBe('Import 2 scores into your cloud save?')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Clear save first…' })))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Clear and import' })))

    await pending
    expect(repository.applyImport).toHaveBeenCalledWith([ENTRY, OTHER_ENTRY], { source: 'mu-net', mode: 'replace' })
  })

  it('counts only what can be imported, and says up front how many entries will be left out', async () => {
    render(<CloudImportConfirmDialog />)
    const { repository } = fakeCloud()
    const pending = importFileEntries(
      repository,
      [
        ENTRY,
        { ...OTHER_ENTRY, dxScore: 100001 },
        { sheetId: 'retired song__dxrt__dx__dxrt__master', achievementRate: 9 },
      ],
      { source: 'aqua-dx', mode: 'replace' },
    )

    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('Import 1 score into your cloud save?')
    expect(dialog.textContent).toContain(
      "2 records can't be imported because they match no chart or have values out of range. They will be left out.",
    )
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })))
    await expect(pending).resolves.toBeNull()
  })

  it("never offers to clear the save when no entry passes the server's schema", async () => {
    render(<CloudImportConfirmDialog />)
    const { repository } = fakeCloud()

    await expect(
      importFileEntries(repository, [{ ...ENTRY, dxScore: 100001 }], { source: 'aqua-dx', mode: 'replace' }),
    ).rejects.toMatchObject({ name: 'NothingToImportError', rejected: 1 })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(repository.applyImport).not.toHaveBeenCalled()
  })

  it('imports nothing when the user cancels', async () => {
    render(<CloudImportConfirmDialog />)
    const { repository } = fakeCloud()
    const pending = importFileEntries(repository, [ENTRY], { source: 'dxrating-json', mode: 'replace' })
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancel' })))
    await expect(pending).resolves.toBeNull()
    expect(repository.applyImport).not.toHaveBeenCalled()
  })
})

describe('importFallbackEntries', () => {
  it('merges provider records (never replacing the save) for the §7.4 upload', async () => {
    const { repository } = fakeCloud(false)
    await importFallbackEntries(repository, [ENTRY], 'diving-fish')
    expect(repository.applyImport).toHaveBeenCalledWith([ENTRY], { source: 'diving-fish', mode: 'merge' })
  })
})

describe('importFromNETRecords on a cloud save', () => {
  it('runs the automatic import on the server with trigger auto and the 15-minute key, uploading nothing', async () => {
    localStorage.setItem('import-net-records', JSON.stringify({ region: 'jp', username: 'sega', password: 'pw' }))
    const { repository, serverImports } = fakeCloud()
    const key = autoNetImportKey('dsav_one')

    await importFromNETRecords(catalog, repository, 'replace', undefined, undefined, {
      trigger: 'auto',
      idempotencyKey: key,
    })

    expect(serverImports).toEqual([
      {
        kind: 'maimai-net',
        args: {
          region: 'jp',
          id: 'sega',
          password: 'pw',
          trigger: 'auto',
          idempotencyKey: key,
          // Told of the route's frames, for failure telemetry; the repository never sends it
          onStreamEvent: expect.any(Function),
        },
      },
    ])
    expect(repository.applyImport).not.toHaveBeenCalled()
    expect(netImportProgress.getSnapshot()?.status).toBe('success')
    expect(localStorage.getItem('net-import-last-success')).not.toBeNull()
  })

  it('runs a manual import with trigger user and a fresh key per action', async () => {
    const { repository, serverImports } = fakeCloud()
    await importFromNETRecords(catalog, repository, 'merge', undefined, {
      region: 'intl',
      username: 'a',
      password: 'b',
    })
    expect(serverImports[0]).toMatchObject({ kind: 'maimai-net', args: { region: 'intl', trigger: 'user' } })
    expect((serverImports[0]!.args as { idempotencyKey?: string }).idempotencyKey).toBeUndefined()
    expect(repository.applyImport).not.toHaveBeenCalled()
  })

  it('shows the maimai NET message of a failed server job, not its code', async () => {
    const { repository } = fakeCloud(true, new ServerImportFailedError('INVALID_CREDENTIALS', null))

    await importFromNETRecords(catalog, repository, 'merge', undefined, { region: 'jp', username: 'a', password: 'b' })

    const snapshot = netImportProgress.getSnapshot()
    expect(snapshot?.status).toBe('error')
    render(<>{snapshot?.message}</>)
    expect(screen.getByText('Unable to sign in. Check your SEGA ID and password.')).toBeTruthy()
    expect(document.body.textContent).not.toContain('INVALID_CREDENTIALS')
    expect(repository.applyImport).not.toHaveBeenCalled()
  })

  it('shows the same maimai NET message for the lowercase code of a replayed or polled job', async () => {
    const { repository } = fakeCloud(true, new ServerImportFailedError('invalid_credentials', null))

    await importFromNETRecords(catalog, repository, 'merge', undefined, { region: 'jp', username: 'a', password: 'b' })

    render(<>{netImportProgress.getSnapshot()?.message}</>)
    expect(screen.getByText('Unable to sign in. Check your SEGA ID and password.')).toBeTruthy()
    expect(document.body.textContent).not.toContain('invalid_credentials')
  })

  it('with server imports off, fetches in the browser and merges as an auto job claiming the region (§7.4)', async () => {
    localStorage.setItem('import-net-records', JSON.stringify({ region: 'jp', username: 'sega', password: 'pw' }))
    vi.mocked(fetchEventSource).mockImplementationOnce(async (_url, options) => {
      await options.onopen?.(new Response(null, { status: 200 }))
      options.onmessage?.({ id: '', event: 'data', data: JSON.stringify({ music: [], recent: [] }) })
    })
    const { repository, serverImports } = fakeCloud(false)
    const key = autoNetImportKey('dsav_one')

    await importFromNETRecords(catalog, repository, 'replace', undefined, undefined, {
      trigger: 'auto',
      idempotencyKey: key,
    })

    expect(serverImports).toEqual([])
    // Never `replace`: the fallback merges, and `auto` keeps the user's deletes (§5.3)
    expect(repository.applyImport).toHaveBeenCalledWith([], {
      source: 'maimai-net',
      mode: 'merge',
      claimedSource: 'maimai-net-jp',
      trigger: 'auto',
      idempotencyKey: key,
    })
    expect(netImportProgress.getSnapshot()?.status).toBe('success')
  })
})
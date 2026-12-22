import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { act, render, screen } from '@testing-library/react'
import { afterAll, afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppContextProvider, LATEST_REGION_VERSIONS } from '@/models/context/AppContext'
import { useAppContext } from '@/models/context/useAppContext'
import { buildCatalogSlice, toCatalogMeta } from '../catalogSource'
import {
  CatalogSliceProvider,
  useCatalogDocument,
  useCompleteSongCatalog,
  useIsCatalogComplete,
} from '../CatalogContext'
import { setLoadedCatalogDocumentForTests } from '../clientCatalog'

// 君の知らない物語, as the song page's loader puts it in the page
const song = catalogSnapshot.songs.find((candidate) => candidate.id === 'dsng_kkx38yfx4t')!
const slice = buildCatalogSlice(toCatalogMeta(catalogSnapshot), [song])

function CatalogSummary() {
  const document = useCatalogDocument()
  const complete = useIsCatalogComplete()
  const completeCatalog = useCompleteSongCatalog()
  return (
    <output>
      {complete ? 'complete' : 'slice'}:{document.songs.length}:{document.songs[0]?.title}:
      {completeCatalog ? 'catalog' : 'no catalog'}
    </output>
  )
}

const app = (
  <AppContextProvider>
    <CatalogSliceProvider slice={slice}>
      <CatalogSummary />
    </CatalogSliceProvider>
  </AppContextProvider>
)

describe('catalog during SSR and hydration', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  afterAll(() => {
    setLoadedCatalogDocumentForTests(catalogSnapshot)
  })

  it('renders the page slice on the server, even when the complete catalog is at hand', () => {
    setLoadedCatalogDocumentForTests(catalogSnapshot)

    expect(renderToString(app).replaceAll('<!-- -->', '')).toContain('slice:1:君の知らない物語:no catalog')
  })

  /** Hydrates the server-rendered slice; the complete catalog is at hand before hydration when `loadedEarly` */
  const hydrate = async (loadedEarly: boolean) => {
    setLoadedCatalogDocumentForTests(null)
    const container = document.createElement('div')
    container.innerHTML = renderToString(app)
    document.body.append(container)
    if (loadedEarly) setLoadedCatalogDocumentForTests(catalogSnapshot)

    const onRecoverableError = vi.fn()
    await act(async () => {
      hydrateRoot(container, app, { onRecoverableError })
    })
    return { container, onRecoverableError }
  }

  it('hydrates from the slice and then switches to the complete catalog that loads after hydration', async () => {
    const { container, onRecoverableError } = await hydrate(false)
    expect(container.textContent).toContain('slice:1:君の知らない物語:no catalog')
    await act(async () => {
      setLoadedCatalogDocumentForTests(catalogSnapshot)
    })

    expect(onRecoverableError).not.toHaveBeenCalled()
    expect(container.textContent).toContain(`complete:${catalogSnapshot.songs.length}:`)
    expect(container.textContent).toContain(':catalog')
  })

  it('hydrates from the slice and then switches to the complete catalog that was cached before hydration', async () => {
    const { container, onRecoverableError } = await hydrate(true)

    expect(onRecoverableError).not.toHaveBeenCalled()
    expect(container.textContent).toContain(`complete:${catalogSnapshot.songs.length}:`)
    expect(container.textContent).toContain(':catalog')
  })
})

describe("catalog of the visitor's game version and region", () => {
  const CN_LEVEL_VALUE = 12.3
  const [sheet] = song.sheets
  const withCnLevel = {
    ...catalogSnapshot,
    updatedAt: '2099-01-01T00:00:00.000Z',
    songs: catalogSnapshot.songs.map((candidate) =>
      candidate === song
        ? {
            ...song,
            sheets: song.sheets.map((s) =>
              // oxlint-disable-next-line no-restricted-properties -- builds a fixture: gives the sheet a CN level override
              s === sheet ? { ...s, serverOverrides: { ...s.serverOverrides, cn: { levelValue: CN_LEVEL_VALUE } } } : s,
            ),
          }
        : candidate,
    ),
  }

  function SheetLevel() {
    const { region, hydrated } = useAppContext()
    const catalog = useCompleteSongCatalog()
    const value = catalog?.sheets.find((candidate) => candidate.id === sheet.id)?.internalLevelValue
    return <output>{hydrated ? `${region} level ${value}` : 'loading'}</output>
  }

  const renderFor = async (choice: { version: string; region: string }) => {
    window.localStorage.setItem('app-context', JSON.stringify(choice))
    setLoadedCatalogDocumentForTests(withCnLevel)
    render(
      <AppContextProvider>
        <SheetLevel />
      </AppContextProvider>,
    )
    return (await screen.findByText(new RegExp(`^${choice.region} level `))).textContent
  }

  afterEach(() => {
    window.localStorage.clear()
    setLoadedCatalogDocumentForTests(catalogSnapshot)
  })

  it("uses CN's own internal levels on CN's current version", async () => {
    expect(await renderFor({ version: LATEST_REGION_VERSIONS.cn, region: 'cn' })).toBe(`cn level ${CN_LEVEL_VALUE}`)
  })

  it("keeps the version's internal levels in other regions", async () => {
    expect(await renderFor({ version: LATEST_REGION_VERSIONS.cn, region: 'jp' })).not.toBe(`jp level ${CN_LEVEL_VALUE}`)
  })
})
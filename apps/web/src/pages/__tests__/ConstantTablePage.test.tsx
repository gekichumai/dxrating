import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { CatalogSliceProvider } from '@/catalog/CatalogContext'
import { buildConstantTable, type ConstantTable } from '@/components/chartDiscovery/constantTables'
import { getSheetTitleLabel } from '@/components/song/sheetDisplay'
import { AppContextProvider } from '@/models/context/AppContext'
import { RatingCalculatorContext } from '@/models/context/RatingCalculatorContext'
import { buildConstantTableSeo } from '@/utils/seo'
import { ConstantTablePage, constantTableRange } from '../ConstantTablePage'

vi.mock('@tanstack/react-router', () => ({
  // InternalLink: no router in these tests, so links render as plain anchors
  useRouter: () => undefined,
}))
const render = (table: ConstantTable) => {
  const container = document.createElement('div')
  container.innerHTML = renderToString(
    <AppContextProvider>
      <CatalogSliceProvider slice={null}>
        <RatingCalculatorContext.Provider value={{ entries: [], modifyEntries: {} as never }}>
          <ConstantTablePage table={table} />
        </RatingCalculatorContext.Provider>
      </CatalogSliceProvider>
    </AppContextProvider>,
  )
  return container
}

describe('ConstantTablePage server HTML', () => {
  const table = buildConstantTable(catalogSnapshot, '14+')
  const html = render(table)

  it('gives every jacket tile an alt that names the song, the chart and the internal level', () => {
    const tiles = [...html.querySelectorAll('section ul li img[width="190"]')]
    expect(tiles.length).toBe(table.chartCount)
    const charts = table.groups.flatMap((group) => group.charts)
    tiles.forEach((img, index) => {
      const chart = charts[index]!
      expect(img.getAttribute('alt')).toBe(
        `${chart.title} ${getSheetTitleLabel(chart, 'en')} ${chart.internalLevelValue.toFixed(1)}`,
      )
    })
  })

  it('names the version in the H1 and the catalog date in a time element', () => {
    expect(html.querySelector('h1')?.textContent).toContain(table.version)
    const updated = html.querySelector('header time')
    expect(updated?.getAttribute('datetime')).toBe(catalogSnapshot.updatedAt.slice(0, 10))
  })

  it('lists the charts of the latest release date at the level', () => {
    const block = html.querySelector('section[aria-labelledby="constant-updates"]')
    expect(block).toBeTruthy()
    expect(table.latest).not.toBeNull()
    expect(block?.querySelector('h3 time')?.getAttribute('datetime')).toBe(table.latest!.releaseDate)
    const hrefs = [...block!.querySelectorAll('a')].map((link) => link.getAttribute('href'))
    for (const chart of table.latest!.charts) expect(hrefs).toContain(chart.href)
  })

  it('lists the internal level changes of the current version where the level has any', () => {
    const level = (['13+', '13', '12+'] as const).find((candidate) => {
      return buildConstantTable(catalogSnapshot, candidate).changes.length > 0
    })!
    const changed = buildConstantTable(catalogSnapshot, level)
    const block = render(changed).querySelector('section[aria-labelledby="constant-updates"]')!
    const { chart, from, to } = changed.changes[0]!
    const row = [...block.querySelectorAll('li')].find(
      (item) => item.querySelector('a')?.getAttribute('href') === chart.href,
    )
    expect(row?.textContent).toContain(`${from.toFixed(1)}→${to.toFixed(1)}`)
  })

  it('leaves the block out when the level has nothing new', () => {
    const quiet = render({ ...table, latest: null, changes: [] })
    expect(quiet.querySelector('section[aria-labelledby="constant-updates"]')).toBeNull()
  })

  it('marks an estimated internal level on its tile and in its alt', () => {
    const [group, ...rest] = table.groups
    const estimated = { ...group!.charts[0]!, estimated: true as const }
    const marked = render({ ...table, groups: [{ ...group!, charts: [estimated] }, ...rest] })
    expect(marked.querySelector('section ul li img[width="190"]')?.getAttribute('alt')).toMatch(/\(estimated\)$/)
  })
})

describe('buildConstantTableSeo', () => {
  const table = buildConstantTable(catalogSnapshot, '14+')
  const seo = (locale: 'en' | 'ja') =>
    buildConstantTableSeo(locale, {
      level: table.level,
      path: '/constants/14p',
      count: table.chartCount,
      version: table.version,
      updatedAt: table.updatedAt,
      ...constantTableRange(table),
    })

  it('puts the version and the update date in the title, and dateModified in the structured data', () => {
    expect(seo('ja').title).toContain(table.version)
    expect(seo('ja').title).toMatch(/\d{4}\/\d{2}\/\d{2}更新/)
    expect(seo('en').title).toMatch(/updated [A-Z][a-z]{2} \d{1,2}, \d{4}/)
    const page = seo('en').structuredData['@graph'][0] as { dateModified?: string }
    expect(page.dateModified).toBe(new Date(catalogSnapshot.updatedAt).toISOString())
  })

  it('drops the date from the title when the catalog has no build time', () => {
    const { title, structuredData } = buildConstantTableSeo('en', {
      level: '14+',
      path: '/constants/14p',
      count: 1,
      min: '14.6',
      max: '14.6',
      version: table.version,
      updatedAt: '',
    })
    expect(title).not.toContain('updated')
    expect(structuredData['@graph'][0]).not.toHaveProperty('dateModified')
  })
})
import { useCatalogDocument } from '@/catalog/CatalogContext'
import { Alert, Button, CircularProgress, Skeleton } from '@mui/material'
import { useQuery } from '@tanstack/react-query'
import { useMemo, type FC } from 'react'
import { buildTrendingChartLinks } from '@/components/chartDiscovery/trendingCharts'
import { SheetListItem } from '@/components/sheet/SheetListItem'
import { getDifficultyTitle, getSheetTypeDisplayName } from '@/components/song/sheetDisplay'
import { SHEET_ROW_INSET, SHEET_ROW_INSET_IMPORTANT } from '@/components/sheet/sheetRowLayout'
import { orpc, type RouterOutputs } from '@/lib/orpc'
import { formatSheetReleaseDateParts, sheetReleaseDateTimestamp } from '@/utils/dateFormatting'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { reportRejection } from '@/lib/rejections'

type TrendingData = RouterOutputs['analytics']['trending']

type TrendingPageProps = {
  initialTrendingData?: TrendingData
}

const trendingQueryStaleTime = 60 * 60 * 1000
const siteUrl = 'https://dxrating.net'

const toAbsoluteChartUrl = (href: string) => new URL(href, siteUrl).toString()

export const buildTrendingQueryOptions = (initialTrendingData?: TrendingData, isServerRender = import.meta.env.SSR) =>
  orpc.analytics.trending.queryOptions({
    input: { idScheme: 'public' },
    ...(isServerRender || !initialTrendingData ? {} : { initialData: initialTrendingData }),
    enabled: !isServerRender,
    staleTime: trendingQueryStaleTime,
  })

// The range is a pair of calendar dates: format them as dates in the app locale, never as raw ISO strings
const formatTrendingDate = (date: string, locale: string) =>
  formatSheetReleaseDateParts(date, locale, sheetReleaseDateTimestamp(date)).absoluteDate

// From lg the list fills two columns in rank order (#1 and #2 share the first line)
const TRENDING_LIST_GRID = 'lg:grid lg:grid-cols-2 lg:gap-x-2'

const TrendingChartsSkeleton: FC<{ label: string }> = ({ label }) => (
  <div aria-busy="true" aria-label={label} className={`glass w-full p-1 ${TRENDING_LIST_GRID}`} role="status">
    {Array.from({ length: 8 }, (_, index) => (
      <div className={`w-full ${SHEET_ROW_INSET} py-1`} key={index}>
        <div className="flex items-center w-full p-1 gap-2 num relative">
          <Skeleton variant="rounded" className="!h-12 !w-12 !min-w-[3rem] !rounded" />
          <div className="ml-2 flex-1 min-w-0">
            <div className="flex flex-col gap-2">
              <div className="flex flex-col md:flex-row md:items-center gap-x-2 gap-y-1">
                <Skeleton variant="text" className="!text-lg !w-42 max-w-full" />
                <div className="flex items-center gap-2 shrink-0">
                  <Skeleton variant="rounded" className="!h-6 !w-18 !rounded-full" />
                  <Skeleton variant="rounded" className="!h-6 !w-20 !rounded-full" />
                </div>
              </div>
              <Skeleton variant="text" className="!text-sm !w-20" />
            </div>
          </div>
          <div className="ml-auto shrink-0 pl-2">
            <Skeleton variant="text" className="!text-xl !w-8" />
          </div>
        </div>
      </div>
    ))}
  </div>
)

export const TrendingPage: FC<TrendingPageProps> = ({ initialTrendingData }) => {
  const locale = useLocale()
  const isServerRender = import.meta.env.SSR
  const trendingQuery = useQuery(buildTrendingQueryOptions(initialTrendingData, isServerRender))
  const trendingData = isServerRender ? initialTrendingData : trendingQuery.data
  const trendingResults = trendingData?.results
  const { songs } = useCatalogDocument()
  const charts = useMemo(
    () => (trendingResults ? buildTrendingChartLinks(trendingResults, songs) : []),
    [trendingResults, songs],
  )
  const hasDateRange = !!trendingData?.dateFrom && !!trendingData?.dateTo
  const isLoading = (isServerRender && !initialTrendingData) || trendingQuery.isLoading

  return (
    <div
      className="flex-container w-full max-w-5xl lg:max-w-7xl px-4 pb-global"
      itemScope
      itemType="https://schema.org/CollectionPage"
    >
      <div className="page-stack">
        <header className="w-full page-header">
          <h1 className="page-title m-0" itemProp="name">
            {m.sheet_chartDiscovery_trending_title({}, { locale })}
          </h1>
          {/* The count only means something once the list has loaded */}
          {!isLoading && !trendingQuery.isError && charts.length > 0 && (
            <p className="page-description m-0" itemProp="description">
              {hasDateRange
                ? m.sheet_chartDiscovery_trending_descriptionWithDates(
                    {
                      count: charts.length,
                      dateFrom: formatTrendingDate(trendingData!.dateFrom!, locale),
                      dateTo: formatTrendingDate(trendingData!.dateTo!, locale),
                    },
                    { locale },
                  )
                : m.sheet_chartDiscovery_trending_description({ count: charts.length }, { locale })}
            </p>
          )}
        </header>

        {trendingQuery.isError && (
          <Alert
            severity="error"
            action={
              <Button
                color="inherit"
                size="small"
                disabled={trendingQuery.isRefetching}
                onClick={() => {
                  trendingQuery.refetch().catch(reportRejection)
                }}
              >
                {trendingQuery.isRefetching ? (
                  <CircularProgress color="inherit" size="1rem" />
                ) : (
                  m.sheet_chartDiscovery_retry({}, { locale })
                )}
              </Button>
            }
          >
            {m.sheet_chartDiscovery_trending_error({}, { locale })}
          </Alert>
        )}

        {isLoading ? (
          <TrendingChartsSkeleton label={m.sheet_chartDiscovery_trending_loading({}, { locale })} />
        ) : trendingQuery.isError ? null : charts.length > 0 ? (
          <ol
            className={`glass w-full list-none p-1 m-0 ${TRENDING_LIST_GRID}`}
            itemProp="mainEntity"
            itemScope
            itemType="https://schema.org/ItemList"
          >
            <meta itemProp="numberOfItems" content={String(charts.length)} />
            {charts.map((chart, index) => {
              const chartUrl = toAbsoluteChartUrl(chart.href)

              return (
                <li
                  key={chart.id}
                  className="list-none"
                  itemProp="itemListElement"
                  itemScope
                  itemType="https://schema.org/ListItem"
                >
                  <meta itemProp="position" content={String(index + 1)} />
                  <link itemProp="url" href={chartUrl} />
                  <div itemProp="item" itemScope itemType="https://schema.org/MusicRecording" itemID={chartUrl}>
                    <link itemProp="url" href={chartUrl} />
                    <meta itemProp="identifier" content={`${chart.songId}/${chart.type}/${chart.difficulty}`} />
                    <meta itemProp="additionalType" content="maimai DX chart" />
                    <meta itemProp="name" content={chart.title} />
                    <span itemProp="byArtist" itemScope itemType="https://schema.org/MusicGroup">
                      <meta itemProp="name" content={chart.artist} />
                    </span>
                    <span itemProp="additionalProperty" itemScope itemType="https://schema.org/PropertyValue">
                      <meta itemProp="name" content="Chart type" />
                      <meta itemProp="value" content={getSheetTypeDisplayName(chart.type, locale)} />
                    </span>
                    <span itemProp="additionalProperty" itemScope itemType="https://schema.org/PropertyValue">
                      <meta itemProp="name" content="Difficulty" />
                      <meta itemProp="value" content={getDifficultyTitle(chart.difficulty)} />
                    </span>
                    <span itemProp="additionalProperty" itemScope itemType="https://schema.org/PropertyValue">
                      <meta itemProp="name" content="Level" />
                      <meta itemProp="value" content={chart.level} />
                    </span>
                    {chart.releaseDate && <meta itemProp="datePublished" content={chart.releaseDate} />}
                    <SheetListItem
                      sheet={chart}
                      href={chart.href}
                      analytics={{ source: 'trending', position: index + 1 }}
                      insetClassName={SHEET_ROW_INSET_IMPORTANT}
                      // Two columns hide the ranking's order, so from lg each row shows its rank (the list is an ol)
                      startAdornment={
                        <span
                          aria-hidden="true"
                          className="hidden lg:block w-5 mr-1 shrink-0 text-right text-sm font-semibold num text-fg-2"
                        >
                          {index + 1}
                        </span>
                      }
                    />
                  </div>
                </li>
              )
            })}
          </ol>
        ) : (
          <Alert severity="info">{m.sheet_chartDiscovery_trending_empty({}, { locale })}</Alert>
        )}
      </div>
    </div>
  )
}
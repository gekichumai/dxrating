import { CategoryEnum, DifficultyEnum, VERSION_SLUG_MAP, type VersionEnum } from '@gekichumai/dxdata'
import type { SheetSortFilterForm } from './SheetSortFilter'

/**
 * Filters a link can set on the chart search (the home page), so another page can send a visitor to a filtered list:
 * `/?genre=maimai&versions=festival,festival-plus&constant=13.6-13.9&difficulties=master`. The list applies them once,
 * on top of the default filters, and drops them from the address; after that they are ordinary filters the visitor can
 * change. Values a link gets wrong are ignored, one parameter at a time. A link that sets no filter carries
 * `filters=default` (`/?q=<artist>&filters=default`), so the list still starts from the defaults rather than from the
 * filters this tab saved earlier: a link's list never depends on what the visitor filtered before.
 */
export interface SheetFilterLinkSearch {
  /** A genre (category) as the catalog spells it */
  genre?: string
  /** Version slugs, as in `/versions/<slug>`, comma-separated */
  versions?: string
  /** An internal level range, `min-max` */
  constant?: string
  /** Difficulties, comma-separated */
  difficulties?: string
  /** `default`: the link sets no filter, and the list starts from the defaults, not from the saved filters */
  filters?: string
}

export type SheetFilterPreset = Partial<
  Pick<SheetSortFilterForm['filters'], 'categories' | 'versions' | 'internalLevelValue' | 'difficulties'>
>

export const SHEET_FILTER_LINK_KEYS = ['genre', 'versions', 'constant', 'difficulties', 'filters'] as const

const DEFAULT_FILTERS = 'default'

const MAX_LENGTH = 512
const VERSION_BY_SLUG = new Map([...VERSION_SLUG_MAP].map(([version, slug]) => [slug, version as VersionEnum]))
const CATEGORIES = new Set<string>(Object.values(CategoryEnum))
const DIFFICULTIES = new Set<string>(Object.values(DifficultyEnum))

const LEVEL_MIN = 1
const LEVEL_MAX = 15

/** The search parameters of a filtered chart search link */
export function sheetFilterLinkSearch(preset: SheetFilterPreset): SheetFilterLinkSearch {
  const search: SheetFilterLinkSearch = {}
  if (preset.categories?.length === 1) search.genre = preset.categories[0]
  if (preset.versions?.length) {
    search.versions = preset.versions.map((version) => VERSION_SLUG_MAP.get(version)).join(',')
  }
  if (preset.internalLevelValue) {
    search.constant = `${preset.internalLevelValue.min.toFixed(1)}-${preset.internalLevelValue.max.toFixed(1)}`
  }
  if (preset.difficulties?.length) search.difficulties = preset.difficulties.join(',')
  if (!Object.keys(search).length) search.filters = DEFAULT_FILTERS
  return search
}

const list = (value: unknown) =>
  typeof value === 'string' && value.length <= MAX_LENGTH ? value.split(',').map((item) => item.trim()) : []

/** The filters a link sets (none, `{}`, for `filters=default`), or null when it is not a filter link */
export function parseSheetFilterLink(
  search: Partial<Record<keyof SheetFilterLinkSearch, unknown>>,
): SheetFilterPreset | null {
  const preset: SheetFilterPreset = {}
  if (typeof search.genre === 'string' && CATEGORIES.has(search.genre)) {
    preset.categories = [search.genre as CategoryEnum]
  }
  const versions = list(search.versions).flatMap((slug) => VERSION_BY_SLUG.get(slug.toLowerCase()) ?? [])
  if (versions.length) preset.versions = versions
  if (typeof search.constant === 'string') {
    const match = /^(\d{1,2}(?:\.\d)?)-(\d{1,2}(?:\.\d)?)$/.exec(search.constant)
    const min = Number(match?.[1])
    const max = Number(match?.[2])
    if (match && min >= LEVEL_MIN && max <= LEVEL_MAX && min <= max) preset.internalLevelValue = { min, max }
  }
  const difficulties = list(search.difficulties).filter((difficulty) => DIFFICULTIES.has(difficulty))
  if (difficulties.length) preset.difficulties = difficulties as DifficultyEnum[]
  return Object.keys(preset).length || search.filters === DEFAULT_FILTERS ? preset : null
}

/** Search parameters as a link sets them, read leniently: anything else is left for the route to ignore */
export const readSheetFilterLinkSearch = (search: Record<string, unknown>): SheetFilterLinkSearch => {
  const read: SheetFilterLinkSearch = {}
  for (const key of SHEET_FILTER_LINK_KEYS) {
    const value = search[key]
    if (typeof value === 'string' && value.length <= MAX_LENGTH) read[key] = value
    // A bare number (`?constant=13`) arrives parsed as one
    else if (typeof value === 'number') read[key] = String(value)
  }
  return read
}
import { CategoryEnum } from '@gekichumai/dxdata'
import { SEARCH_QUERY_MAX_LENGTH } from '@/components/sheet/searchQuerySeed'

/**
 * What to search for a name, or null for a blank one. A name longer than the search accepts (a few anime tie-ins credit
 * the whole cast, 112 and 132 characters) is searched by its start: the search matches any part of an artist or
 * designer, so the start still finds the song, while the whole name would open the search page's error.
 */
export const nameSearchQuery = (name: string): string | null => {
  const trimmed = name.trim()
  if (!trimmed) return null
  if (trimmed.length <= SEARCH_QUERY_MAX_LENGTH) return trimmed
  // Cut at the last space that fits, so the query ends on a whole word, unless that would drop most of it
  const head = trimmed.slice(0, SEARCH_QUERY_MAX_LENGTH + 1)
  const lastSpace = head.search(/\s\S*$/u)
  let cut = lastSpace > SEARCH_QUERY_MAX_LENGTH / 2 ? head.slice(0, lastSpace) : head.slice(0, SEARCH_QUERY_MAX_LENGTH)
  // Never end on half of a surrogate pair (an emoji or a rare kanji)
  if (/[\uD800-\uDBFF]$/u.test(cut)) cut = cut.slice(0, -1)
  return cut.trimEnd()
}

/** The chart search (Home) for a name, or null for a blank one: the search matches artists and chart designers as well as titles */
export const nameSearchPath = (name: string): string | null => {
  const query = nameSearchQuery(name)
  return query === null ? null : `/?q=${encodeURIComponent(query)}`
}

const GENRES = new Set<string>(Object.values(CategoryEnum))

/** Whether a value is one of the genres the list's genre filter knows */
export const isGenre = (value: string | undefined): value is CategoryEnum => !!value && GENRES.has(value)

/** The chart search filtered to one genre (`/?genre=`) */
export const genreListPath = (genre: CategoryEnum) => `/?genre=${encodeURIComponent(genre)}`

/** A chart designer worth searching for, or null: the catalog writes "-" for an unknown one */
export const linkableDesigner = (designer: string | undefined): string | null => {
  const trimmed = designer?.trim()
  return trimmed && trimmed !== '-' ? trimmed : null
}
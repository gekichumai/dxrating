import { CategoryEnum } from '@gekichumai/dxdata'

/** The chart search (Home) for a name: the search matches artists and chart designers as well as titles */
export const nameSearchPath = (name: string) => `/?q=${encodeURIComponent(name.trim())}`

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
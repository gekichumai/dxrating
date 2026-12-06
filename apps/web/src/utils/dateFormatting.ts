const DAY_MS = 1000 * 60 * 60 * 24
const RELEASE_DATE_TIME_ZONE = 'UTC'

const dateFormatters = new Map<string, Intl.DateTimeFormat>()
const relativeTimeFormatters = new Map<string, Intl.RelativeTimeFormat>()

function getDateFormatter(locale: string) {
  const cached = dateFormatters.get(locale)
  if (cached) return cached

  const formatter = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: RELEASE_DATE_TIME_ZONE,
  })
  dateFormatters.set(locale, formatter)
  return formatter
}

function getRelativeTimeFormatter(locale: string) {
  const cached = relativeTimeFormatters.get(locale)
  if (cached) return cached

  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  relativeTimeFormatters.set(locale, formatter)
  return formatter
}

export function sheetReleaseDateTimestamp(releaseDate: string | undefined) {
  if (!releaseDate) return 0

  const timestamp = Date.parse(`${releaseDate}T00:00:00.000Z`)
  return Number.isFinite(timestamp) ? timestamp : 0
}

export function formatSheetReleaseDateParts(releaseDate: string, locale: string, referenceTime: number) {
  const timestamp = sheetReleaseDateTimestamp(releaseDate)
  const referenceTimestamp = Number.isFinite(referenceTime) ? referenceTime : Date.now()
  const releaseDay = Math.floor(timestamp / DAY_MS)
  const referenceDay = Math.floor(referenceTimestamp / DAY_MS)

  return {
    absoluteDate: getDateFormatter(locale).format(new Date(timestamp)),
    relativeDate: getRelativeTimeFormatter(locale).format(releaseDay - referenceDay, 'day'),
  }
}
/** The UTC day (YYYY-MM-DD) of an RFC 3339 time such as the catalog's `updatedAt`, or '' when it has none */
export function utcDayOf(time: string): string {
  const timestamp = Date.parse(time)
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : ''
}

/** A date-only value (YYYY-MM-DD) in the locale's medium date style, read in UTC like release dates */
export function formatCalendarDate(date: string, locale: string) {
  return getDateFormatter(locale).format(new Date(sheetReleaseDateTimestamp(date)))
}
const monthFormatters = new Map<string, Intl.DateTimeFormat>()

/**
 * A date-only value (YYYY-MM-DD) as the locale's year and short month ("Sep 2026", "2026年9月"), read in UTC.
 * Always the Gregorian calendar with Latin digits, so the year matches the version timeline's era headings
 * ("2012–2018") in every locale: Thai would otherwise default to the Buddhist era and Burmese to Burmese digits.
 */
export function formatCalendarMonth(date: string, locale: string) {
  let formatter = monthFormatters.get(locale)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      timeZone: RELEASE_DATE_TIME_ZONE,
      calendar: 'gregory',
      numberingSystem: 'latn',
    })
    monthFormatters.set(locale, formatter)
  }
  return formatter.format(new Date(sheetReleaseDateTimestamp(date)))
}
/**
 * A time of day (hour and minute) in the viewer's own time zone, the locale's clock style ("2:00 AM", "2:00"), always
 * with Latin digits. Only for text the client renders: the server's time zone is not the viewer's.
 */
export function formatLocalTime(timestamp: number, locale: string, timeZone?: string) {
  return new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    numberingSystem: 'latn',
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(timestamp))
}
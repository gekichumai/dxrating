import { memo, useEffect, useMemo, useState } from 'react'
import { useRenderedAt } from './renderEnvironment'
import { useLocale } from '@/i18n/LocaleProvider'

/**
 * The current time for relative-time text: the render time first, so the server render and hydration agree, then the
 * browser clock, refreshed each minute. The server HTML can be a cached copy rendered hours or days earlier
 * (setup/html-cache.ts), so text that stayed on the render time would stay that far behind.
 */
export function useMinuteNow() {
  const renderedAt = useRenderedAt()
  const [now, setNow] = useState(renderedAt)

  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])

  return now
}

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const WEEK_MS = 7 * DAY_MS
/** The mean Gregorian month and year */
const MONTH_MS = 30.436875 * DAY_MS
const YEAR_MS = 365.2425 * DAY_MS

const UNITS: readonly [limit: number, unit: Intl.RelativeTimeFormatUnit, size: number][] = [
  [MINUTE_MS, 'second', SECOND_MS],
  [HOUR_MS, 'minute', MINUTE_MS],
  [DAY_MS, 'hour', HOUR_MS],
  [WEEK_MS, 'day', DAY_MS],
  [MONTH_MS, 'week', WEEK_MS],
  [YEAR_MS, 'month', MONTH_MS],
  [Infinity, 'year', YEAR_MS],
]

const relativeFormatters = new Map<string, Intl.RelativeTimeFormat>()

/**
 * `time` relative to `now` ("3 hr. ago", "yesterday"), from the elapsed time alone. Units that count calendar days or
 * weeks (date-fns' intlFormatDistance) depend on the time zone: the Worker renders in UTC, so a browser where a local
 * midnight fell between the two times hydrated "yesterday" over "3 hr. ago" (React #418 on every page, meta#99).
 */
export function formatRelativeTime(time: number, now: number, locale: string, style: 'long' | 'short' = 'long') {
  const elapsed = time - now
  const [, unit, size] = UNITS.find(([limit]) => Math.abs(elapsed) < limit)!
  const key = `${locale}:${style}`
  let formatter = relativeFormatters.get(key)
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style })
    relativeFormatters.set(key, formatter)
  }
  // `|| 0` turns -0 into 0, which reads "now" rather than "0 sec. ago"
  return formatter.format(Math.trunc(elapsed / size) || 0, unit)
}

export const useTime = (time?: string, length: 'short' | 'normal' = 'normal') => {
  const locale = useLocale()
  const now = useMinuteNow()
  // The absolute time is in the browser's zone, which the server can't know: until mount it reads in UTC
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  return useMemo(() => {
    const timestamp = time ? Date.parse(time) : Number.NaN
    if (Number.isNaN(timestamp)) return 'unknown'

    if (length === 'short') {
      // Abbreviated units ("59 min. ago") so the header's build line fits beside the action pill at 375px.
      return formatRelativeTime(timestamp, now, locale, 'short')
    }
    const dateString = new Date(timestamp).toLocaleString(
      locale,
      mounted ? undefined : { timeZone: 'UTC', timeZoneName: 'short' },
    )
    return `${dateString} (${formatRelativeTime(timestamp, now, locale)})`
  }, [time, length, locale, now, mounted])
}

/** Self-refreshing relative time display. Rerenders only itself once per minute. */
export const RelativeTime = memo(({ time, length }: { time?: string; length?: 'short' | 'normal' }) => {
  const formatted = useTime(time, length)
  return <>{formatted}</>
})
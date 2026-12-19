/** A maimai NET server: Japan (maimaidx.jp) or International (maimaidx-eng.com) */
export type NetServer = 'jp' | 'intl'

/**
 * Each maimai NET server's daily maintenance, as [start, end) hours in Japan time. The one table the backend (the
 * import's answer, the status endpoint) and the web app (the import notice, the automatic import's wait) read.
 *
 * - Japan (maimaidx.jp): 4:00 to 7:00 JST (SEGA's guide to its NET services, https://otogame-net.com/faq/).
 * - International (maimaidx-eng.com): 1:00 to 2:00 JST. Not published by SEGA; read from production (meta#99): in the
 *   30 days to 2026-12-06 no international import succeeded between 16:00 and 17:00 UTC, against 22 to 91 in every
 *   other hour, the last success of each day was at 15:59 UTC or earlier and the first after it at 17:00 UTC or later.
 *   Through 2026-11-29 imports in that hour mostly met SEGA's maintenance page; since 2026-11-30 maimaidx-eng.com
 *   refuses the connection (`connect ECONNREFUSED`, DXRATING-BACKEND-27). The SEGA ID gateway stays up through it, so
 *   a probe of the login page cannot see this window.
 *
 * Japan has no daylight saving time, so a window is the same instant every day in every time zone.
 */
export const NET_DAILY_MAINTENANCE: Readonly<Record<NetServer, { readonly start: number; readonly end: number }>> = {
  jp: { start: 4, end: 7 },
  intl: { start: 1, end: 2 },
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** Midnight in Japan of the Japanese day that contains `now`, as epoch milliseconds */
const japanMidnight = (now: number): number => {
  const japan = new Date(now + JST_OFFSET_MS)
  return Date.UTC(japan.getUTCFullYear(), japan.getUTCMonth(), japan.getUTCDate()) - JST_OFFSET_MS
}

/**
 * The daily maintenance window of a maimai NET server that contains `now` (epoch milliseconds), as epoch milliseconds,
 * or null. The start is inside the window, the end is not.
 */
export const netDailyMaintenanceWindow = (server: NetServer, now: number): { start: number; end: number } | null => {
  const { start, end } = NET_DAILY_MAINTENANCE[server]
  const midnight = japanMidnight(now)
  const window = { start: midnight + start * HOUR_MS, end: midnight + end * HOUR_MS }
  return now >= window.start && now < window.end ? window : null
}

/**
 * The next instant after `now` at which {@link netDailyMaintenanceWindow} changes its answer: the end of the window
 * `now` is in, or else the start of the next one.
 */
export const nextNetDailyMaintenanceChange = (server: NetServer, now: number): number => {
  const current = netDailyMaintenanceWindow(server, now)
  if (current) return current.end
  const today = japanMidnight(now) + NET_DAILY_MAINTENANCE[server].start * HOUR_MS
  return today > now ? today : today + DAY_MS
}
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
 * Japan has no daylight saving time, so a window is the same instant every day in every time zone. On some weekdays
 * a server's window runs longer: {@link NET_WEEKLY_OVERRUN}.
 */
export const NET_DAILY_MAINTENANCE: Readonly<Record<NetServer, { readonly start: number; readonly end: number }>> = {
  jp: { start: 4, end: 7 },
  intl: { start: 1, end: 2 },
}

/**
 * Weekdays (in Japan, 0 = Sunday) on which a server's daily window ends later, with that later end in Japan time.
 *
 * - International, Wednesday until 4:00 JST. Read from production (meta#99): on 2026-12-09, 12-16 and 12-23 (all
 *   Wednesdays in Japan) maimaidx-eng.com went on refusing connections after the daily hour (`connect ECONNREFUSED`,
 *   DXRATING-BACKEND-27 and -35): failures from 2:15 to 3:48 JST and no international import succeeded from 2:00
 *   until 4:00 JST, against successes in the same hours on every other day. The last failure was at 3:48 JST, so the end
 *   is 4:00. Not published by SEGA; Japan's server shows no such overrun. A refused connection after 4:00 on a
 *   Wednesday is reported again (DXRATING-BACKEND-27): read it as SEGA running later, and move the end with the data.
 *   An early finish still holds the web's automatic import until 4:05; a manual import is answered by maimai NET.
 */
export const NET_WEEKLY_OVERRUN: Readonly<
  Partial<Record<NetServer, { readonly weekday: number; readonly end: number }>>
> = {
  intl: { weekday: 3, end: 4 },
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** Midnight in Japan of the Japanese day that contains `now`, as epoch milliseconds */
const japanMidnight = (now: number): number => {
  const japan = new Date(now + JST_OFFSET_MS)
  return Date.UTC(japan.getUTCFullYear(), japan.getUTCMonth(), japan.getUTCDate()) - JST_OFFSET_MS
}

/** A server's maintenance window on the Japanese day that starts at `midnight`: the daily hours, longer on its overrun weekday */
const windowOfDay = (server: NetServer, midnight: number): { start: number; end: number } => {
  const { start, end } = NET_DAILY_MAINTENANCE[server]
  const overrun = NET_WEEKLY_OVERRUN[server]
  const weekday = new Date(midnight + JST_OFFSET_MS).getUTCDay()
  const hours = overrun && overrun.weekday === weekday ? Math.max(end, overrun.end) : end
  return { start: midnight + start * HOUR_MS, end: midnight + hours * HOUR_MS }
}

/**
 * The maintenance window of a maimai NET server that contains `now` (epoch milliseconds), as epoch milliseconds, or
 * null: the daily hours ({@link NET_DAILY_MAINTENANCE}), which run until the later end on the server's overrun weekday
 * ({@link NET_WEEKLY_OVERRUN}). The start is inside the window, the end is not.
 */
export const netDailyMaintenanceWindow = (server: NetServer, now: number): { start: number; end: number } | null => {
  const window = windowOfDay(server, japanMidnight(now))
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
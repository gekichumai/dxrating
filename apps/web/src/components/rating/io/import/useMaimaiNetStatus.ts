import { type NetServer, netDailyMaintenanceWindow, nextNetDailyMaintenanceChange } from '@gekichumai/maimai-domain'
import { type QueryClient, useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { orpc } from '@/lib/orpc'

const statusQuery = (enabled = true) =>
  orpc.maimaiNet.status.queryOptions({
    enabled: enabled && !import.meta.env.SSR,
    staleTime: 5 * 60 * 1000,
    retry: false,
  })

/** Whether a maimai NET region is in maintenance, and until when if that is known */
export interface NetRegionMaintenance {
  readonly maintenance: boolean
  /** The end of the server's daily window (epoch milliseconds) while it is inside it, else null */
  readonly until: number | null
}

/**
 * Re-renders at the next edge of either server's daily window, so a notice that stays open across 1:00 or 2:00 JST (4:00 on Wednesdays)
 * appears or goes away by itself
 */
const subscribeToWindowEdges = (onChange: () => void) => {
  let timer: ReturnType<typeof setTimeout>
  const schedule = () => {
    const now = Date.now()
    const next = Math.min(nextNetDailyMaintenanceChange('intl', now), nextNetDailyMaintenanceChange('jp', now))
    timer = setTimeout(() => {
      onChange()
      schedule()
    }, next - now)
  }
  schedule()
  return () => clearTimeout(timer)
}

/** Both servers' window ends as one string, so the snapshot only changes at an edge */
const windowSnapshot = () => {
  const now = Date.now()
  return `${netDailyMaintenanceWindow('intl', now)?.end ?? ''}|${netDailyMaintenanceWindow('jp', now)?.end ?? ''}`
}

/**
 * How far apart the viewer's clock and the backend's may be when deciding which daily window a backend answer falls in.
 * A minute or two either way is common on phones; the windows themselves are an hour or more.
 */
const CLOCK_ALLOWANCE_MS = 2 * 60 * 1000

/**
 * Whether a backend answer, fetched at `fetchedAt` (the viewer's clock), says the server is in maintenance for a reason
 * the daily window does not already cover. Inside a server's daily window the backend answers `maintenance` whatever its
 * probe saw (`router.ts`), so an answer fetched in or near a window says nothing beyond the window: the window is read
 * from the clock instead, and once it ends that answer no longer counts. Without this, a `maintenance` answer cached at
 * 01:58 JST would keep the notice up after 2:00 until the query refetched.
 */
const reportedOutsideWindow = (server: NetServer, status: unknown, fetchedAt: number) =>
  status === 'maintenance' &&
  !netDailyMaintenanceWindow(server, fetchedAt) &&
  !netDailyMaintenanceWindow(server, fetchedAt - CLOCK_ALLOWANCE_MS) &&
  !netDailyMaintenanceWindow(server, fetchedAt + CLOCK_ALLOWANCE_MS)

const regionMaintenance = (reported: boolean, windowEnd: string | undefined): NetRegionMaintenance => {
  const until = windowEnd ? Number(windowEnd) : null
  return { maintenance: reported || until !== null, until }
}

/**
 * Whether each maimai NET region is in maintenance: inside its server's daily window (`NET_DAILY_MAINTENANCE` in
 * `@gekichumai/maimai-domain`), which needs no request and gives the end, or when SEGA's login page says so, as the
 * backend last saw it (checked at most every 5 minutes). That probe cannot see the international window (1:00 to 2:00
 * JST, until 4:00 on Wednesdays): the SEGA ID gateway stays up while maimaidx-eng.com refuses connections. The status is only fetched while an
 * import entry point is open; any failure reads as "not known to be in maintenance".
 */
export const useMaimaiNetStatus = (enabled: boolean): Record<NetServer, NetRegionMaintenance> => {
  const { data, dataUpdatedAt } = useQuery(statusQuery(enabled))
  // No window on the server: the clock is the viewer's, and the import UI only opens once the page is interactive
  const [intlEnd, jpEnd] = useSyncExternalStore(subscribeToWindowEdges, windowSnapshot, () => '|').split('|')
  return {
    intl: regionMaintenance(reportedOutsideWindow('intl', data?.intl.status, dataUpdatedAt), intlEnd),
    jp: regionMaintenance(reportedOutsideWindow('jp', data?.jp.status, dataUpdatedAt), jpEnd),
  }
}

/**
 * The same status, asked once before the automatic import signs in, so the saved password is not sent while SEGA is
 * down. Inside the server's daily window that needs no request. Shares the cache with {@link useMaimaiNetStatus}; any
 * failure reads as "not known to be in maintenance".
 */
export async function isMaimaiNetInMaintenance(queryClient: QueryClient, region: NetServer): Promise<boolean> {
  if (netDailyMaintenanceWindow(region, Date.now())) return true
  try {
    const options = statusQuery()
    const status = await queryClient.fetchQuery(options)
    const fetchedAt = queryClient.getQueryState(options.queryKey)?.dataUpdatedAt ?? Date.now()
    return reportedOutsideWindow(region, status[region].status, fetchedAt)
  } catch {
    return false
  }
}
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
 * Re-renders at the next edge of either server's daily window, so a notice that stays open across 1:00 or 2:00 JST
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

const regionMaintenance = (reported: boolean, windowEnd: string | undefined): NetRegionMaintenance => {
  const until = windowEnd ? Number(windowEnd) : null
  return { maintenance: reported || until !== null, until }
}

/**
 * Whether each maimai NET region is in maintenance: inside its server's daily window (`NET_DAILY_MAINTENANCE` in
 * `@gekichumai/maimai-domain`), which needs no request and gives the end, or when SEGA's login page says so, as the
 * backend last saw it (checked at most every 5 minutes). That probe cannot see the international window (1:00 to 2:00
 * JST): the SEGA ID gateway stays up while maimaidx-eng.com refuses connections. The status is only fetched while an
 * import entry point is open; any failure reads as "not known to be in maintenance".
 */
export const useMaimaiNetStatus = (enabled: boolean): Record<NetServer, NetRegionMaintenance> => {
  const { data } = useQuery(statusQuery(enabled))
  // No window on the server: the clock is the viewer's, and the import UI only opens once the page is interactive
  const [intlEnd, jpEnd] = useSyncExternalStore(subscribeToWindowEdges, windowSnapshot, () => '|').split('|')
  return {
    intl: regionMaintenance(data?.intl.status === 'maintenance', intlEnd),
    jp: regionMaintenance(data?.jp.status === 'maintenance', jpEnd),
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
    const status = await queryClient.fetchQuery(statusQuery())
    return status[region].status === 'maintenance'
  } catch {
    return false
  }
}
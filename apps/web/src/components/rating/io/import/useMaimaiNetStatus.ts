import { type QueryClient, useQuery } from '@tanstack/react-query'
import { orpc } from '@/lib/orpc'

const statusQuery = (enabled = true) =>
  orpc.maimaiNet.status.queryOptions({
    enabled: enabled && !import.meta.env.SSR,
    staleTime: 5 * 60 * 1000,
    retry: false,
  })

/**
 * Whether SEGA has each maimai NET region in maintenance, as the backend last saw it (checked at most every 5 minutes).
 * Only fetched while an import entry point is open; any failure reads as "not known to be in maintenance".
 */
export const useMaimaiNetStatus = (enabled: boolean) => {
  const { data } = useQuery(statusQuery(enabled))
  return {
    intl: data?.intl.status === 'maintenance',
    jp: data?.jp.status === 'maintenance',
  }
}
/**
 * The same status, asked once before the automatic import signs in, so the saved password is not sent while SEGA is
 * down. Shares the cache with {@link useMaimaiNetStatus}; any failure reads as "not known to be in maintenance".
 */
export async function isMaimaiNetInMaintenance(queryClient: QueryClient, region: 'intl' | 'jp'): Promise<boolean> {
  try {
    const status = await queryClient.fetchQuery(statusQuery())
    return status[region].status === 'maintenance'
  } catch {
    return false
  }
}
import { useQuery } from '@tanstack/react-query'
import { requestQuery } from '@/lib/query'
import type { PlaylogDTO } from '@/lib/serverTypes'

const PAGE_LIMIT = 1000

/**
 * Every playlog of a cloud save: pages from revision 0 while the server says there are more. A playlog upgraded
 * between two pages comes back again at its new revision, so the later copy replaces the earlier one.
 */
export async function fetchAllPlaylogs(userId: string, saveId: string): Promise<PlaylogDTO[]> {
  const { privateApiClientFor } = await import('@/lib/privateApi')
  const client = privateApiClientFor(userId)
  const playlogs = new Map<PlaylogDTO['id'], PlaylogDTO>()
  let since = 0
  for (;;) {
    const page = await client.cloudSave.playlogs.changes({ id: saveId, since, limit: PAGE_LIMIT })
    for (const playlog of page.playlogs) playlogs.set(playlog.id, playlog)
    // A page that does not move the cursor would repeat forever
    if (!page.hasMore || page.nextSince <= since) return [...playlogs.values()]
    since = page.nextSince
  }
}

/** The playlogs of the active cloud save; the request names the account and the save, so one never reads another's */
export const usePlaylogs = (userId: string | null | undefined, saveId: string | null) =>
  useQuery({
    ...requestQuery('playlogs', { user: userId ?? null, save: saveId }, ({ user, save }) =>
      fetchAllPlaylogs(user!, save!),
    ),
    enabled: !!userId && !!saveId,
    staleTime: 60_000,
  })
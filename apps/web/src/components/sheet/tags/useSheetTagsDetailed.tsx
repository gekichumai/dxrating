import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import type { z } from 'zod'
import { authClient } from '../../../lib/auth-client'
import { TAG_SONG_HIDDEN_SCORE_THRESHOLD, type SheetTagSongSchema } from '../../../lib/contract'
import { orpc } from '../../../lib/orpc'
import { rememberSheetTagSongs } from '../../../catalog/communityOverlay'
import { useCombinedTags } from '../../../models/useCombinedTags'
import type { FlattenedSheet } from '../../../songs'

export type SheetTagSong = z.infer<typeof SheetTagSongSchema>

/**
 * Per-sheet tag associations with their full vote breakdown, including the ones
 * buried below {@link TAG_SONG_HIDDEN_SCORE_THRESHOLD} that the global tag list
 * filters out. Tag and group metadata is joined in from the shared tag list.
 */
export const useSheetTagsDetailed = (sheet: FlattenedSheet) => {
  const { data: combinedTags } = useCombinedTags()
  const queryClient = useQueryClient()

  const { data, isLoading, error, refetch } = useQuery(
    orpc.tags.sheetTags.queryOptions({
      input: { songId: sheet.songId, sheetType: sheet.type, sheetDifficulty: sheet.difficulty },
    }),
  )

  const groupOrder = combinedTags?.tagGroups.map((g) => g.id) ?? []

  const entries = (data ?? [])
    .flatMap((association) => {
      const tag = combinedTags?.tags.find((t) => t.id === association.tag_id)
      if (!tag) return []
      return [
        {
          ...association,
          tag,
          group: combinedTags?.tagGroups.find((group) => group.id === tag.group_id),
          hidden: association.score <= TAG_SONG_HIDDEN_SCORE_THRESHOLD,
        },
      ]
    })
    .sort((a, b) => groupOrder.indexOf(a.tag.group_id ?? -1) - groupOrder.indexOf(b.tag.group_id ?? -1))

  // Attaching, detaching and voting change which associations the shared list shows. It comes through the edge
  // cache, so reloading it right after a write would bring back the copy from before the write; this sheet's part of
  // it is rebuilt from the fresh per-sheet read instead, now and in every later load.
  const refresh = useCallback(async () => {
    const { data: fresh } = await refetch()
    if (!fresh) return
    const ref = { song_id: sheet.songId, sheet_type: sheet.type, sheet_difficulty: sheet.difficulty }
    rememberSheetTagSongs(
      queryClient,
      ref,
      fresh
        .filter((association) => association.score > TAG_SONG_HIDDEN_SCORE_THRESHOLD)
        .map(({ tag_id }) => ({ ...ref, sheet_id: sheet.id, tag_id })),
    )
  }, [refetch, queryClient, sheet.id, sheet.songId, sheet.type, sheet.difficulty])

  return {
    data: entries,
    // Tag metadata is required before an entry can be rendered at all.
    isLoading: isLoading || !combinedTags,
    error,
    refresh,
  }
}

export type SheetTagEntry = ReturnType<typeof useSheetTagsDetailed>['data'][number]

/**
 * The signed-in user's own votes for the given associations, keyed by id. Requests carry the account's cookie, and
 * resetQueriesOnAccountChange drops every cached response when the account changes, so no key names the account.
 */
export const useUserTagVotes = (tagSongIds: readonly number[]) => {
  const { data: sessionData } = authClient.useSession()
  const signedIn = Boolean(sessionData?.user)

  const { data, refetch } = useQuery({
    ...orpc.tags.userVotes.queryOptions({
      input: signedIn && tagSongIds.length > 0 ? { tagSongIds: [...tagSongIds] } : skipToken,
    }),
    refetchOnWindowFocus: false,
  })

  return { data: (signedIn ? data : undefined) ?? {}, refetch }
}
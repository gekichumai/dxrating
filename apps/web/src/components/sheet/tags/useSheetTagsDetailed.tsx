import { TAG_SONG_HIDDEN_SCORE_THRESHOLD } from '@gekichumai/api-contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { authClient } from '../../../lib/auth-client'
import { orpc } from '../../../lib/orpc'
import { requestQuery } from '../../../lib/query'
import { rememberSheetTagSongs } from '../../../catalog/communityOverlay'
import { useCombinedTags } from '../../../models/useCombinedTags'
import type { FlattenedSheet } from '../../../songs'

/**
 * The chart's tags, each with its association (ID and vote counts) when the per-sheet read has answered.
 *
 * That read also brings the associations buried below {@link TAG_SONG_HIDDEN_SCORE_THRESHOLD}, which the shared tag
 * list leaves out. Until it answers, and when it fails (the web and the backend deploy and roll back separately, so
 * the route may be missing), the chart shows the shared list's tags without voting.
 */
export const useSheetTagsDetailed = (sheet: FlattenedSheet) => {
  const { data: combinedTags, isLoading } = useCombinedTags()
  const queryClient = useQueryClient()

  const { data: associations, refetch } = useQuery(
    orpc.tags.sheetTags.queryOptions({
      input: { songId: sheet.songId, sheetType: sheet.type, sheetDifficulty: sheet.difficulty },
    }),
  )

  const groupOrder = combinedTags?.tagGroups.map((g) => g.id) ?? []

  const tagsOnSheet =
    associations?.map((association) => ({ tagId: association.tag_id, association })) ??
    (combinedTags?.tagSongs ?? [])
      .filter(
        (tagSong) =>
          tagSong.song_id === sheet.songId &&
          tagSong.sheet_type === sheet.type &&
          tagSong.sheet_difficulty === sheet.difficulty,
      )
      .map((tagSong) => ({ tagId: tagSong.tag_id, association: null }))

  const entries = tagsOnSheet
    .flatMap(({ tagId, association }) => {
      const tag = combinedTags?.tags.find((t) => t.id === tagId)
      if (!tag) return []
      return [
        {
          tag,
          group: combinedTags?.tagGroups.find((group) => group.id === tag.group_id),
          association,
          hidden: association !== null && association.score <= TAG_SONG_HIDDEN_SCORE_THRESHOLD,
        },
      ]
    })
    .sort((a, b) => groupOrder.indexOf(a.tag.group_id ?? -1) - groupOrder.indexOf(b.tag.group_id ?? -1))

  // Attaching, detaching and voting change which associations the shared list shows. It comes through the edge
  // cache, so reloading it right after a write would bring back the copy from before the write; this sheet's part of
  // it is rebuilt from the fresh per-sheet read instead, now and in every later load.
  const refresh = useCallback(async () => {
    const { data: fresh, isSuccess } = await refetch()
    // A failed refetch still answers the copy from before the write
    if (!isSuccess) return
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
    isLoading,
    refresh,
  }
}

export type SheetTagEntry = ReturnType<typeof useSheetTagsDetailed>['data'][number]

export type TagAssociation = NonNullable<SheetTagEntry['association']>

/**
 * The signed-in user's own votes for the given associations, keyed by id. The request names the account it is for, so
 * the server refuses it when the session has become another account's.
 */
export const useUserTagVotes = (tagSongIds: readonly number[]) => {
  const { data: sessionData } = authClient.useSession()
  const userId = sessionData?.user.id ?? null

  const { data, refetch } = useQuery({
    ...requestQuery('tagVotes', { user: userId, tagSongIds }, async ({ user, tagSongIds: ids }) => {
      const { privateApiClientFor } = await import('../../../lib/privateApi')
      return privateApiClientFor(user!).tagVotes.mine({ tagSongIds: [...ids] })
    }),
    enabled: userId !== null && tagSongIds.length > 0,
    refetchOnWindowFocus: false,
  })

  return { data: (userId === null ? undefined : data) ?? {}, refetch }
}
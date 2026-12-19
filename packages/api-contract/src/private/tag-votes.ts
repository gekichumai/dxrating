import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'
import { fromQuery, PgBigint, PgInteger, PgText } from './storable.ts'

const oc = contractBuilder.errors({})

export const MyTagVotesInputSchema = z.object({
  tagSongIds: z.array(fromQuery(PgBigint.min(1))).max(500),
})

/** The caller's vote (1 or -1) by the association ID the request named; one without a vote is left out */
export const MyTagVotesSchema = z.record(PgText, PgInteger)

/**
 * The signed-in user's own tag votes. Casting a vote and the vote counts are public routes (`tags.vote`,
 * `tags.sheetTags`); which way one account voted is only ever answered to that account, so it lives here with the
 * account binding and the private cache headers of `/me`.
 */
export const tagVotesContract = {
  mine: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/me/tag-votes',
        summary: "Get the signed-in user's votes for a set of tag-sheet associations",
        tags: ['internal', 'community'],
      }),
    )
    .input(MyTagVotesInputSchema)
    .output(MyTagVotesSchema),
}
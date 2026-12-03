import { createORPCClient } from '@orpc/client'
import { oc, type RouterContractClient } from '@orpc/contract'
import type { JsonifiedClient } from '@orpc/openapi'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { dailyPuzzleContract, decodeLegacyErrorResponse } from '@gekichumai/api-contract'

/** Only the daily puzzle routes: they read and write no account, so their requests name none */
const contract = oc.router({ dailyPuzzle: dailyPuzzleContract })

/**
 * The client of the daily puzzle routes (gekichumai/meta#99). They are private routes (an experiment, kept out of the
 * public contract), but they need no session and answer every caller alike, so unlike `privateApiClientFor` this
 * client names no account. Its type reaches no other private route, so an account-scoped request cannot go through it.
 * Load it with a dynamic import.
 */
export const dailyPuzzleApiClient: JsonifiedClient<RouterContractClient<typeof contract>> = createORPCClient(
  new OpenAPILink(contract, {
    origin: import.meta.env.VITE_BACKEND_URL,
    url: '/api/v1',
    customErrorResponseBodyDecoder: decodeLegacyErrorResponse,
    fetch: (r, i) => fetch(r, { ...i, credentials: 'include' }),
  }),
)
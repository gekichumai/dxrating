import { createORPCClient } from '@orpc/client'
import { oc, type RouterContractClient } from '@orpc/contract'
import type { JsonifiedClient } from '@orpc/openapi'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { chartPuzzleContract, dailyPuzzleContract, decodeLegacyErrorResponse } from '@gekichumai/api-contract'

/** Only the daily puzzle routes: they read and write no account, so their requests name none */
const contract = oc.router({ dailyPuzzle: dailyPuzzleContract, chartPuzzle: chartPuzzleContract })

/**
 * The daily puzzles use private routes that need no session. This client names no account and its type
 * excludes account-scoped requests. Load it with a dynamic import.
 */
export const dailyPuzzleApiClient: JsonifiedClient<RouterContractClient<typeof contract>> = createORPCClient(
  new OpenAPILink(contract, {
    origin: import.meta.env.VITE_BACKEND_URL,
    url: '/api/v1',
    customErrorResponseBodyDecoder: decodeLegacyErrorResponse,
    fetch: (r, i) => fetch(r, { ...i, credentials: 'include' }),
  }),
)
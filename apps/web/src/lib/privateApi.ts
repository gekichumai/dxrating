import { createORPCClient } from '@orpc/client'
import type { RouterContractClient } from '@orpc/contract'
import type { JsonifiedClient } from '@orpc/openapi'
import { OpenAPILink } from '@orpc/openapi/fetch'
import {
  CLOUD_SAVE_EXPECTED_USER_HEADER,
  decodeLegacyErrorResponse,
  type OpenServerValues,
} from '@gekichumai/api-contract'
import { privateAppContract } from './privateContract'

/** Its outputs are open (`OpenServerValues`): a newer backend may send an enum value this build does not know */
type Client = OpenServerValues<JsonifiedClient<RouterContractClient<typeof privateAppContract>>>

/** Every request of the link names `userId` as the account it is for; this module builds no other link */
const createLink = (userId: string) =>
  new OpenAPILink(privateAppContract, {
    origin: import.meta.env.VITE_BACKEND_URL,
    url: '/api/v1',
    headers: { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    customErrorResponseBodyDecoder: decodeLegacyErrorResponse,
    // Every private route needs the session cookie
    fetch: (r, i) => fetch(r, { ...i, credentials: 'include' }),
  })

const boundClients = new Map<string, Client>()

/**
 * The only client of the private routes; load this module with a dynamic import, only for signed-in users. Every
 * request names `userId` as the account it is for (`X-DXRating-Expected-User`): the server answers 409
 * `ACCOUNT_MISMATCH` instead of acting when the session became another account (§10), so another account's saves,
 * features or export are never read or written as this one's (gekichumai/meta#103). There is no client without an
 * account: a private request starts from the account it is for.
 */
export function privateApiClientFor(userId: string): Client {
  if (!userId) throw new TypeError('privateApiClientFor needs the account the requests are for')
  const known = boundClients.get(userId)
  if (known) return known
  const client: Client = createORPCClient(createLink(userId))
  boundClients.set(userId, client)
  return client
}
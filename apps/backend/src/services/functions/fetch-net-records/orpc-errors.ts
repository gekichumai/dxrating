import { ORPCError } from '@orpc/server'
import { NetImportError, NetRequestError, type NetImportErrorCode } from '../../../lib/functions/client'
import { scrubString } from '../../../lib/credential-hygiene'

/**
 * What `POST /io/import/maimai-net` answers when maimai NET, not DXRating, is why the import failed. Without this the
 * failure reaches oRPC as an unknown error and every case (maintenance, a wrong password, SEGA's error page) is
 * answered `500 Internal Server Error`, which is what the iOS app then shows.
 *
 * The status says who has to act: 503 for SEGA's maintenance (try later), 400 for a rejected login (fix the
 * credentials), 422 for an account without a usable Aime card, 502 for anything else SEGA answered or failed to
 * answer. `data.code` is the stable code clients switch on, the same one the SSE route sends as `code`; `message` is
 * a sentence a person can read, with the submitted ID and other credentials scrubbed.
 *
 * The NET failure stays in `cause`, so Sentry's classification (`classifyFailure`) still sees its code and step.
 */
const ANSWERS: Record<
  NetImportErrorCode,
  { readonly code: 'SERVICE_UNAVAILABLE' | 'BAD_REQUEST' | 'UNPROCESSABLE_CONTENT' | 'BAD_GATEWAY' }
> = {
  NET_MAINTENANCE: { code: 'SERVICE_UNAVAILABLE' },
  INVALID_CREDENTIALS: { code: 'BAD_REQUEST' },
  AIME_CARD_UNAVAILABLE: { code: 'UNPROCESSABLE_CONTENT' },
  TOKEN_ERROR: { code: 'BAD_GATEWAY' },
  UNKNOWN_ERROR: { code: 'BAD_GATEWAY' },
  INTERNAL_ERROR: { code: 'BAD_GATEWAY' },
}

export interface NetImportErrorData {
  /** The stable NET failure code, e.g. `NET_MAINTENANCE` or `INVALID_CREDENTIALS` */
  readonly code: NetImportErrorCode | 'NET_UNREACHABLE'
  /** The ERROR CODE maimai NET showed on its error page, digits only */
  readonly netErrorCode?: string
}

export const netImportOrpcError = <E>(
  error: E,
): ORPCError<string, NetImportErrorData> | Exclude<E, NetImportError | NetRequestError> => {
  if (error instanceof NetImportError) {
    const data: NetImportErrorData = {
      code: error.code,
      ...(error.netErrorCode ? { netErrorCode: error.netErrorCode } : {}),
    }
    return new ORPCError(ANSWERS[error.code].code, { message: scrubString(error.message), data, cause: error })
  }
  if (error instanceof NetRequestError) {
    const data: NetImportErrorData = { code: 'NET_UNREACHABLE' }
    return new ORPCError('BAD_GATEWAY', { message: 'Could not reach maimai NET. Try again later.', data, cause: error })
  }
  return error as Exclude<E, NetImportError | NetRequestError>
}
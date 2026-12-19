import { COMMON_ERROR_STATUS_MAP, ORPCError } from '@orpc/client'
import { CloudImportHttpError } from '@/models/scores/cloudImports'

/**
 * The coarse cause of an import failure that has no import error code, for analytics: never the error's message,
 * which can carry user data (a username in a URL, a server's echo of the request).
 *
 * - `error_kind`: the error's `name` (`TypeError`, `AbortError`, `ServerImportFailedError`…). `name` survives
 *   minification where `constructor.name` does not, and this app's error classes set it; a `DOMException` reports
 *   its name too (`AbortError`, `TimeoutError`). `ORPCError` is matched with `instanceof` (oRPC's own cross-copy
 *   check), not by name, so it is reported as `ORPCError` whatever the bundle does. A name that is not an identifier is `unnamed_error`; a thrown non-Error is `non_error`.
 * - `error_status`: the HTTP status, for a {@link CloudImportHttpError}, or for an `ORPCError` whose code is one of
 *   oRPC's common codes (`SERVICE_UNAVAILABLE` → 503, as `COMMON_ERROR_STATUS_MAP` maps it: the client error carries
 *   the code, not the status); absent otherwise.
 */
export interface ImportErrorKind {
  error_kind: string
  error_status?: number
}

const ERROR_NAME = /^[A-Za-z_$][\w$]{0,63}$/

const isDomException = (error: unknown): error is DOMException =>
  typeof DOMException !== 'undefined' && error instanceof DOMException

export function importErrorKindOf(error: unknown): ImportErrorKind {
  if (error instanceof ORPCError) {
    const code: unknown = error.code
    const status =
      typeof code === 'string' && Object.hasOwn(COMMON_ERROR_STATUS_MAP, code)
        ? COMMON_ERROR_STATUS_MAP[code as keyof typeof COMMON_ERROR_STATUS_MAP]
        : undefined
    return withStatus('ORPCError', status)
  }
  if (error instanceof CloudImportHttpError) return withStatus('CloudImportHttpError', error.status)
  if (!(error instanceof Error) && !isDomException(error)) return { error_kind: 'non_error' }
  const name: unknown = error.name
  return { error_kind: typeof name === 'string' && ERROR_NAME.test(name) ? name : 'unnamed_error' }
}

function withStatus(kind: string, status: unknown): ImportErrorKind {
  return typeof status === 'number' && Number.isInteger(status)
    ? { error_kind: kind, error_status: status }
    : { error_kind: kind }
}
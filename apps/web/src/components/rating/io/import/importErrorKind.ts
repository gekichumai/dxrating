import { COMMON_ERROR_STATUS_MAP, MalformedResponseError, ORPCError } from '@orpc/client'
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
 *   the code, not the status); absent otherwise. An `ORPCError` whose cause is oRPC's `MalformedResponseError` (a
 *   response that was not oRPC's) is `MalformedResponseError` with that response's status.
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
    // A response that is not oRPC's (a proxy's 502 page): its cause carries the status the answer came with
    if (error.cause instanceof MalformedResponseError) {
      return withStatus('MalformedResponseError', error.cause.response.status)
    }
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

/**
 * A copy of `error` to send to Sentry that keeps its stack and loses its message, which can carry user data. It is
 * named after the error's kind and has no cause or other properties. Its message is the kind and status
 * (`CloudImportHttpError 502`, `TypeError`): Sentry's Dedupe compares the exception's value, so failures that differ
 * only in status are not dropped as repeats of each other. Its stack is the original's with the header
 * (`TypeError: <message>`, V8's first line, which can span several lines) replaced by that label. A stack that still
 * contains the original message after that (an engine that puts it elsewhere) is dropped whole.
 */
export function messageFreeErrorOf(error: unknown, { error_kind, error_status }: ImportErrorKind): Error {
  const label = error_status === undefined ? error_kind : `${error_kind} ${error_status}`
  const copy = new Error(label)
  copy.name = error_kind
  const stack = error instanceof Error && typeof error.stack === 'string' ? error.stack : undefined
  const message = error instanceof Error && typeof error.message === 'string' ? error.message : ''
  if (!stack) {
    copy.stack = undefined
    return copy
  }
  const header = message ? `${error instanceof Error ? error.name : ''}: ${message}` : ''
  const body = header && stack.startsWith(header) ? `${label}${stack.slice(header.length)}` : stack
  copy.stack = message && body.includes(message) ? undefined : body
  return copy
}
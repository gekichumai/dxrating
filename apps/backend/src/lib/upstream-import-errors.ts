import { ORPCError } from '@orpc/server'

/**
 * This server has no credentials for an upstream integration (maishift, LXNS, Diving-Fish, Kamaitachi without their
 * keys). Every try answers the same 503 `not_configured` until an operator sets the key, so it is the server's setup,
 * not a failure, and Sentry leaves it out (DXRATING-BACKEND-3B). An upstream that rejects the key we do have (maishift's
 * `invalid_api_key` or `app_suspended`, answered with an HTTP status) is still reported.
 */
export class IntegrationNotConfigured extends Error {
  override readonly name = 'IntegrationNotConfigured'
}

/** The oRPC answer of a failed upstream import call; `data.reason` is what the web branches on. */
export const mapUpstreamImportError = (error: {
  readonly message: string
  readonly reason?: string
  readonly retryAfter?: number
  /** The upstream's HTTP status, when the upstream answered; absent when the server failed before calling it */
  readonly status?: number
}) => {
  const reason = error.reason ?? 'upstream_error'
  const data = {
    reason,
    ...(error.retryAfter !== undefined ? { retryAfter: error.retryAfter } : {}),
  }
  switch (reason) {
    case 'not_configured':
      return new ORPCError('SERVICE_UNAVAILABLE', {
        message: error.message,
        data,
        ...(error.status === undefined ? { cause: new IntegrationNotConfigured(error.message) } : {}),
      })
    case 'not_connected':
      return new ORPCError('PRECONDITION_FAILED', { message: error.message, data })
    case 'connection_expired':
      return new ORPCError('UNAUTHORIZED', { message: error.message, data })
    case 'not_public':
      return new ORPCError('FORBIDDEN', { message: error.message, data })
    case 'not_found':
      return new ORPCError('NOT_FOUND', { message: error.message, data })
    case 'invalid_handle':
      return new ORPCError('BAD_REQUEST', { message: error.message, data })
    case 'rate_limited':
      return new ORPCError('TOO_MANY_REQUESTS', { message: error.message, data })
    default:
      return new ORPCError('BAD_GATEWAY', { message: error.message, data })
  }
}
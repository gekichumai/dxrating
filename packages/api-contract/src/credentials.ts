import { defineMeta } from '@orpc/contract'

/** `sega`: a SEGA ID and password, so `id` and `sid` are credentials too. `secret`: any other credential. */
export type CredentialKind = 'sega' | 'secret'

/**
 * Marks a procedure whose request carries credentials its input fields do not name (a handler that uses stored
 * OAuth tokens), or SEGA credentials. The backend keeps the request data of every credential route out of logs and
 * telemetry; a procedure whose input has a credential field (`password`, `code`, `state`, `token`, ...) is one
 * without this mark.
 */
export const [credentials, getCredentials] = defineMeta('credentials', (incoming: CredentialKind) => incoming)
/**
 * URL paths whose `:param` segment is a secret. Better Auth's mailed password reset link is
 * `/api/auth/reset-password/<token>`, and opening it doesn't spend the token (only setting the password does), so a
 * logged path would let anyone who reads the logs reset the account. Every log and telemetry sink reads this list: the
 * backend's `scrubString` and request log (evlog) and the web's Sentry scrubber, so a route added here is filtered by
 * all of them at once. `src/test/credential-routes.test.ts` in apps/backend fails on a route whose path parameter is
 * named like a secret and is not listed here.
 */
export const SECRET_URL_PATHS = ['/api/auth/reset-password/:token'] as const

/**
 * Query parameters whose values are secrets: the LXNS OAuth callback's `code` and `state`, the web's password reset
 * landing (`/account/reset-password?token=`), tokens and passwords, and `ssid`, the session hand-off token of the intl
 * maimai NET login redirect. Read by the same sinks as {@link SECRET_URL_PATHS}.
 */
export const SECRET_QUERY_KEYS = [
  'code',
  'state',
  'code_verifier',
  'token',
  'password',
  'access_token',
  'refresh_token',
  'ssid',
] as const

/** The value a scrubber puts in place of a secret */
export const FILTERED = '[Filtered]'

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A secret path segment anywhere in a string (a URL, a path, a transaction name, a log line): group 1 is the fixed
 * segment before it (`/reset-password/`), which stays; the secret runs to the next `/`, `?`, `#`, quote, angle bracket
 * or whitespace. Global, so use it with `replace`.
 */
export const SECRET_PATH_SEGMENT_PATTERN = new RegExp(
  SECRET_URL_PATHS.map((template) => {
    const segments = template.split('/')
    const secret = segments.findIndex((segment) => segment.startsWith(':'))
    return `(/${escapeRegExp(segments[secret - 1] ?? '')}/)[^/?#\\s"'<>]+`
  }).join('|'),
  'g',
)

/** `text` with every secret path segment ({@link SECRET_URL_PATHS}) replaced by {@link FILTERED} */
export const scrubSecretPathSegments = (text: string) =>
  text.replace(SECRET_PATH_SEGMENT_PATTERN, (match, ...groups: unknown[]) => {
    const prefix = groups.find((group): group is string => typeof group === 'string')
    return prefix === undefined ? match : `${prefix}${FILTERED}`
  })

/** The paths of {@link SECRET_URL_PATHS} as request-log exclusion globs (`/api/auth/reset-password/*`) */
export const SECRET_URL_PATH_GLOBS = SECRET_URL_PATHS.map((template) => template.replace(/\/:.*$/, '/*'))

/** Personal Access Token (`dxr_pat_` + base64url secret) pattern for telemetry scrubbing */
export const PAT_TOKEN_PATTERN = /dxr_pat_[A-Za-z0-9_-]+/g

/**
 * Agent credential pattern (`dxr_pat_`, `dxr_oat_` OAuth access token, `dxr_ort_` OAuth refresh token,
 * `dxr_oc_` OAuth authorization code) for telemetry and log scrubbing.
 */
export const AGENT_TOKEN_PATTERN = /dxr_(?:pat|oat|ort|oc)_[A-Za-z0-9_-]+/g

/** `text` with every `dxr_pat_`, `dxr_oat_`, `dxr_ort_`, `dxr_oc_` agent credential replaced by {@link FILTERED} */
export const scrubAgentTokens = (text: string) =>
  text.includes('dxr_') ? text.replace(AGENT_TOKEN_PATTERN, FILTERED) : text

/** Backwards-compatible alias for {@link scrubAgentTokens} */
export const scrubPatTokens = scrubAgentTokens
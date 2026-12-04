import {
  EMAIL_VERIFICATION_NONCE_AUTH_PATH,
  EMAIL_VERIFICATION_VERIFY_AUTH_PATH,
  SET_PASSWORD_AUTH_PATH,
} from '@gekichumai/api-contract'

/**
 * What keeps a stranger from learning or changing anything about an account through one Better Auth endpoint:
 *
 * - `session`: it answers only a signed-in visitor, about their own account (401 without a session).
 * - `turnstile`: the captcha plugin checks Turnstile before the endpoint runs, so a bot can't use it to ask whether an
 *   address has an account or to act on one. auth.ts passes exactly these paths to `captcha()`.
 * - `turnstile-in-context`: the same check, run by our own code before it looks the address up, for a request whose
 *   token can't travel in the captcha plugin's header: passkey sign-up's challenge (passkey-sign-up.ts).
 * - `mailed-link-owner-session`: a mailed link, which works only for a visitor signed in to the account it was made
 *   for; holding the link alone changes nothing.
 * - `{ exempt }`: it takes no address or username (an OAuth or WebAuthn proof, a token, the caller's own cookie, or
 *   nothing), and the reason says why a stranger gains nothing from it.
 *
 * #679 answered passkey sign-up's "is this address taken?" before any bot check, and #685 let a mailed link verify an
 * account for whoever clicked it: both were new routes nobody decided a protection for.
 */
export type AuthEndpointPolicy =
  | 'session'
  | 'turnstile'
  | 'turnstile-in-context'
  | 'mailed-link-owner-session'
  | { readonly exempt: string }

/**
 * Every HTTP endpoint Better Auth serves with the plugins in auth.ts, by path. src/test/auth-endpoint-policy.test.ts
 * fails on an endpoint missing here and checks each entry's protection against the running server: add a new
 * endpoint (a plugin, an option that turns routes on, a `createAuthEndpoint`) here with the protection it needs.
 */
export const AUTH_ENDPOINT_POLICY = {
  // Sign-up and sign-in
  '/sign-up/email': 'turnstile',
  '/sign-in/email': 'turnstile',
  '/sign-in/social': { exempt: 'the OAuth provider proves who the visitor is (a redirect or its ID token)' },
  '/callback/:id': {
    exempt: "the OAuth provider's redirect, bound to the state cookie of the sign-in that started it",
  },
  '/one-tap/callback': { exempt: "Google's signed ID token proves who the visitor is" },
  '/expo-authorization-proxy': { exempt: "redirects to the provider's authorization page; it reads no account" },
  '/passkey/generate-register-options': 'turnstile-in-context',
  '/passkey/verify-registration': {
    exempt: 'finishes only a challenge /passkey/generate-register-options handed out after its checks',
  },
  '/passkey/generate-authenticate-options': { exempt: 'a challenge for any passkey; it names no account' },
  '/passkey/verify-authentication': { exempt: "the authenticator's signature proves who the visitor is" },
  // Mailed links
  '/request-password-reset': 'turnstile',
  '/reset-password/:token': { exempt: 'sends the holder of a mailed reset token on to the web page; changes nothing' },
  '/reset-password': { exempt: 'the mailed reset token proves control of the inbox (rate-limited in auth.ts)' },
  '/send-verification-email': 'session',
  '/verify-email': 'mailed-link-owner-session',
  '/delete-user/callback': 'mailed-link-owner-session',
  [EMAIL_VERIFICATION_NONCE_AUTH_PATH]: { exempt: 'a fresh signed nonce; it names no account' },
  [EMAIL_VERIFICATION_VERIFY_AUTH_PATH]: 'session',
  // The signed-in visitor's own account
  '/get-session': { exempt: "answers only about the caller's own cookie" },
  '/sign-out': { exempt: "ends only the caller's own session" },
  '/update-session': 'session',
  '/list-sessions': 'session',
  '/revoke-session': 'session',
  '/revoke-sessions': 'session',
  '/revoke-other-sessions': 'session',
  '/update-user': 'session',
  '/change-email': 'session',
  '/change-password': 'session',
  '/verify-password': 'session',
  [SET_PASSWORD_AUTH_PATH]: 'session',
  '/delete-user': 'session',
  '/link-social': 'session',
  '/unlink-account': 'session',
  '/list-accounts': 'session',
  '/account-info': 'session',
  '/refresh-token': 'session',
  '/get-access-token': 'session',
  '/passkey/list-user-passkeys': 'session',
  '/passkey/update-passkey': 'session',
  '/passkey/delete-passkey': 'session',
  // No account at all
  '/ok': { exempt: 'a health check' },
  '/error': { exempt: 'the error page Better Auth redirects to' },
  '/open-api/generate-schema': { exempt: 'the OpenAPI schema of these routes' },
  '/reference': { exempt: 'the OpenAPI reference page' },
} as const satisfies Record<`/${string}`, AuthEndpointPolicy>

export type AuthEndpointPath = keyof typeof AUTH_ENDPOINT_POLICY

const pathsWith = (policy: AuthEndpointPolicy) =>
  (Object.keys(AUTH_ENDPOINT_POLICY) as AuthEndpointPath[]).filter((path) => AUTH_ENDPOINT_POLICY[path] === policy)

/** The routes the captcha plugin checks Turnstile on (auth.ts), instead of Better Auth's default list */
export const TURNSTILE_PATHS = pathsWith('turnstile')
// The captcha plugin reads an empty list as Better Auth's default list, which this table would then no longer decide
if (TURNSTILE_PATHS.length === 0) throw new Error('AUTH_ENDPOINT_POLICY marks no route `turnstile`')
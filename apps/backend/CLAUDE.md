# Backend (`apps/backend`)

## Stack

- **Runtime**: Node.js
- **Application**: Effect 4 services, layers, typed failures, and scoped resources
- **HTTP adapter**: Hono
- **API Layer**: oRPC 2 with the official Effect handler integration
- **Database**: PostgreSQL via Drizzle Effect PostgreSQL and @effect/sql-pg
- **Auth**: Better Auth (email/password, OAuth, passkeys)
- **Validation**: Zod
- **Error Tracking**: Sentry
- **Build**: Effect diagnostics + TypeScript checking + esbuild production bundle
- **Dev**: `vpx --watch`
- **Test**: Vitest and @effect/vitest
- **Lint**: oxlint + official @effect/tsgo diagnostics (errors)

## Commands

```bash
pnpm dev          # Start dev server with hot reload
pnpm build        # Effect diagnostics, TypeScript, and production bundle
pnpm start        # Run production build
pnpm test         # Run tests (vitest)
pnpm lint         # oxlint and strict Effect diagnostics
pnpm lint:effect  # Effect correctness and idiom checks
pnpm db:up        # Start local PostgreSQL (Docker)
pnpm db:down      # Stop local PostgreSQL
```

The reusable `.github/workflows/dxdata-producer-contract.yml` workflow accepts
`consumer_ref` and `producer_ref`. It applies the producer's real migration
ledger, publishes its real-sized fixture through the staged promotion path,
and runs `pnpm --filter @gekichumai/backend test:producer-contract`. Producer CI
should call the workflow with its candidate commit as `producer_ref` so changes
on either side exercise the same contract. The private producer calls this
public workflow with its repository-scoped `GITHUB_TOKEN`; the workflow needs
no cross-repository credential in DXRating.

The producer publishes every hour, and each successful run moves `dxdata.catalog_publications.published_at` even when
nothing changed. `src/services/catalog-freshness.ts` checks that pointer hourly (started by `src/index.ts`) and sends a
`CatalogStaleError` to Sentry (one issue, fingerprint `catalog-stale`, tag `component:catalog-freshness`) at every
check while the `production-v1` publication is older than 26 hours. When it fires, look at the producer's Coolify
scheduled task "Hourly dxdata pipeline": Coolify disables a task after enough failed runs in a row, and its last
executions hold the error.

## API Routes

The oRPC contracts are in `packages/api-contract/src/` and `src/contract.ts`. They are served under `/api/v1` and
documented at `/docs` and `/spec.json`, which leaves out routes tagged `internal`. Direct Hono routes (health, the
dxdata catalog, Better Auth, NET record fetching, oneshot rendering, the streamed export and the NET import) are
registered in `src/app.ts`. `POST /api/auth/account/set-password` (`src/lib/set-password.ts`) lets an account without a password
(passkey or social sign-up) set its first one: it needs a fresh session (403 `SESSION_NOT_FRESH`) and answers 400
`PASSWORD_ALREADY_SET` once a password exists. `GET /api/auth/email-verification-protocol/nonce` and
`POST /api/auth/email-verification-protocol/verify` serve Chrome's Email Verification Protocol: a sign-up form's nonce,
and verifying a signed-in account's address with the browser's token (see "Email Verification Protocol" below).

`POST /api/v1/io/import/maimai-net` (the app's on-device NET import) also reads each new play's playlog detail page
when the body has `playlogDetails: { after? }` (gekichumai/meta#90): plays after `after`, at most 50, one page at a
time inside a 40 s budget, stopping at the first page that fails or times out, and after 3 pages in a row it cannot
read (one unreadable page only leaves its play without a table). A play without notes (a KALEIDXSCOPE stage: the table
is there, every row blank) reads as `no-notes`: no table, and it never counts toward that stop
(`src/services/functions/fetch-net-records/playlog-details.ts`, parser `src/lib/functions/parsePlaylogDetail.ts`).
Each such record gets an optional `playlogDetail` (judgement table, FAST/LATE, MAX COMBO, MAX SYNC); nothing is stored.
Without the field the route behaves as before. Every NET page parser is registered in `src/lib/functions/net-pages.ts`
with the real pages it must read (`src/lib/functions/__fixtures__/pages/`, gekichumai/dxrating-ios#245: the table's
header row is five image cells, the rows are labelled by images, FAST and LATE are images followed by numbers); each
page's header comment names the open-source project it comes from and what was changed. Recorded error pages stay
directly in `src/lib/functions/__fixtures__/`. Each import adds a breadcrumb and the `net_fetch.playlog_details` /
`net_fetch.playlog_detail_pages` metrics (pages attached, unreadable, no notes, not attached; why the fetching
stopped). A rise in `unreadable` means the parser no longer reads NET's page.

Every maimai NET import route (this one, the SSE and JSON functions under `/functions/fetch-net-records/`, and the
cloud save job) runs `runNetImport` (`src/services/functions/fetch-net-records/run.ts`): it logs in, reads the pages and
the player profile, records the telemetry and words maimai NET's failures (`answer.ts`), and the routes only render
what it returns (#706 and #709 were one route doing what the others did not). Lint stops the NET client, profile and
telemetry pieces from being imported anywhere else; `src/test/net-import-entry-points.test.ts` checks every route.
The failures are typed (#706, gekichumai/dxrating-ios#242, declared with `.errors` on the contract): maintenance is 503
`data.code: NET_MAINTENANCE` (with `retryAfter`, `retryAfterSeconds` and `Retry-After` inside the server's daily
window: Japan 4:00–7:00 JST, International 1:00–2:00 JST and until 4:00 on Wednesdays (`NET_WEEKLY_OVERRUN`), one table for the backend and the web, `NET_DAILY_MAINTENANCE`
in `@gekichumai/maimai-domain`; inside it, a request maimai NET did not answer at all is that maintenance too,
`maintenanceOfUnreachable`, and `GET /io/import/maimai-net/status` reports the region as `maintenance` whatever its
probe of the SEGA ID gateway saw), a refused login 400 `INVALID_CREDENTIALS` (or `LOGIN_RESTRICTED` when the international SEGA ID login says the ID is "subject to login restrictions"), no usable Aime 422 `AIME_CARD_UNAVAILABLE`,
anything else from maimai NET 502 (`TOKEN_ERROR`, `UNKNOWN_ERROR` with `netErrorCode`, `INTERNAL_ERROR`,
`NET_UNREACHABLE`). `message` is a fixed sentence in the
request's Accept-Language (`detectRequestLocale`), because iOS 0.4.0 and 0.5.0 show it as it is; it never holds
upstream text. Other failures stay a plain 500. The JSON function answers the same status and body fields, the SSE
function the same `code` and sentence in its `error` event (`NET_UNREACHABLE` as `UNKNOWN_ERROR`, the code the web
knows), and a cloud save job the job code of the same row.

## Environment Variables

`src/config.ts` is the only loader, and it never writes to `process.env`. Precedence, lowest first: `.env`,
`.env.local`, the process environment, the `VAULT_SECRET_PATH` file. A variable set on the command line beats
`.env.local` under any `NODE_ENV`. Read a setting in the schema from `config`, and any other variable (`ASSETS_*`,
`MCP_*`, `SENTRY_*`, build metadata) from `currentEnvironment()`, which applies the same precedence; a variable that
lives only in a file is not in `process.env`, and oxlint `dxrating/settings-from-config` rejects `process.env` in
`src/` outside `config.ts` and tests.

Required:

- `DATABASE_URL` — PostgreSQL connection string
- `BETTER_AUTH_SECRET` — Auth secret key

Optional:

- `PORT` (default: 3000)
- `NODE_ENV` (default: development)
- `BETTER_AUTH_URL` (default: http://localhost:3000)
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — Google OAuth
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` — GitHub OAuth
- `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY_B64`, `APPLE_APP_BUNDLE_IDENTIFIER` — Sign in with Apple; the backend derives short-lived client-secret JWTs from the base64-encoded `.p8` key
- `SENTRY_DSN`, `SENTRY_RELEASE` — Sentry config. Only the deployed service reports as `production`: `NODE_ENV=production` and `BETTER_AUTH_URL` at `https://miruku.dxrating.net` (`DEPLOYED_ORIGIN` and `sentrySetupOf` in `src/lib/functions/sentry.ts`, gekichumai/meta#148). The production image run anywhere else (a workstation, a staging host) sends nothing, or reports as `local` under the release `dxrating-backend@local` when `SENTRY_DSN` is set
- `ASSETS_LOCAL_CACHE_DIR` — Local disk cache directory for oneshot renderer assets
- `ASSETS_REMOTE_URL` — Remote asset server URL (default: `https://shama.dxrating.net`)
- `VAULT_SECRET_PATH` — Optional secrets file; the one file that beats the process environment
- `MCP_ANALYTICS_SECRET` — HMAC secret of the daily-rotating MCP analytics distinct_id (random per process if unset)
- `MCP_POSTHOG_KEY`, `MCP_POSTHOG_HOST`, `MCP_ANALYTICS_SAMPLE_RATE`, `MCP_ANALYTICS_DAILY_CAP` — MCP PostHog events (see `src/services/mcp/analytics.ts`)
- `CLOUD_SAVE_MODE` — `off` (default) | `allowlist` | `optin` | `on`; see "Feature flags" below
- `CLOUD_SAVE_ALLOWLIST_EMAILS` — Comma-separated emails that get cloud save while the mode is not `off` (verified emails only, `user.email_verified`: an OAuth provider's word, the browser's proof at sign-up (Email Verification Protocol), or a mailed link once mail is on; an email/password or passkey account with neither needs `flag:set`). See "Email verification" below
- `SERVER_IMPORTS` — `off` (default) | `on`; server-side imports into cloud saves
- `RESEND_API_KEY` — Resend API key for account email (verification links, password reset). Unset turns mail off: nothing is sent, `/send-verification-email` and `/request-password-reset` answer `VERIFICATION_EMAIL_NOT_ENABLED` / `RESET_PASSWORD_DISABLED`, and a warning is logged at startup. The web offers "Forgot password?" and the verification resend only when its build has `VITE_AUTH_MAIL_ENABLED=true` (the `AUTH_MAIL_ENABLED` repository variable, `apps/web/src/setup/auth-mail.ts`): set it when you set this key. See "Account email" below
- `EMAIL_FROM` — Sender of account email (default `DXRating <no-reply@dxrating.net>`); its domain must be verified at Resend
- `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_CACHE_PURGE_TOKEN` — purge the edge's public Cache-Tags at startup and invalidate `dxdata` on each new publication (see `src/services/edge-cache.ts`). The token needs only Zone → Cache Purge → Purge on dxrating.net
- `WALLET_PASS_CERTIFICATE_B64`, `WALLET_PASS_PRIVATE_KEY_B64` — base64 of two PEM files: the Pass Type ID certificate and its RSA private key without a passphrase. They belong in the `VAULT_SECRET_PATH` file. Either one unset turns the Wallet player card off. See "Wallet player card" below

## Feature flags (cloud save, gekichumai/meta#17)

`src/services/feature-flags.ts` (`FeatureFlags`) answers `isEnabled(flag, userId)`
and caches each user's state in memory for 60 seconds. Precedence for
`cloud_save`:

1. `CLOUD_SAVE_MODE=off` is the kill switch and overrides everything.
2. A `feature_flag_overrides` row decides for its user (`enabled=false` turns one user off).
3. A verified email (`user.email_verified`, however it was verified) in `CLOUD_SAVE_ALLOWLIST_EMAILS` turns it on.
4. Otherwise `on` enables everyone; `allowlist` and `optin` enable nobody.

`server_imports` additionally needs `SERVER_IMPORTS=on` and cloud save; an
`enabled=false` row turns one user off. It defaults to `off` so that enabling
cloud save never also starts server-side writes into saves.

Routes behind a flag use `requireSession` then `requireFeature(flag)` from
`src/orpc-middleware.ts`; a disabled feature answers 404 NOT_FOUND. Their
contracts live in `packages/api-contract/src/private/`, are tagged
`['internal', 'cloud-save']` and never join `publicContractRoutes`.

Grant or revoke a flag for one user (upserts an `admin` override; running
servers see it within 60 seconds):

```bash
pnpm --filter @gekichumai/backend flag:set cloud_save owner@example.com on
node dist/flag-set.js cloud_save owner@example.com off   # in the production image
```

It prints whether the address is verified and, when it is, how and since when
(`email verified by oauth at 2026-01-14T15:01:21Z`; `by email_link` for a
mailed link, `by email_verification_protocol` for Chrome's proof at sign-up). `NOT verified` means nobody has proved the address belongs to the
account holder: check it is the right person before granting, or have them use
"Resend verification email" on their account page, after which the allowlist
matches them without `flag:set`. `verified by unknown` is an address verified
before the method was recorded (see below).

### Cloud save services (`src/services/cloud-save/`)

- Every write locks the save row `FOR UPDATE` (`lockSave`, waits bounded by `lock_timeout` 5 s -> `CloudSaveBusy`,
  429) and goes through `RecordWriter` (`records.ts`): each
  bumped row takes the next revision (`save.revision + k`), statements hold at most 1000 rows, and events are written
  for effective changes only (plus the domain's `superseded` event for a superseded manual edit). Ownership is always `user_id`-scoped; another user's save is a plain 404.
- `merge.ts` applies `@gekichumai/maimai-domain` `decideImportMerge` (shared by server and client jobs, PR 6);
  `mutations.ts` applies `decideManualMutation` with the `score_mutations` idempotency ledger; `replace.ts` is the
  explicit whole-document replace; `changes.ts` is the cursor pull; `export.ts` the streamed export.
- `cleanup.ts` runs daily under the request runner (`index.ts`, only while `CLOUD_SAVE_MODE` is not `off`):
  tombstones > 90 days (moving `tombstone_horizon`), events beyond 20 per record, ledger rows > 30 days, saves
  soft-deleted > 30 days, snapshots beyond 100 per save. A transaction-scoped advisory lock keeps it to one
  instance at a time.
- Limits (`src/services/rate-limit.ts`, in memory per instance): `rateLimit` oRPC middleware answers 429 with
  `Retry-After`; `writeConcurrency` lets a user run at most 2 write requests at a time (429 beyond), so waiting
  writers cannot take the whole 5-connection pool; bodies are capped at 1 MB (2 MB for `replace` /
  `client-imports`: a replace carries a whole save, up to 10000 records); snapshot `detail` is at most 16 deep and
  32 KB of JSON.
- Server imports (`server-imports.ts`, `upstream-imports.ts`, `net-import-route.ts`, design §7): the server fetches
  maimai NET (JP/intl), LXNS (stored OAuth token) or the public Diving-Fish B50 and writes `verified` records itself;
  the client never relays them. All or nothing: any failed fetch (after the #368 page retry) fails the job and writes
  nothing. Records resolve through the published catalog (`import-catalog.ts`); unknown charts count as
  `skippedUnknownSheet`. NET: 6/h and 30/day per user, 30/h per address, one per user and four in total at a time.
  Jobs running for 15 minutes are failed as `abandoned` at startup, by the daily cleanup, and when they block a new
  job. `client-imports.ts`: 5000 records per chunk, each chunk its own transaction, resumable by idempotency key.
- Impossible scores (meta#82, `validation.ts`): every import path rejects a record that breaks a hard rule of
  `@gekichumai/maimai-domain`'s `validateScore` and lists it with its rules in the job's `rejections` (kept in the
  `counts` column, at most 100, with `rejectionsTotal` counting them all); it is never clamped. Server imports check in the shared normalizers; client uploads
  (`client-imports`, `replace`) are checked again here against the import catalog. Online, a bad record is rejected
  alone; account taint is for offline analysis only. The DX rules R3/R4/R7 run only for providers whose charts have
  dxdata's note counts (`DXDATA_NOTE_COUNT_PROVIDERS`: maimai NET, AquaDX, MuNET, Aqua SQLite). CN providers (LXNS,
  Diving-Fish) and uploaded records of unknown origin (no claim on a `legacy-local` or `dxrating-json` upload) skip
  them.
- Account binding (§10): every write (saves, mutations, replace, client and server imports, the NET import, the beta
  opt-in) must name its account in `X-DXRating-Expected-User` (`CLOUD_SAVE_EXPECTED_USER_HEADER`), or it is answered
  400; a session that is another account is answered 409 `{ reason: 'ACCOUNT_MISMATCH' }` before anything is written.
  Reads check the header when sent (older iOS builds and cached web bundles read without it). `sessions.revoke` may
  skip it too. `requireExpectedUser` in `src/orpc-middleware.ts` runs after the feature guard, so a disabled feature
  stays a 404; the opt-in checks it after the opt-in phase. `src/test/private-route-binding.test.ts` sends a mismatched
  header to every private route. The web's only private client is `privateApiClientFor(userId)`, which sends it on
  every request.
- Credential hygiene (`src/lib/credential-hygiene.ts`, §7.2): SEGA IDs and passwords are never stored or logged. The
  credential routes (`CREDENTIAL_ROUTES`: every contract procedure that takes a credential field or is marked
  `credentials(...)`, plus the direct routes listed there) get a scrubbing evlog logger; Sentry never attaches their
  bodies and scrubs every event, breadcrumb and log (keys and the values of running NET requests); PostHog events are
  scrubbed the same way.
  `src/test/credential-hygiene.test.ts` drives failing imports through every NET route and greps every channel.
- `changes`: `since=0` is a full pull; its later pages pass `mode=full` (never reset by the tombstone horizon); the
  last page's `nextSince` is the save's revision.

### Backup gate and rollback

The cloud save migrations (`*_feature_flags`, `*_cloud_save`) only add tables
and indexes, and each folder carries a hand-written `down.sql` that the
Drizzle migrator never reads. CI runs up -> every `down.sql` newest first ->
up (`pnpm test:migration-roundtrip`).

- Before the first production deploy that contains them: confirm the Coolify
  Postgres backup schedule exists and that a restore from it has been tested,
  then take a manual `pg_dump` right before deploying.
- Rollback: set `CLOUD_SAVE_MODE=off`, roll back the image and keep the
  tables. Old images run unchanged on the new schema.
- Run a `down.sql` only after `pg_dump -t 'score_*' -t feature_flag_overrides`
  has produced a verified backup; run them newest first. Each one also removes
  its migration ledger row so a later deploy applies the migration again.

## Email verification (gekichumai/meta#80)

`user.email_verified` (Better Auth's boolean) is what everything checks. Next
to it, `user.email_verified_at` (timestamptz) and
`user.email_verification_method` record when and how the current address was
first verified; both are null while it is unverified, and a CHECK keeps them
set together. Methods (`EMAIL_VERIFICATION_METHODS` in `src/db/auth-schema.ts`):

- `oauth` — Google, GitHub or Apple said the address is verified, at sign-up or
  on a later sign-in to a linked account
- `email_link` — a mailed verification link or code
- `email_verification_protocol` — the browser proved control of the address
  (Chrome's Email Verification Protocol)
- `admin` — an operator marked it verified
- `unknown` — verified before the columns existed with no OAuth account linked
  (Supabase-era confirmations, or OAuth sign-ups that unlinked their provider),
  or written by a Better Auth route that names no method

`src/lib/email-verification-record.ts` keeps them in step through Better
Auth's `databaseHooks.user` (exposed as `user.additionalFields` with
`input: false`, so clients can't set them): a verified new user is recorded
on creation; writing `emailVerified: false` clears both columns; writing
`email` (a new address) clears them too, or records it at once when the same
write keeps `emailVerified: true` (Better Auth's change-email confirmation);
and any other write of `emailVerified: true` is recorded right after it by
`recordEmailVerification`, which only fills an empty record on a row that is
still verified, so the first verification is kept and a later unverify is not
undone. Code that proves an address itself calls
`markEmailVerified(database, userId, provenEmail, method)`: it verifies only
when the user's current address is the proven one, and returns `verified`,
`already_verified` or `email_mismatch` (treat the last as not verified). The
`*_backfill_email_verified_at` migration gave already-verified users their
`created_at` and `oauth` (an OAuth account is linked) or `unknown`.

### Account email

`src/services/mailer.ts` (`Mailer`) sends mail through Resend's HTTP API with
the shared `HttpClient` (10 s timeout; a failure is logged and reported to
Sentry with its kind and Resend's error name, never the address or the link).
Its transport is `resend` with `RESEND_API_KEY`, and `disabled` without it.
Tests swap `MailerLive` for an in-memory outbox with `vi.mock`
(`src/test/memory-mailer.ts`). `deliver` sends in the background, so a request never waits
on Resend nor shows by its timing that a message went out.

`src/lib/auth-mail.ts` connects it to Better Auth, only while the mailer is
enabled (otherwise Better Auth behaves as before mail existed):

- Verification: a link (24 hours) is mailed after email sign-up and passkey
  sign-up, from a `hooks.after` on those routes rather than Better Auth's
  `sendOnSignUp`. It reads the account after the whole request ran and mails
  only an address that is still unverified, so a sign-up that proved its
  address another way (the Email Verification Protocol) gets no mail. A
  signed-in, unverified account asks for another with `/send-verification-email`,
  which refuses a request without a session (`requireSessionToSendVerification`).
  `/verify-email` sets `email_verified`; the `update.after` hook above records
  `email_link` (an older link used later changes nothing). A link works only in
  a browser signed in to the account it was made for (`hooks.before`,
  `requireSessionForEmailLink`); otherwise it redirects with
  `?error=SESSION_REQUIRED` and stays usable. It never signs anyone in. Anyone
  can sign up with an address they don't own, so a click from the inbox alone
  must not make that account look like the inbox owner's (cloud save trusts
  verified addresses, and Better Auth then links the address's OAuth sign-ins
  to it).
- Password reset: `/request-password-reset` mails a link (1 hour) and
  `/reset-password` sets the password, signing every session out
  (`revokeSessionsOnPasswordReset`). A passkey or social account without a
  password gets its first one this way. haveIBeenPwned checks the new password.
  On an account whose address was unverified, the reset hands the account to
  the inbox holder (`onPasswordReset`, `claimUnverifiedAccount`): its passkeys
  and social sign-ins are removed, and the address counts as verified by
  `email_link`. A verified account keeps everything.
- Every mailed link goes through Better Auth's endpoint, which checks the token
  and redirects to the web's `/account/verify-email` (`?error=` on failure) or
  `/account/reset-password?token=` in the visitor's language
  (`detectAuthLocale`, with the URL prefix). Any `callbackURL`/`redirectTo` a
  client sends is replaced. `FRONTEND_URL`'s origin is a trusted origin for this.
  A reset token works until it is used, so it never reaches telemetry: its
  path and query key are in `SECRET_URL_PATHS` and `SECRET_QUERY_KEYS`
  (`packages/api-contract/src/credentials.ts`), which the backend scrubber,
  the request log and the web's Sentry scrubber all read.
- Templates (`src/lib/auth-mail-templates.ts`): plain text and simple HTML in
  every supported language, no remote images.
- Limits: Better Auth's defaults hold `/send-verification-email` and
  `/request-password-reset` to 3 a minute per IP in production; `/reset-password`
  and `/verify-email` get 10 a minute; and one address gets at most 3 messages
  of a kind in 15 minutes (in memory, per instance).

### Email Verification Protocol

Chrome's Email Verification Protocol (EVP) lets a sign-up prove the address
without mail: the visitor's mail provider (the issuer; Gmail today) signs a
token for the address, and Chrome binds it to our origin and the form's nonce.
`src/lib/email-verification-protocol/` follows the WICG report of 26 June 2026
and draft-hardt-email-verification-02 (the header of `verifier.ts` lists
where it follows what Gmail ships instead: `EdDSA`, JWKS keys without `kid`).

- `nonce.ts`: `GET /email-verification-protocol/nonce` answers a signed,
  30-minute nonce (HMAC of `BETTER_AUTH_SECRET`), with no database write. A
  nonce is used up (a `verification` row keyed by its hash, whose primary key
  makes a second use fail) only once a token with it holds.
- `verifier.ts` (`EmailVerificationProtocol` service in
  `src/services/email-verification-protocol.ts`): splits `<EVT>~<KB-JWT>`; checks
  the address (case aside), `email_verified`, the KB-JWT's `aud` (the request's
  `Origin`, which must be one of `emailVerificationAudiences` in `auth.ts`),
  `nonce`, `sd_hash`, both `iat`s (30 minutes, 60 s skew) and any `exp`, and the
  KB-JWT signature against `cnf.jwk`; then looks up DNS TXT
  `_email-verification.<domain>` (exactly one `iss=<host>`), requires the EVT's
  `iss` to be `https://<host>`, fetches `<iss>/.well-known/email-verification`
  (its `issuer` must match) and its `jwks_uri`, and verifies the EVT. Fetches
  are HTTPS on the default port to public addresses only, never redirected, 5 s
  and 64 KB at most; metadata and keys are cached 10 minutes (an unknown `kid`
  refetches them, at most once a minute). It fails only with a typed
  `EvpRejected` reason, logged without the token or the address.
- The checks before the network only turn away replayed, stale, misdirected
  and broken tokens. They don't stop a forgery: `cnf.jwk` comes from the
  unverified EVT, so anyone can mint a token that passes them, naming a domain
  and issuer host of their own, and make us look those up. What bounds that:
  the rate limits; DNS through c-ares (`dns.promises.Resolver`, 1.5 s × 2
  tries, cancelled on abort), never `dns.lookup`, whose getaddrinfo would hold
  the libuv threads bcrypt needs; the fetch connecting only to the addresses
  that were checked (an undici `Agent` with a pinned `lookup`, so no DNS
  rebinding); and a failed TXT lookup or issuer load not being retried for that
  domain or issuer for a minute (`FAILED_LOOKUP_TTL_MS`, in memory).
- `plugin.ts`: after a successful `/sign-up/email` whose body carries
  `emailVerificationToken` and `emailVerificationNonce`, a token that holds
  marks the address verified by `email_verification_protocol`
  (`markEmailVerified`). The plugin comes before auth-mail's in `auth.ts`, so the
  verification mail then isn't sent. Anything else, a missing, bad or
  unverifiable token included, leaves the sign-up as it was: unverified, and
  mailed a link. The passkey client fixes its own request body, so a passkey
  sign-up sends its token afterwards to `POST /email-verification-protocol/verify`
  (signed in; answers `{ verified }`); its mail has gone out by then and the link
  just finds the address verified.
- Cloud save's allowlist trusts an address verified this way like any other.
- Tests verify against a fixture issuer (`src/test/evp-fixture-issuer.ts`, keys
  made with jose, DNS and HTTPS in memory), swapped in with `vi.mock` like the
  mailer; the live service always uses real DNS and HTTPS.
- The web side (the hidden `autocomplete="email-verification-token"` field and
  its nonce in `LoginForm`, and the origin trial token) is described in
  `apps/web/src/components/auth/LoginForm.tsx` and
  `apps/web/src/setup/origin-trials.ts`. The trial runs through Chrome 160 and
  its token must be renewed; the protocol may still change incompatibly.

## NET player profile and asset vocabulary (gekichumai/meta#88)

Every NET import (`runNetImport`) also answers an optional
`playerProfile` (name, title and its rarity, `iconUrl`, `nameplateUrl`) for JP and intl. It is read after the records
from the home page (`fetchPlayerProfileEffect` in `src/lib/functions/client.ts`, parsers in
`src/lib/functions/parsePlayerProfile.ts`); a JP login already ends on the home page, so JP reuses it. It is bounded
and best effort (`src/services/net-assets/player-profile.ts`: 5 s for the page, then 5 s for the pictures, so a slow
match drops only the pictures): a failure leaves fields out and never fails the import. The nameplate collection page
is not read: no real one is recorded, so it has no parser and `nameplateUrl` is never sent today.

- maimai NET serves icons and nameplates under hashed file names (`/maimai-mobile/img/Icon/<name>.png`). Those names
  are the only key: `net_asset_vocabulary` gives each one our own id (`dpa_…`) and the object it shows in the
  `dxrating-assets` bucket (`cdn_path`, NULL until known). Answers carry only the CDN URL
  (`https://shama.dxrating.net/<cdn_path>`), never the NET name.
- An import records each name it sees and, the first time, matches the NET image with
  `src/services/net-assets/asset-index.data.ts`: coarse fingerprints of the hosted icons and nameplates, then a
  full-size comparison with each shortlisted asset read from the CDN (`src/services/net-assets/match.ts`, 3.5 s per
  read: shama.dxrating.net is not cached at the edge). A match that finished and found nothing (no close asset, or
  none the same picture) is tried again after 6 hours; one that could not finish (the NET image or a shortlisted
  asset could not be read or timed out) after 2 minutes; one the import gave up on (its 5 s ran out) at once. Such a row points at the hosted game asset (the game-numbered `ui_icon_<NNNNNN>.png` object)
  until the operator promotes it. Regenerate the index from a local game export with
  `pnpm net-assets:index --export <dir> --source "SDEZ x.yy.zz"` after uploading a new export.
- The backend holds no bucket credentials. An operator resolves the rest locally with rclone:
  `DATABASE_URL=… pnpm net-assets:backfill [--dry-run] [--no-upload] [--export <dir>]`
  (`scripts/net-assets/backfill.ts`). It prints the host and database it reads first. It matches each unresolved name again and publishes the matched asset (else the
  NET image) as `assetbundle/net-<kind>/<id>.png`, then promotes rows an import resolved to a game asset the same way,
  so answered URLs end up under our own id with no game number. Uploads use `rclone copyto --ignore-existing` to
  `<remote>:dxrating-assets` only, and a row moves only once the CDN serves the same bytes. `--no-upload` writes
  nothing to the bucket.
- The shipped index covers the export it was built from (`source` in `asset-index.data.ts`, `SDEZ 1.70.00` today).
  An icon or nameplate added to the game after it has no close asset, so imports cannot resolve it and answer no
  `iconUrl` until the operator runs the backfill, which publishes the NET image itself under our id when nothing
  matches. When to run it: Sentry shows `net_profile.asset` counts with `outcome` `no-candidate` or `no-match`, and
  the warning log "maimai NET picture not in the asset index: run net-assets:backfill" (with `kind` and the index's
  export). The rows waiting are `SELECT kind, seen_count, last_seen_at, match_attempted_at FROM net_asset_vocabulary
  WHERE cdn_path IS NULL ORDER BY seen_count DESC`. Then, from a machine with rclone set up for the bucket:
  `DATABASE_URL=… pnpm --filter @gekichumai/backend net-assets:backfill --dry-run` (prints what it would match and
  publish), the same without `--dry-run`, and, after a newer game export is uploaded, `pnpm net-assets:index` and a
  deploy so imports match those pictures themselves.
- Observability (gekichumai/dxrating-ios#245): every import adds a breadcrumb and counts `net_profile.page` (`read`,
  `empty`, `timeout`, `error`) and, per picture the page showed, `net_profile.asset` with `kind` and `outcome`
  (`cached`, `matched`, `no-candidate`, `no-match`, `claimed-elsewhere`, `timeout`, `error`;
  `src/services/functions/fetch-net-records/telemetry.ts`). A database error while resolving is reported to Sentry at
  warning level and the import goes on. None of it carries a name, a title or a NET file name.
- The server-side NET import job (`POST /api/v1/saves/{id}/imports/maimai-net`, `fetchNetImport` in
  `src/services/cloud-save/upstream-imports.ts`) answers it as `playerProfile` in its SSE `done` event
  (`NetImportDoneEventSchema`), the SSE function in its `data` event. It is not
  stored: a replayed idempotency key and `GET /imports/{id}` answer the job without it, and it is not part of the
  payload hash.

## Wallet player card (gekichumai/meta#134)

The iOS app's Apple Wallet pass, an unofficial, dated summary: player name, Rating on its colour band, dan and class. The
QR code is a plain dxrating.net link, because it can be read from any photo of the card. A friend code goes on the back,
and only if the player asked for it.
The design and its decisions are in the iOS repository:
https://github.com/gekichumai/dxrating-ios/blob/main/docs/wallet-pass.md. Both routes are private
(`packages/api-contract/src/private/wallet.ts`), need no session and keep nothing:

- `GET /api/v1/wallet/player-card` answers `{ available }`. The app shows the feature only when it is true.
- `POST /api/v1/wallet/player-card` builds and signs the pass from its body and answers it as base64. A client address
  may sign 30 an hour and 200 a day (`walletCardRateLimit`). The body holds a player name and a friend code, so the
  route is marked `credentials('secret')`, which keeps it out of logs and Sentry.

`src/services/wallet/`: `certificate.ts` reads the certificate (the pass type and team identifiers come from it),
`signature.ts` and `archive.ts` make the `.pkpass`, `player-card.ts` lays out `pass.json`, `artwork.ts` draws the
images, `strings.ts` holds the words in every language. Tests sign with a throwaway chain made by the `openssl` command
(`src/test/wallet-certificates.ts`), never with an Apple certificate.

- The certificate is the switch. While it is missing, unreadable, expired, not for passes or without its private key,
  the card is unavailable; every case but a missing one is reported to Sentry once per process (`component:wallet`). The
  503 that a request for a card gets then is not reported.
- A pass certificate lasts about a year. From 30 days before its end, Sentry gets "Renew the pass certificate". Renew
  it for the same Pass Type ID, replace both variables and restart the backend. Cards already in Wallet stay.
- Apple's G4 intermediate is built in. If Apple issues the certificate from another one, append that intermediate's PEM
  to the certificate file before encoding it.

## App update policy (gekichumai/dxrating-ios#244)

`GET /api/v1/app-update/{platform}` (`ios` today) tells DXRating's own apps about updates: `latestVersion` (an older
app may offer the update with a gentle banner), `minimumVersion` (an older app must update before it can be used),
the `storeUrl`, and for the latest version a one-line `summary` and a detailed `changelogMarkdown`, each a map by
language tag with the shared `locales` table (the viewer's tag, its fallbacks, then `en`), as announcements do. The
app compares its own version, so the answer is the same for every caller: it is in the `publicList` CORS group and
cached at the edge for a minute under the Cache-Tag `app-update`. Contract: `packages/api-contract/src/app-update.ts`;
read: `src/services/app-update.ts`; table: `app_update_policies` (one row per platform).

- No row: nothing announced, nothing forced. That is the production default; leave it until a release needs it.
- Every read checks the row again (versions are `major.minor.patch`, a minimum needs a latest and is never above it,
  the store URL is https, text is text). A row that breaks a rule is served as the safe default and reported to
  Sentry, never as a 500 or a forced update.
- A forced update locks every older app out until it is updated, and App Review expects apps to keep working: use it
  only for an emergency (a crash in a core flow, an urgent content fix), and switch it off as soon as the fix is out.
  The app also ignores it unless a newer version is announced, and forgets a forced answer after an hour.
- Only the operator CLI (`src/app-update-set.ts`, logic in `src/lib/app-update-cli.ts`) writes the table. It
  validates the whole policy, prints what apps will read, then purges the edge copy (with `CLOUDFLARE_ZONE_ID` and
  `CLOUDFLARE_CACHE_PURGE_TOKEN`; without them the edge refreshes within a few minutes). `--dry-run` writes nothing;
  `--by <name>` records who ran it.

Runbook. In production, open a terminal in the backend container (Coolify) and run `node dist/app-update-set.js`;
locally, `pnpm --filter @gekichumai/backend app-update`. Announce a version only once it is live in the App Store.

```bash
# 1. Announce an optional update (the app shows a gentle banner, at most once per version)
node dist/app-update-set.js ios announce 0.6.0 --summary "en=Faster imports" --summary "ja=インポートが速くなりました"

# 2. Force an update below version X (emergency only)
node dist/app-update-set.js ios announce 0.6.1 --force-below 0.6.1   # X is not announced yet: announce and force
node dist/app-update-set.js ios force 0.6.1                         # X is already announced

# 3. Switch it off
node dist/app-update-set.js ios unforce   # stop forcing, keep the optional update
node dist/app-update-set.js ios off       # nothing announced, nothing forced

# Check what apps read
node dist/app-update-set.js ios show
curl -s https://miruku.dxrating.net/api/v1/app-update/ios
```

Forcing stays on until `unforce` or `off`: a later `announce` keeps the stored minimum (after `force 0.6.1`, a routine
`announce 0.7.0` still forces every app below 0.6.1). Every write that leaves a minimum in place prints `STILL FORCING`
(or `FORCED UPDATE` when it sets a new one); run `unforce` once the fixed version has been out for a while.

The iOS app checks at launch and when it returns to the foreground, at most every 3 hours after a successful check
(a failed one is retried after 5 minutes); while it shows the forced screen it checks on every return. So a change reaches each app at its next launch, or its next return after that
interval, and switching forcing off frees a forced app the next time it is opened.

## Deployment

Deployed on Coolify with Docker Compose (`docker-compose.prod.yml`):

- Multi-stage Dockerfile (builder → runner)
- Traefik reverse proxy via external `coolify` network
- PostgreSQL with a persistent volume

### Coolify Integration

When working on Coolify deployment or integration, use context7 to query the Coolify documentation:

- **Library ID**: `coollabsio/coolify-docs`
- Coolify deploys via Docker Compose with Traefik labels for routing
- Webhook-based deployments triggered via `GET` to webhook URL with `Authorization: Bearer <token>`

## Conventions

- Auth context passed through oRPC handler context (`context.user`)
- Better Auth error responses are translated on the way out (`src/lib/auth-error-localization.ts`, called from `Authentication.handle`, with messages in `src/lib/auth-error-translations.ts` for every supported language but English), not by the `@better-auth/i18n` plugin, whose after-hook misses before-hook, captcha and rate-limit errors. The language is the one `src/lib/auth-locale.ts` detects: Accept-Language, which the web's auth client sets to the page's URL language, then the `dxrating.locale` cookie. Don't add a custom request header for this: the web and the backend deploy separately, and a header the live backend's CORS doesn't allow fails every auth request
- Authorization proofs (gdp-ts): functions that read or change one user's private data demand a proof about their exact arguments. See `src/proofs/README.md`.
- Database schema changes go through Drizzle migrations (`drizzle-kit`)
- ES modules with extensionless relative TypeScript imports. TypeScript uses `bundler` module resolution; esbuild resolves local modules into the production bundle. Keep extensions on actual output and asset paths.


## Effect conventions

Application operations return `Effect<A, E, R>` and compose with `Effect.gen`,
`Effect.fn`, and the standard combinators. Keep shared API contracts in Zod so
Hono/oRPC clients retain the existing wire format. Pure parsing, calculations,
and JSX construction stay ordinary pure functions.

Use `Context.Service` services and compose their live `Layer`s in `runtime.ts`.
Provide test services at the test entry point. Model recoverable failures with
specific tagged errors; retain the foreign failure in `cause`. Adapt individual
foreign operations with `Effect.tryPromise` or `Effect.try`, without generic
Promise wrappers, `unknown` error channels, or converting defects into expected
failures. Use `Effect.acquireRelease` and scopes for resource ownership: a row
that a request takes and must give back (a running import job, a match claim) is
released by the finalizer of its acquire, and `src/test/interrupt-each-step.ts`
interrupts its user after each database step to prove it.

Use the official oRPC `handlerGen` integration with the application service
context. Its `effect/wrap` hook registers framework-owned fibers with the
application request supervisor. Hono adapters use `runApp`; Better Auth and
renderer callbacks use native `Effect.runPromise`. Effect 4 preserves original
error identity at that boundary, so no `Either` wrapper or custom cause
unwrapping is needed.

Shutdown closes the listener, interrupts and joins in-flight application work,
including oRPC fibers, and then disposes service layers. Application queries and
transactions use `drizzle-orm/effect-postgres` and `@effect/sql-pg` directly.
Better Auth uses the official Promise-based Drizzle adapter with a separate
node-postgres pool; both pools are scoped and together retain the original
maximum of ten connections. OAuth token exchange/rotation must persist issued
credentials even if the caller cancels. Native transactions roll back on
failure, defect, or interruption and support nested savepoints.

Use the official Effect HTTP client for HTTP requests and response-body Effects.
The request scope owns cancellation through body consumption. Effect spans use
`@effect/opentelemetry` with the existing Sentry provider; do not install a second
provider or exporter.

`pnpm lint:effect` runs the official @effect/tsgo CLI against all backend
TypeScript, including tests and operator scripts. The `diagnosticSeverity` map
in `tsconfig.json` makes correctness and unsafe-pattern rules errors. Both
backend build and root/backend lint run it; no editor-only plugin or patched
compiler is required. Do not disable a rule to hide an application error. Only executable entry points may document a `strictEffectProvide` exception.
Use `@effect/vitest` for Effect-native tests and ordinary Vitest for foreign
Promise/HTTP boundary tests.

## Upgrade compatibility

Effect 4 is pinned to `4.0.0-rc.118`; oRPC's official adapter currently requires
its `2.0.0-beta.40` release. Drizzle's `1.0.0-rc.5-5935859` driver is compatible
with this Effect runtime. The pnpm patch only updates eight PostgreSQL type
imports from `effect/unstable/sql/SqlError` to `effect/sql/SqlError`; it changes no
runtime code. The scoped Effect 3 override keeps Prisma tooling on a patched v3
release without changing the application's Effect 4 runtime. Remove the patch when upstream publishes corrected declarations.

The API continues emitting the v1 error `status` field for deployed clients.
Keep the compatibility tests when updating oRPC. Migration folders use the
current Drizzle Kit format; generate or upgrade them through Drizzle Kit and
verify existing ledgers before release.

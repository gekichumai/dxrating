/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** `updatedAt` of the catalog snapshot this build was made with */
  readonly VITE_CATALOG_SNAPSHOT_UPDATED_AT: string
  /** Sentry release this build uploads its source maps under; empty outside CI */
  readonly VITE_SENTRY_RELEASE: string
  /** Set on Playwright builds: the Worker's Sentry stays off (src/server.ts) */
  readonly VITE_E2E_BUILD?: string
  /** Set to 1 to compare chart quick entry with a browser-level control. */
  readonly VITE_CHART_ENTRY_EXPERIMENT?: string
  /** `true` when the backend sends account email (RESEND_API_KEY); see src/setup/auth-mail.ts */
  readonly VITE_AUTH_MAIL_ENABLED?: string
  /** Chrome's Email Verification origin trial token for dxrating.net; unset emits nothing (src/setup/origin-trials.ts) */
  readonly VITE_EMAIL_VERIFICATION_ORIGIN_TRIAL_TOKEN?: string
}
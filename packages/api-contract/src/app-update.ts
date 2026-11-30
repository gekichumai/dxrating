import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'
import { AnnouncementLocalesSchema } from './announcements.ts'
import { BASE_LOCALE, SUPPORTED_LOCALES } from './locales.ts'

const oc = contractBuilder.errors({})

/**
 * The app update policy (gekichumai/dxrating-ios#244): what DXRating's own apps read to offer an update, and, in an
 * emergency, to require one.
 *
 * The answer is the same for every caller of a platform: the latest released version, the minimum supported version
 * and the changelog of the latest version in every language. The app compares its own version with them, so the
 * server never needs the caller's version and the edge keeps one copy per platform.
 *
 * - Running version below `latestVersion`: the app offers the update gently (a banner it may show once).
 * - Running version below `minimumVersion`: the app requires the update. This is an emergency tool (a crash in a core
 *   flow, an urgent content fix). App Review expects apps to keep working, so it stays off unless there is no other
 *   way; the app also ignores it unless a newer version is actually announced.
 *
 * With nothing stored, both are null: nothing announced, nothing forced.
 */

/** Platforms with a policy. Adding one (android) is a change to this list and to the store URL defaults alone. */
export const APP_UPDATE_PLATFORMS = ['ios'] as const
export type AppUpdatePlatform = (typeof APP_UPDATE_PLATFORMS)[number]

export const isAppUpdatePlatform = (value: unknown): value is AppUpdatePlatform =>
  typeof value === 'string' && (APP_UPDATE_PLATFORMS as readonly string[]).includes(value)

/** The App Store page of each platform's app, served when the stored policy names none */
export const APP_UPDATE_DEFAULT_STORE_URLS: Record<AppUpdatePlatform, string> = {
  ios: 'https://apps.apple.com/app/id6797069834',
}

/** The served path of a platform's policy, for the CORS and cache groups */
export const appUpdatePath = (platform: AppUpdatePlatform) => `/api/v1/app-update/${platform}`

export const APP_UPDATE_SUMMARY_MAX_LENGTH = 120
export const APP_UPDATE_CHANGELOG_MAX_LENGTH = 8000

/** `major.minor.patch`, digits only, no leading zeros, each part at most 9999 */
export const APP_VERSION_PATTERN = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/

export const isAppVersion = (value: unknown): value is string =>
  typeof value === 'string' && APP_VERSION_PATTERN.test(value)

/** Compares two versions that pass {@link isAppVersion} part by part, numerically (0.10.0 > 0.9.0) */
export const compareAppVersions = (a: string, b: string): number => {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let index = 0; index < 3; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

const AppVersionSchema = z
  .string()
  .regex(APP_VERSION_PATTERN, 'Use a version like 1.2.3')
  .describe('An app version, major.minor.patch, compared numerically part by part (0.10.0 > 0.9.0)')

const LocalizedTextSchema = z
  .record(z.string(), z.string())
  .describe(
    `Text per language tag (see \`locales.supported\`). May be empty; when it has any text, "${BASE_LOCALE}" is present.`,
  )

export const AppUpdatePolicySchema = z.object({
  platform: z.string().describe(`Known values: ${APP_UPDATE_PLATFORMS.join(', ')}`),
  latestVersion: AppVersionSchema.nullable().describe(
    'The newest version in the store. null: nothing is announced. An app below it may offer the update.',
  ),
  minimumVersion: AppVersionSchema.nullable().describe(
    'The oldest version still supported, never above `latestVersion`. null: nothing is forced. An app below it must ' +
      'update before it can be used. Reserved for emergencies.',
  ),
  storeUrl: z.string().describe('The app’s page in the store'),
  summary: LocalizedTextSchema.describe(
    `A one-line changelog of \`latestVersion\` per language tag, at most ${APP_UPDATE_SUMMARY_MAX_LENGTH} characters. May be empty.`,
  ),
  changelogMarkdown: LocalizedTextSchema.describe(
    'The detailed changelog of `latestVersion` in Markdown (CommonMark, no HTML) per language tag. May be empty.',
  ),
  locales: AnnouncementLocalesSchema.describe(
    'Pick the viewer’s text with these: the viewer’s tag, then `fallbacks[tag]`, then `en`.',
  ),
  updatedAt: z.string().nullable().describe('ISO 8601, when the policy last changed; null when none is stored'),
})
export type AppUpdatePolicy = z.infer<typeof AppUpdatePolicySchema>

export const AppUpdatePolicyInputSchema = z.object({
  platform: z.enum(APP_UPDATE_PLATFORMS),
})

export const appUpdateContract = {
  get: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/app-update/{platform}',
        summary: 'Get the app update policy of a platform',
        description:
          'The latest released version of DXRating’s app on the platform, the minimum supported version, and the changelog of the latest version in every language. The answer is the same for every caller and is cached at the edge for about a minute; revalidate with If-None-Match. The app compares its own version with these: below `latestVersion` it may offer the update, below `minimumVersion` it must update. With no policy stored, both are null. For DXRating’s apps; not covered by the stability policy.',
        tags: ['App Update'],
        spec: (spec) => ({ ...spec, security: [] }),
      }),
    )
    .input(AppUpdatePolicyInputSchema)
    .output(AppUpdatePolicySchema),
}

// --- Writes ---
// The operator CLI (apps/backend/src/app-update-set.ts) is the only writer. This is its validation of a whole policy:
// versions as above, minimum never above latest, a minimum only with a latest, text only in supported languages with
// `en` when any is given, and an https store URL.

const localizedInput = (maxLength: number) =>
  z
    .partialRecord(z.enum(SUPPORTED_LOCALES), z.string().trim().max(maxLength))
    .transform((text) => Object.fromEntries(Object.entries(text).filter(([, value]) => value !== '')))
    .refine((text) => Object.keys(text).length === 0 || typeof text[BASE_LOCALE] === 'string', {
      message: `"${BASE_LOCALE}" is required when any language is given`,
    })

const isHttpsUrl = (value: string) => {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

export const AppUpdatePolicyWriteSchema = z
  .object({
    latestVersion: AppVersionSchema.nullable(),
    minimumVersion: AppVersionSchema.nullable(),
    storeUrl: z.string().trim().max(2048).refine(isHttpsUrl, { message: 'Use an https URL' }).nullable(),
    summary: localizedInput(APP_UPDATE_SUMMARY_MAX_LENGTH),
    changelogMarkdown: localizedInput(APP_UPDATE_CHANGELOG_MAX_LENGTH),
  })
  .strict()
  .refine((policy) => policy.minimumVersion === null || policy.latestVersion !== null, {
    message: 'A minimum version needs a latest version',
    path: ['minimumVersion'],
  })
  .refine(
    (policy) =>
      policy.minimumVersion === null ||
      policy.latestVersion === null ||
      compareAppVersions(policy.minimumVersion, policy.latestVersion) <= 0,
    { message: 'The minimum version must not be above the latest version', path: ['minimumVersion'] },
  )
export type AppUpdatePolicyWrite = z.infer<typeof AppUpdatePolicyWriteSchema>
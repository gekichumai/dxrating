import type { BeforeSendFn, PostHog, Properties } from 'posthog-js'
import type { DailyGuessErrorKind, DailyPuzzleEntry } from '@/components/daily/dailyPuzzleEntry'
import type { DXVersion, Region } from '@/models/context/AppContext'
import type { ScoreRepository } from '@/models/scores/ScoreRepository'
import { reportRejection } from '@/lib/rejections'
import { type PersistentStorageTrigger, requestPersistentStorage } from '@/utils/persistentStorage'
import { type IosBrowser, offerHomeScreenHint } from '@/utils/homeScreenHint'

/**
 * The app's handle on PostHog. Nothing here imports the SDK at runtime: it loads after hydration
 * (src/setup/init-client.ts), so its chunk and its init stay off the first load. Calls made before it is ready wait in
 * a short queue and run in order right after its initial `$pageview`, the order they had when PostHog loaded before
 * hydration; if it never loads (blocked, offline), they are dropped.
 */
export type AnalyticsClient = Pick<PostHog, 'capture' | 'get_property' | 'identify' | 'register' | 'reset'>

type Call = (client: AnalyticsClient) => void

const MAX_QUEUED_CALLS = 200

let client: AnalyticsClient | undefined
let queue: Call[] | undefined = []

const run = (call: Call) => {
  if (client) {
    call(client)
  } else if (queue && queue.length < MAX_QUEUED_CALLS) {
    queue.push(call)
  }
}

/** Runs the queued calls on the loaded client, and every later call straight on it */
export const attachAnalyticsClient = (loaded: AnalyticsClient) => {
  client = loaded
  const pending = queue ?? []
  queue = undefined
  for (const call of pending) {
    try {
      call(loaded)
    } catch {
      // Analytics must never break the app
    }
  }
}

/** PostHog won't load (blocked or offline): stop queueing */
export const discardAnalyticsQueue = () => {
  if (!client) queue = undefined
}

/** Test-only: back to the initial, not-yet-loaded state */
export const resetAnalyticsForTests = () => {
  client = undefined
  queue = []
  deviceContext = undefined
  engagementWatched = false
}

export type RatingImportSource =
  | 'maimai_net'
  | 'diving_fish'
  | 'lxns'
  | 'maishift'
  | 'kamaitachi'
  | 'json'
  | 'aqua_dx'
  | 'mu_net'
  | 'aqua_sqlite'

export type SheetViewSource =
  | 'search_results'
  | 'rating_calculator'
  | 'trending'
  | 'plate'
  | 'completion_table'
  | 'level_progress'
  | 'toplist'
  | 'recommend'
  | 'random'
  | 'home'
  | 'song_hub'
  | 'unknown'

/**
 * The first input of a page load that only a person (or a scripted browser acting as one) produces. Scrolling counts
 * through `wheel`, `touchstart` and `keydown`, not through `scroll`: the router's scroll restoration and anchor jumps
 * fire `scroll` on load with nobody there.
 */
export type EngagementTrigger = 'pointerdown' | 'keydown' | 'wheel' | 'touchstart'

/** Where a share image was exported to */
export type ShareImageOutcome = 'viewed' | 'shared' | 'downloaded' | 'copied' | 'cancelled' | 'failed'
export type ToplistKind = 'ap' | 'app' | 'fc' | 'fcp' | 'fdx' | 'fdxp' | 'highest' | 'dx_score'
export type RatingToolKind = 'rating_for_achievement' | 'achievement_for_rating' | 'rating_table'
export type RatingImportMode = 'merge' | 'replace'
export type RatingImportTrigger = 'automatic' | 'manual'

/**
 * Game region as selected in the app (`region` super property) or, on import
 * events, the region the records came from. North American cabinets share
 * maimai NET with the international build (maimaidx-eng.com), so they report
 * `intl`; the catalog's `usa` region only describes chart availability and is
 * never used as an analytics value.
 */
export type AnalyticsRegion = Region

/** Runtime shell. Lets insights segment app traffic without relying on `$host`. */
export type AnalyticsPlatform = 'web' | 'ios'
/** Which deployment sent the event; use instead of `$host` for test-traffic filters. */
export type AnalyticsDeployment = 'production' | 'preview' | 'development'

type SheetProperties = {
  song_id: string
  sheet_type: string
  sheet_difficulty: string
}

/** How the first sign-in migration went (§10): a new save, merged into one, the cloud save only, or replaced it */
export type CloudSaveMigrationMode = 'fresh' | 'merge' | 'cloud_only' | 'replace'

/**
 * Cloud save events (design §12.3), counted by `$device_id`. Their properties are kinds and counts only: never an
 * account, save, job or chart ID, a name or a value.
 */
type CloudSaveEventProperties = {
  /** This device turned cloud save on: the beta opt-in, or a first save activated by the migration */
  cloudsave_enabled: { via: 'opt_in' | 'migration' }
  cloudsave_migration_started: { mode: CloudSaveMigrationMode; record_count: number }
  cloudsave_migration_succeeded: { mode: CloudSaveMigrationMode; record_count: number; duration_ms: number }
  cloudsave_migration_failed: { mode: CloudSaveMigrationMode; error_code: string; duration_ms: number }
  /** An import job of a cloud save finished; `source` is the job's source (`maimai-net-jp`, `dxrating-json`…) */
  import_job_succeeded: { source: string; fetched_by: 'server' | 'client' }
  import_job_failed: { source: string; fetched_by: 'server' | 'client' }
  /** A sync issue (a change the server did not take) was shown for the first time on this page */
  sync_conflict_shown: { kind: 'superseded' | 'rejected' }
}

export type AnalyticsEventProperties = CloudSaveEventProperties & {
  /**
   * Once per page load, on the first real input; never on load alone. Human DAU counts it (docs/analytics/human-dau.md):
   * it marks a one-page reader as a person, which a single `$pageview` cannot.
   */
  engaged: {
    trigger: EngagementTrigger
    /** Milliseconds from navigation start to that input */
    ms_since_load: number
  }
  about_dialog_opened: Record<string, never>
  add_sheet_alt_name_button_clicked: SheetProperties
  locale_selector_item_clicked: {
    locale: string
    previous_locale: string
  }
  theme_selector_item_clicked: {
    mode: string
    previous_mode: string
  }
  oneshot_render_button_clicked: {
    entry_count: number
    b15_count: number
    b35_count: number
  }
  oneshot_render_failed: {
    duration_ms: number
    entry_count: number
    error_code: string
  }
  oneshot_rendered: {
    duration_ms: number
    duration_seconds: number
    entry_count: number
    response_size_bytes: number
  }
  rating_calculator_cleared: {
    entry_count: number
  }
  rating_calculator_entry_saved: SheetProperties & {
    action: 'added' | 'updated'
    source?: 'calculator' | 'chart'
    achievement_rate_band: string
    entry_count: number
  }
  chart_score_undone: { action: 'added' | 'updated' }
  chart_entry_exposed: { variant: 'control' | 'entry' }
  practice_goal_changed: { action: 'add' | 'remove'; goal_count: number }
  practice_share: { action: 'copied' | 'opened' | 'accepted'; goal_count: number }
  rating_calculator_remove_entry_button_clicked: {
    entry_count_before: number
    sheet_id: string
  }
  rating_onboarding_action_clicked: {
    action: 'maimai_net' | 'manual'
  }
  rating_calculator_view_changed: {
    setting: 'show_only_b50' | 'ap50'
    enabled: boolean
  }
  rating_exported: {
    format: 'json' | 'csv' | 'kamaitachi_batch_manual'
    scope: 'all' | 'best_50'
    entry_count: number
  }
  rating_import_failed: {
    source: RatingImportSource
    duration_ms: number
    error_code: string
    mode: 'merge' | 'replace'
    trigger: 'automatic' | 'manual'
    /** The region the records come from (maimai NET's), when the import has one */
    region?: AnalyticsRegion
    /**
     * For a maimai NET import whose `error_code` is `unknown`: the error's class (`TypeError`, `AbortError`,
     * `ORPCError`…, or `non_error`), never its message. See `importErrorKindOf`.
     */
    error_kind?: string
    /** With `error_kind`: the HTTP status of an `ORPCError` or a `CloudImportHttpError` */
    error_status?: number
    /**
     * A maimai NET import that failed in its request step: `connect` (no answer), `response` (an error status) or
     * `stream` (the route sent stream events, then the import failed). The same value as the Sentry tag
     * (`classifyNetImportFailure`)
     */
    fetch_phase?: 'connect' | 'response' | 'stream'
    /** With `fetch_phase`: stream events received before the failure, the stream's opening (`ready`) included */
    stream_events_received?: number
    /** With `fetch_phase`: the last stream step received, a fixed name (`NetImportStreamStep`), `none` before any */
    stream_last_step?: string
    /** With `fetch_phase`: milliseconds from sending the (last) request to the failure */
    elapsed_ms?: number
  }
  rating_import_started: {
    source: RatingImportSource
    mode: 'merge' | 'replace'
    trigger: 'automatic' | 'manual'
    /** The region the records come from (maimai NET's), when the import has one */
    region?: AnalyticsRegion
  }
  /**
   * The automatic maimai NET import's request got no answer (a network failure) and is tried once more; its
   * `rating_import_succeeded` or `rating_import_failed` follows
   */
  rating_import_retried: {
    source: RatingImportSource
    reason: 'network_error'
    mode: 'merge' | 'replace'
    trigger: 'automatic' | 'manual'
    region?: AnalyticsRegion
  }
  /**
   * The automatic import did not start this visit, and why; no SEGA login happened. `login_restricted_cooldown`: SEGA
   * locked the saved credentials out less than 30 minutes ago (`netLoginHold.tsx`); `paused` after that.
   * `missing_credentials`: the saved SEGA ID or password is empty, which the route refuses with 400 before any login
   */
  auto_import_skipped: {
    source: RatingImportSource
    reason: 'cooldown' | 'paused' | 'backoff' | 'maintenance' | 'login_restricted_cooldown' | 'missing_credentials'
    region?: AnalyticsRegion
    /** `paused`: what SEGA said; `backoff`: the last failure */
    last_failure?: string
    consecutive_failures?: number
  }
  /**
   * An import was called with credentials SEGA locked out a moment ago and refused before any request
   * (`netLoginHold.tsx`). The buttons are disabled and the automatic import skips during the hold, so this counts only
   * the calls that got past them
   */
  rating_import_blocked: {
    source: RatingImportSource
    reason: 'login_restricted_cooldown'
    trigger: 'automatic' | 'manual'
  }
  /** The recap after an import was shown (meta#99): once per import, when it first appears */
  session_recap_viewed: {
    source: RatingImportSource
    trigger: 'automatic' | 'manual'
    /**
     * `import`: the import opened its panel on the recap (every manual import; an automatic one with a new best or a
     * higher rating). `visitor`: the visitor opened the panel themselves
     */
    opened_by: 'import' | 'visitor'
    rating_after: number
    /** The B50 total's change; absent on the first import into an empty save */
    rating_delta?: number
    /** Charts the import added or raised */
    new_best_count: number
    /** Plays in the latest session at the arcade; absent without maimai NET's recent plays */
    session_play_count?: number
    has_next_target: boolean
  }
  /** A link in the import recap to the next target chart or the daily song puzzle */
  session_recap_link_clicked: {
    target: 'next_target' | 'daily_puzzle'
  }
  rating_import_succeeded: {
    source: RatingImportSource
    duration_ms: number
    entry_count: number
    warning_count: number
    mode: 'merge' | 'replace'
    trigger: 'automatic' | 'manual'
    region?: AnalyticsRegion
  }
  sheet_content_viewed: SheetProperties & {
    source: SheetViewSource
    position?: number
    query_present?: boolean
    result_count?: number
    sheet_version: string
    internal_level: number
    is_rating_eligible: boolean
  }
  sheet_favorite_button_clicked: SheetProperties & {
    favored: boolean
  }
  sheet_link_copied: SheetProperties
  sheet_alias_created: SheetProperties
  sheet_alias_failed: SheetProperties & {
    error_code: 'request_failed'
  }
  sheet_search_clear_button_clicked: {
    previous_query_length: number
    result_count: number
  }
  sheet_list_layout_changed: {
    layout: 'list' | 'grid'
    previous_layout: 'list' | 'grid'
  }
  sheet_search_performed: {
    query_length: number
    result_count: number
    zero_results: boolean
    duration_ms: number
    active_filter_count: number
    selected_version_count: number
    selected_difficulty_count: number
    selected_category_count: number
    selected_tag_count: number
    favorites_only: boolean
    sort: string
  }
  tab_switched: {
    tab: string
    source: 'top_navigation'
  }
  plate_viewed: {
    plate_id: string
    region: AnalyticsRegion
    completed_charts: number
    total_charts: number
  }
  plate_share_exported: {
    plate_id: string
    outcome: ShareImageOutcome
  }
  completion_overlay_target_changed: {
    level: string
    target: string
  }
  level_progress_viewed: {
    level: string
    target: string
    completed: number
    total: number
  }
  toplist_viewed: {
    kind: ToplistKind
    count: number
  }
  toplist_share_exported: {
    kind: ToplistKind
    outcome: ShareImageOutcome
  }
  tolerance_calculated: SheetProperties & {
    target_achievement: number
    source: 'chart_page' | 'tool_page'
  }
  rating_tool_used: {
    tool: RatingToolKind
    internal_level: number
  }
  recommend_viewed: {
    suggestion_count: number
    b50_floor: number
  }
  random_chart_rolled: {
    filter_count: number
    result_found: boolean
  }
  home_module_clicked: {
    module: string
    target?: string
  }
  song_hub_viewed: {
    song_id: string
    has_records: boolean
  }
  /** A link below a song hub's charts: the rating calculator, a hub page, or a neighbouring song */
  song_hub_link_clicked: {
    song_id: string
    target: 'rating' | 'constants' | 'version' | 'plate' | 'neighbour'
  }
  /** A linked fact of a song or chart (components/song/SongFactLink.tsx): its artist, designer, genre, version or level */
  song_fact_link_clicked: {
    song_id: string
    fact: 'artist' | 'designer' | 'genre' | 'version' | 'constant'
    surface: 'song_hub' | 'chart_page' | 'sheet_dialog'
  }
  /** The browser's answer when the app asked it to keep the site's storage (utils/persistentStorage.ts) */
  storage_persist_requested: {
    granted: boolean
    trigger: PersistentStorageTrigger
  }
  /**
   * The one-time hint to add DXRating to the Home Screen, shown in an iOS browser after an import into a local save (meta#99):
   * those browsers refuse `storage.persist()`, so Safari may clear the scores after 7 days without a visit
   */
  home_screen_hint_shown: { browser: IosBrowser }
  /** The visitor closed that hint */
  home_screen_hint_dismissed: { browser: IosBrowser }
  /**
   * The daily song puzzle (gekichumai/meta#99): opened, with where this device stands on today's puzzle and the link it
   * came through (components/daily/dailyPuzzleEntry.ts)
   */
  daily_puzzle_viewed: {
    puzzle_number: number
    status: 'new' | 'playing' | 'solved' | 'failed'
    entry: DailyPuzzleEntry
  }
  daily_puzzle_guessed: { puzzle_number: number; attempt: number; solved: boolean }
  /** A guess that got no clues back; the player sees the error line and can try again */
  daily_puzzle_guess_failed: { puzzle_number: number; attempt: number; error_kind: DailyGuessErrorKind }
  daily_puzzle_finished: { puzzle_number: number; solved: boolean; guess_count: number; streak: number }
  /**
   * A result shared. `target`: the share sheet (`native`), the clipboard (`copy`) or X's post composer (`x`, whose
   * outcome is `opened`: the post itself happens on X)
   */
  daily_puzzle_shared: {
    puzzle_number: number
    outcome: 'shared' | 'copied' | 'failed' | 'opened'
    target: 'native' | 'copy' | 'x'
  }
  daily_puzzle_answer_opened: { puzzle_number: number }
  /** The hint panel (what the player's guesses imply, with links to look the song up) opened, by hand or by itself */
  daily_puzzle_hint_shown: { puzzle_number: number; guess_count: number; trigger: 'toggle' | 'auto' }
  /** A link in the hint panel opened: a filtered chart search, a version page, an internal level table */
  daily_puzzle_hint_link_opened: {
    puzzle_number: number
    guess_count: number
    target: 'genre' | 'version' | 'versions' | 'constants' | 'artist' | 'search'
  }
  chart_puzzle_viewed: {
    puzzle_number: number
    status: 'new' | 'playing' | 'solved' | 'failed'
    entry: DailyPuzzleEntry
  }
  chart_puzzle_guessed: {
    puzzle_number: number
    attempt: number
    solved: boolean
    stage: 'core' | 'wide'
  }
  chart_puzzle_guess_failed: {
    puzzle_number: number
    attempt: number
    error_kind: DailyGuessErrorKind
  }
  chart_puzzle_finished: {
    puzzle_number: number
    solved: boolean
    guess_count: number
    streak: number
    used_wide: boolean
  }
  chart_puzzle_hint_unlocked: {
    puzzle_number: number
    hint: 'wide' | 'sheet' | 'song'
    attempt: number
  }
  chart_puzzle_stage_toggled: {
    puzzle_number: number
    stage: 'core' | 'wide'
  }
  chart_puzzle_shared: {
    puzzle_number: number
    outcome: 'shared' | 'copied' | 'failed' | 'opened'
    target: 'native' | 'copy' | 'x'
  }
  chart_puzzle_answer_opened: { puzzle_number: number }
}

export type AnalyticsEventName = keyof AnalyticsEventProperties

export const captureAnalyticsEvent = <Event extends AnalyticsEventName>(
  event: Event,
  properties: AnalyticsEventProperties[Event],
) => {
  run((posthog) => posthog.capture(event, properties as Properties))
}

/**
 * Asks the browser to keep the site's storage when it is due (utils/persistentStorage.ts) and reports the answer as
 * `storage_persist_requested`. The app calls it with `launch` when it starts.
 */
export const requestPersistentStorageAndReport = (trigger: PersistentStorageTrigger) => {
  requestPersistentStorage(trigger)
    .then((granted) => {
      if (granted !== null) captureAnalyticsEvent('storage_persist_requested', { granted, trigger })
    })
    .catch(reportRejection)
}

/**
 * `rating_import_succeeded`. Every successful import reports through here, so it can also ask the browser to keep the
 * site's storage, which holds the scores it imported, and offer the Home Screen hint where the browser won't.
 * `destination` is the kind of the save the import wrote to (its repository's `kind`), not the save active when it
 * finishes: the visitor may have switched saves or signed out while it ran. It is not sent with the event.
 */
export const captureRatingImportSucceeded = ({
  destination,
  ...properties
}: AnalyticsEventProperties['rating_import_succeeded'] & { destination: ScoreRepository['kind'] }) => {
  captureAnalyticsEvent('rating_import_succeeded', properties)
  requestPersistentStorageAndReport('import')
  // iOS browsers refuse to keep the storage; there, the Home Screen hint (HomeScreenHint.tsx) offers the way that works
  offerHomeScreenHint(destination)
}

/** `destination`: the kind of the save the import writes to, its repository's `kind` (see captureRatingImportSucceeded) */
export const createRatingImportTracker = (
  destination: ScoreRepository['kind'],
  source: RatingImportSource,
  mode: RatingImportMode = 'replace',
  trigger: RatingImportTrigger = 'manual',
) => {
  const startedAt = performance.now()
  let finished = false
  captureAnalyticsEvent('rating_import_started', { source, mode, trigger })

  return {
    succeeded: (entryCount: number, warningCount = 0, region?: AnalyticsRegion) => {
      if (finished) return
      finished = true
      captureRatingImportSucceeded({
        source,
        duration_ms: performance.now() - startedAt,
        entry_count: entryCount,
        warning_count: warningCount,
        mode,
        trigger,
        region,
        destination,
      })
    },
    failed: (errorCode: string) => {
      if (finished) return
      finished = true
      captureAnalyticsEvent('rating_import_failed', {
        source,
        duration_ms: performance.now() - startedAt,
        error_code: errorCode,
        mode,
        trigger,
      })
    },
  }
}

const ENGAGEMENT_TRIGGERS: readonly EngagementTrigger[] = ['pointerdown', 'keydown', 'wheel', 'touchstart']

let engagementWatched = false

/**
 * Captures `engaged` on the first pointer press, key, wheel or touch of this page load, then stops listening. Client
 * navigations don't reset it: it is one event per document. An input made before PostHog loads is queued like any other
 * call; one made before hydration (before this runs) is missed, and the next one counts.
 */
export const watchFirstEngagement = (target: EventTarget) => {
  if (engagementWatched) return
  engagementWatched = true

  const options = { capture: true, passive: true } as const
  const onFirstInput = (event: Event) => {
    for (const type of ENGAGEMENT_TRIGGERS) target.removeEventListener(type, onFirstInput, options)
    captureAnalyticsEvent('engaged', {
      trigger: event.type as EngagementTrigger,
      ms_since_load: Math.round(performance.now()),
    })
  }
  for (const type of ENGAGEMENT_TRIGGERS) target.addEventListener(type, onFirstInput, options)
}

const NATIVE_SHELL_PROTOCOLS = new Set(['capacitor:', 'ionic:'])

export const detectAnalyticsPlatform = (url: string, nativePlatform?: string): AnalyticsPlatform => {
  if (nativePlatform === 'ios') return 'ios'
  try {
    return NATIVE_SHELL_PROTOCOLS.has(new URL(url).protocol) ? 'ios' : 'web'
  } catch {
    return 'web'
  }
}

export const detectAnalyticsDeployment = (url: string, platform: AnalyticsPlatform): AnalyticsDeployment => {
  // A native shell serves the bundled app from `capacitor://localhost`; that is production traffic.
  if (platform !== 'web') return 'production'
  try {
    const { hostname } = new URL(url)
    if (hostname === 'dxrating.net' || hostname === 'www.dxrating.net') return 'production'
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') return 'development'
    return 'preview'
  } catch {
    return 'preview'
  }
}

type BaseAnalyticsContext = {
  platform: AnalyticsPlatform
  deployment: AnalyticsDeployment
  game_version: DXVersion
  region: AnalyticsRegion
}

/**
 * Registered from `posthog.init`'s `loaded` callback, before the initial
 * `$pageview` and the queued calls, so every event carries platform, region and version.
 */
export const registerBaseAnalyticsContext = (posthog: AnalyticsClient, properties: BaseAnalyticsContext) => {
  deviceContext = { platform: properties.platform, deployment: properties.deployment }
  posthog.register(properties)
}

// `posthog.reset()` clears every super property. Platform and deployment
// describe the page load rather than the user, so they are restored after an
// identity reset; region/version are re-registered by `SideEffector`.
let deviceContext: Pick<BaseAnalyticsContext, 'platform' | 'deployment'> | undefined

const resetAnalyticsIdentity = (posthog: AnalyticsClient) => {
  posthog.reset()
  if (deviceContext) posthog.register(deviceContext)
}

export const registerAnalyticsContext = (properties: {
  app_surface: 'web'
  game_version: DXVersion
  region: AnalyticsRegion
  language: string
  calculated_rating: number
  rating_entry_count: number
}) => {
  run((posthog) => posthog.register(properties))
}

export const identifyAnalyticsUser = (userId: string) => {
  run((posthog) => {
    const currentUserId = posthog.get_property('$user_id')
    if (currentUserId === userId) return

    if (currentUserId) resetAnalyticsIdentity(posthog)
    posthog.identify(userId)
  })
}

export const resetAnalyticsUser = () => {
  run((posthog) => {
    if (posthog.get_property('$user_id')) {
      resetAnalyticsIdentity(posthog)
    }
  })
}

export const achievementRateBand = (achievementRate: number): string => {
  if (achievementRate >= 100.5) return '100.5-101'
  if (achievementRate >= 100) return '100-100.4999'
  if (achievementRate >= 99) return '99-99.9999'
  if (achievementRate >= 97) return '97-98.9999'
  if (achievementRate >= 94) return '94-96.9999'
  if (achievementRate >= 90) return '90-93.9999'
  if (achievementRate >= 80) return '80-89.9999'
  return 'below-80'
}

const URL_PROPERTY_NAMES = [
  '$current_url',
  '$referrer',
  '$initial_current_url',
  '$initial_referrer',
  '$session_entry_url',
] as const

export const sanitizeAnalyticsUrl = (value: string): string => {
  try {
    const isAbsolute = /^https?:\/\//i.test(value)
    const parsed = new URL(value, 'https://dxrating.net')
    parsed.search = ''
    parsed.hash = ''
    return isAbsolute ? parsed.toString() : parsed.pathname
  } catch {
    return value
  }
}

const sanitizeProperties = (properties: Properties | undefined): Properties | undefined => {
  if (!properties) return properties

  const sanitized = { ...properties }
  for (const property of URL_PROPERTY_NAMES) {
    const value = sanitized[property]
    if (typeof value === 'string') {
      sanitized[property] = sanitizeAnalyticsUrl(value)
    }
  }
  return sanitized
}

export const sanitizeAnalyticsEvent: BeforeSendFn = (event) => {
  if (!event) return null

  return {
    ...event,
    properties: sanitizeProperties(event.properties) ?? {},
    $set: sanitizeProperties(event.$set),
    $set_once: sanitizeProperties(event.$set_once),
  }
}
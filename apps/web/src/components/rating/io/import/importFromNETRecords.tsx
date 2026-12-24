import { TypeEnum, type VersionEnum } from '@gekichumai/dxdata'
import { normalizeMaimaiNetRecords, type SongCatalog } from '@gekichumai/maimai-domain'
import { fetchEventSource } from '@microsoft/fetch-event-source'
import * as Sentry from '@/lib/telemetry'
import { WebHaptics } from 'web-haptics'
import toast from 'react-hot-toast'
import { reviewAndApplyImport } from '@/models/scores/importReview'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import type { MusicRecord, RecentRecord } from './ImportFromNETRecordsListItem'
import { importResultToPlayEntries } from './importResultToPlayEntries'
import { hasStackFrames, messageFreeErrorOf } from './importErrorKind'
import { classifyNetImportFailure, NetImportStreamProgress, type NetImportStep, streamStepOf } from './netImportFailure'
import {
  NET_IMPORT_ERROR_MESSAGES,
  NetImportError,
  type NetImportErrorCode,
  isNetImportErrorCode,
  netImportErrorCodeOf,
  unexpectedErrorSubtitle,
} from './netImportErrorFeedback'
import type { PlainMessage } from '@/i18n/message'
import { getLocale } from '@/paraglide/runtime'
import { captureAnalyticsEvent, captureRatingImportSucceeded } from '@/lib/analytics'
import { m } from '@/paraglide/messages'
import { netImportProgress } from './netImportProgressStore'
import { netAutoImport, netCredentials, netImportLastSuccess } from './netImportStorage'
import {
  FETCH_STATE_PROGRESS,
  type FetchNetRecordProgressState,
  isFetchNetRecordProgressState,
} from './netImportStages'
import {
  importFallbackEntries,
  importPath,
  impossibleScoreCount,
  impossibleScoresNotice,
  jobImpossibleScoreCount,
  runServerImportToEnd,
  summarizeImportJob,
} from './cloudImport'
import { CloudImportHttpError, ImportAlreadyRunningError, ServerImportFailedError } from '@/models/scores/cloudImports'
import { SessionRecap } from '@/components/rating/session/SessionRecap'
import { getSheetTypeDisplayName } from '@/components/song/sheetDisplay'
import { recapHasNews, recapRevealsItself, type SessionRecapInput } from '@/components/rating/session/recapModel'
import { DXVersionToDXDataVersionEnumMap, readStoredAppContext } from '@/models/context/AppContext'
import { credentialsFingerprint, netSyncFailureOf, recordNetSyncFailure } from './netAutoImportPolicy'
import { netAutoImportFailures } from './netImportStorage'
import { holdNetLogin, stopImportOnNetLoginHold } from './netLoginHold'

const ERROR_CODE_MESSAGES = NET_IMPORT_ERROR_MESSAGES

/** maimai NET's names of the chart types */
const NET_SHEET_TYPES = { standard: TypeEnum.STD, dx: TypeEnum.DX, utage: TypeEnum.UTAGE } as const

const ERROR_CODE_DETAIL_MESSAGES: Partial<Record<NetImportErrorCode, PlainMessage>> = {
  NET_MAINTENANCE: m.ratingCalculator_io_import_netRecords_errors_maintenanceDetail,
  LOGIN_RESTRICTED: m.ratingCalculator_io_import_netRecords_errors_loginRestrictedDetail,
  AIME_CARD_UNAVAILABLE: m.ratingCalculator_io_import_netRecords_errors_aimeCardUnavailableDetail,
}

export type { FetchNetRecordProgressState }

interface AuthParams {
  region: 'jp' | 'intl'
  username: string
  password: string
}

const fetchNetRecords = async (
  authParams: AuthParams,
  stream: NetImportStreamProgress,
  onProgress?: (state: FetchNetRecordProgressState, progress: number) => void,
): Promise<{ music: MusicRecord[]; recent: RecentRecord[] }> => {
  const { region, username, password } = authParams

  return new Promise((resolve, reject) => {
    // A message the route sent that this page cannot read (a bug here or there, not the connection): it is reported as
    // a RouteMessageError, so a TypeError from reading it is never taken for a network failure
    const handleRouteMessage = (message: { event: string; data: string }) => {
      try {
        readRouteMessage(message)
      } catch (error) {
        throw error instanceof NetImportError ? error : new RouteMessageError()
      }
    }
    const readRouteMessage = (message: { event: string; data: string }) => {
      const event = message.event as 'progress' | 'data' | 'error' | ''
      if (!event) {
        return
      }

      if (event === 'progress') {
        // The route may report a stage this build does not know; the next known one moves the bar
        const { state } = JSON.parse(message.data) as { state: unknown }
        stream.record(typeof state === 'string' ? streamStepOf(state) : 'unknown_state')
        if (typeof state === 'string' && isFetchNetRecordProgressState(state))
          onProgress?.(state, FETCH_STATE_PROGRESS[state])
      } else if (event === 'data') {
        stream.record('data')
        const data = JSON.parse(message.data) as {
          music: MusicRecord[]
          recent: RecentRecord[]
        }
        resolve(data)
      } else if (event === 'error') {
        stream.record('error')
        const parsed = JSON.parse(message.data) as { code?: string; error?: string }
        if (parsed.code && isNetImportErrorCode(parsed.code)) {
          reject(new NetImportError(parsed.code, parsed.error))
        } else {
          reject(new Error(parsed.error ?? 'unknown error'))
        }
      } else {
        console.warn('Unknown event', message)
      }
    }

    fetchEventSource(`https://miruku.dxrating.net/functions/fetch-net-records/v1/${region}`, {
      method: 'POST',
      body: JSON.stringify({ id: username, password }),
      openWhenHidden: true,
      headers: {
        'Content-Type': 'application/json',
      },
      onmessage: (message) => handleRouteMessage(message),
      // The error as thrown (a rejected fetch's TypeError, onopen's CloudImportHttpError…), so its kind reaches the
      // failure event; throwing it stops the retries
      onerror: (ev: unknown) => {
        const error = ev instanceof Error ? ev : new Error(String(ev))
        reject(error)
        throw error
      },
      async onopen(response) {
        if (response.ok) {
          stream.record('ready')
          onProgress?.('ready', FETCH_STATE_PROGRESS.ready)
          return // everything's good
        }

        // if the server responds with an error, DO NOT retry. The status goes to the failure event; the text only to
        // the toast, never into the message (or with it, the stack)
        throw new CloudImportHttpError(
          response.status,
          undefined,
          null,
          undefined,
          // A body that cannot be read keeps the status: the route answered, so this is never a network failure
          (await response.text().catch(() => undefined)) || undefined,
        )
      },
    })
      // A stream that ended without `data` or `error` would leave the import waiting forever (a promise settles once)
      .then(() => reject(new RouteMessageError()), reject)
  })
}

/** The import route sent a message this page could not read */
class RouteMessageError extends Error {
  override name = 'RouteMessageError'
}

const haptics = new WebHaptics()

/** How long the automatic import waits before it tries a request that got no answer once more */
export const NETWORK_RETRY_DELAY_MS = 3000

/** The automatic import tries a failed request again only where the visitor can see the page and the browser is online */
const mayRetryNetworkFailure = () =>
  typeof document !== 'undefined' &&
  document.visibilityState === 'visible' &&
  (typeof navigator === 'undefined' || navigator.onLine !== false)

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

let importInFlight = false

export interface CloudNetImportOptions {
  /** `auto` for the automatic import; `user` when the user asked (the default with credentials passed in) */
  trigger?: 'user' | 'auto'
  /** The automatic import's key, one per save and 15 minutes (`autoNetImportKey`) */
  idempotencyKey?: string
}

export const importFromNETRecords = async (
  catalog: SongCatalog,
  repository: WebScoreRepository,
  mode: 'merge' | 'replace',
  onProgress?: (state: FetchNetRecordProgressState, progress: number) => void,
  authParams?: AuthParams,
  cloud?: CloudNetImportOptions,
) => {
  if (importInFlight) {
    console.warn('[importFromNETRecords] Import already in progress, skipping duplicate call')
    return
  }
  // SEGA locked these credentials a moment ago: no login until the hold ends (netLoginHold)
  if (stopImportOnNetLoginHold(authParams)) return
  importInFlight = true
  const importStart = performance.now()
  const trigger = authParams ? 'manual' : 'automatic'
  // The maimai NET region signed in to, not the site's (the `region` super property): every import event carries it
  const saved = netCredentials.get()
  const netRegion = (authParams ?? saved)?.region
  captureAnalyticsEvent('rating_import_started', {
    source: 'maimai_net',
    mode,
    trigger,
    region: netRegion,
  })
  // Whether this import signs in with the saved credentials, whose failures pace the automatic import
  const usesSavedCredentials =
    saved !== null && (!authParams || credentialsFingerprint(authParams) === credentialsFingerprint(saved))

  // The phase the import is in, for the Sentry report of a failure it has no code for
  let step: NetImportStep = 'start'
  // How far the request step's last request got (`classifyNetImportFailure` reads `connect` or `stream` from it), and
  // the progress fields of the failure events
  let stream: NetImportStreamProgress | null = null

  netImportProgress.update({ status: 'running', stage: 'ready', progress: 0 })
  try {
    const params = authParams ?? netCredentials.get()
    // An empty SEGA ID or password is no credentials: the route would answer 400 (the automatic import skips these at
    // page open, but the player can clear a field while it waits for the maintenance check)
    if (!params || params.username.trim() === '' || params.password === '') {
      captureAnalyticsEvent('rating_import_failed', {
        source: 'maimai_net',
        duration_ms: performance.now() - importStart,
        error_code: 'missing_credentials',
        mode,
        trigger,
      })
      netImportProgress.finish('error', m.ratingCalculator_io_import_netRecords_noCredentials())
      return
    }
    const { region, username, password } = params

    const path = importPath(repository)
    if (path === 'server') {
      // A cloud save: the server signs in to maimai NET, fetches and merges the records (verified), and this page
      // pulls them after. The same progress toast; the records never pass through the browser
      let stage: FetchNetRecordProgressState = 'ready'
      step = 'server_import'
      // The frames the route sent (the transport reports them, not the repository's own stages). The repository sends
      // the request again with the same key on a dropped connection, so this counts every frame since the first
      // request: `stream` means the route answered at least once
      const serverStream = new NetImportStreamProgress()
      stream = serverStream
      const job = await runServerImportToEnd(
        repository,
        'maimai-net',
        {
          region,
          id: username,
          password,
          trigger: cloud?.trigger ?? (authParams ? 'user' : 'auto'),
          idempotencyKey: cloud?.idempotencyKey,
          onStreamEvent: (name) => serverStream.record(streamStepOf(name)),
        },
        (progress) => {
          if (isFetchNetRecordProgressState(progress.stage)) stage = progress.stage
          onProgress?.(stage, progress.progress)
          netImportProgress.update({ status: 'running', stage, progress: progress.progress })
        },
      ).catch((error: unknown) => {
        // The stream's error codes are the ones the old route reports; a replayed or polled job carries them in
        // lowercase
        const code = error instanceof ServerImportFailedError ? netImportErrorCodeOf(error.code) : null
        if (code) throw new NetImportError(code, error instanceof Error ? error.message : undefined)
        throw error
      })
      step = 'finish'
      haptics.trigger('success')
      netImportProgress.finish(
        'success',
        <div className="flex flex-col">
          <span>
            {m.ratingCalculator_cloudSave_import_success({
              source: `maimai NET (${String(region).toUpperCase()})`,
              summary: summarizeImportJob(job, getLocale()),
            })}
          </span>
          <ImpossibleScoresLine count={jobImpossibleScoreCount(job)} />
        </div>,
      )
      netImportLastSuccess.set(Date.now())
      netAutoImportFailures.remove()
      captureRatingImportSucceeded({
        source: 'maimai_net',
        duration_ms: performance.now() - importStart,
        entry_count: job.counts.fetched,
        warning_count: 0,
        mode,
        trigger,
        region,
        destination: repository.kind,
      })
      return
    }

    step = 'fetch'
    const fetchOnce = () => {
      // Each request is measured on its own: the retry's failure reports the retry's progress
      const requestStream = new NetImportStreamProgress()
      stream = requestStream
      return fetchNetRecords({ region, username, password }, requestStream, (state, progress) => {
        onProgress?.(state, progress)
        netImportProgress.update({ status: 'running', stage: state, progress })
      })
    }
    let data: Awaited<ReturnType<typeof fetchNetRecords>>
    try {
      data = await fetchOnce()
    } catch (error) {
      // A request that got no answer is tried once more by the automatic import, after a short wait and only while the
      // page is visible and online. Only when the route never answered (`connect`): the route answers before it signs
      // in to SEGA, so it almost certainly never signed in, the retry is the one SEGA login this import makes, and no
      // credential was rejected, which fits the automatic import's policy (#726). After the route answered, the server
      // has already signed in, and a second request would be a second login. A manual import shows the error and
      // leaves the retry to the visitor. `rating_import_retried` means a second request is sent
      const failure = classifyNetImportFailure(error, step, stream)
      if (
        trigger !== 'automatic' ||
        !failure.network_failure ||
        failure.fetch_phase !== 'connect' ||
        !mayRetryNetworkFailure()
      )
        throw error
      await wait(NETWORK_RETRY_DELAY_MS)
      // The visitor may have cleared or changed the saved credentials, or turned the automatic import off, meanwhile
      const current = netCredentials.get()
      if (
        !mayRetryNetworkFailure() ||
        netAutoImport.get() === false ||
        !current ||
        credentialsFingerprint(current) !== credentialsFingerprint(params)
      )
        throw error
      captureAnalyticsEvent('rating_import_retried', {
        source: 'maimai_net',
        reason: 'network_error',
        mode,
        trigger,
        region,
      })
      data = await fetchOnce()
    }
    step = 'normalize'
    const importResult = normalizeMaimaiNetRecords(catalog, data.music)
    const entries = importResultToPlayEntries(importResult)
    for (const warning of importResult.warnings) {
      console.warn('[importFromNETRecords]', warning.message, warning.row)
    }

    // The save before and after a local import, for the recap; a cloud save's fallback upload has none
    let recapInput: SessionRecapInput | null = null
    step = 'save'
    if (path === 'client-fallback') {
      // A cloud save with server imports off (§7.4): the one case where this page uploads what it fetched. The
      // records are client_reported and never shown as verified. It only merges, so it is not previewed
      await importFallbackEntries(repository, entries, 'maimai-net', {
        claimedSource: `maimai-net-${region}`,
        trigger: cloud?.trigger ?? (authParams ? 'user' : 'auto'),
        idempotencyKey: cloud?.idempotencyKey,
      })
    } else {
      // merge: a higher achievement replaces the saved values of its chart. A manual import is always previewed; an
      // automatic one only when it would lower or remove a saved score
      const { applied, plan } = await reviewAndApplyImport(
        repository,
        entries,
        { source: 'maimai-net', mode },
        { trigger: trigger === 'manual' ? 'manual' : 'automatic' },
      )
      if (!applied) {
        captureAnalyticsEvent('rating_import_failed', {
          source: 'maimai_net',
          duration_ms: performance.now() - importStart,
          error_code: 'cancelled_by_user',
          mode,
          trigger,
          region,
        })
        netImportProgress.update(null)
        toast(m.ratingCalculator_io_import_review_cancelled(), { id: 'import-review-cancelled' })
        return
      }
      recapInput = { previousEntries: plan.previousEntries, nextEntries: plan.nextEntries, recent: data.recent }
    }

    step = 'finish'
    // The visitor asked for a manual import and waits on it; an automatic one opens the panel only when it has news
    const recap = recapInput
    const reveal =
      recap !== null &&
      recapRevealsItself(trigger, () => {
        // The version and region the recap is read against: the visitor's choice, as the rating calculator shows it
        const { version, region } = readStoredAppContext()
        return recapHasNews({
          input: recap,
          catalog,
          version: DXVersionToDXDataVersionEnumMap[version],
          region,
        })
      })
    const lastRecord = data.recent.at(0)
    const lastRecordPlayedAt = lastRecord?.play.timestamp ? new Date(lastRecord.play.timestamp).toLocaleString() : null
    haptics.trigger('success')
    netImportProgress.finish(
      'success',
      <div className="flex flex-col">
        <span>
          {m.ratingCalculator_io_import_netRecords_imported({
            count: entries.length,
            region: String(region).toUpperCase(),
          })}
        </span>
        <ImpossibleScoresLine count={impossibleScoreCount(importResult.warnings)} />
        {recapInput ? (
          <SessionRecap
            id={`maimai-net-${importStart}`}
            input={recapInput}
            source="maimai_net"
            catalog={catalog}
            trigger={trigger}
            revealed={reveal}
            now={Date.now()}
          />
        ) : (
          lastRecord && (
            <>
              <span className="text-sm text-secondary">{m.ratingCalculator_io_import_netRecords_latestPlay()}</span>
              <span className="text-xs text-secondary">
                {`${lastRecord.sheet.songId} [${getSheetTypeDisplayName(NET_SHEET_TYPES[lastRecord.sheet.type] ?? lastRecord.sheet.type, getLocale())}]`}
              </span>
              {lastRecordPlayedAt && (
                <span className="text-xs text-secondary">
                  {m.ratingCalculator_io_import_netRecords_date({
                    date: lastRecordPlayedAt,
                  })}
                </span>
              )}
            </>
          )
        )}
      </div>,
      { reveal },
    )

    netImportLastSuccess.set(Date.now())
    netAutoImportFailures.remove()

    const duration = performance.now() - importStart
    captureRatingImportSucceeded({
      source: 'maimai_net',
      duration_ms: duration,
      entry_count: entries.length,
      warning_count: importResult.warnings.length,
      mode,
      trigger,
      region,
      destination: repository.kind,
    })

    Sentry.metrics.distribution('net_import.duration', duration, {
      unit: 'millisecond',
      attributes: { region, mode },
    })
    Sentry.metrics.distribution('net_import.entries', entries.length, {
      unit: 'none',
      attributes: { region, mode },
    })
  } catch (error) {
    // One classification for PostHog and Sentry: the code, the kind (its class and HTTP status, never its message) of
    // an error without an import code, and where the request was
    const failure = classifyNetImportFailure(error, step, stream)
    const { error_kind, error_status, network_failure: networkFailure } = failure
    const errorKind = error_kind === undefined ? undefined : { error_kind, error_status }
    // How far the request step's stream got (a count, a fixed step name, milliseconds), for a failure in that step
    const streamFields = failure.fetch_target && stream ? stream.fields() : undefined
    captureAnalyticsEvent('rating_import_failed', {
      source: 'maimai_net',
      duration_ms: performance.now() - importStart,
      error_code: failure.error_code,
      mode,
      trigger,
      region: netRegion,
      ...(error_kind !== undefined && { error_kind }),
      ...(error_status !== undefined && { error_status }),
      ...(failure.fetch_phase && { fetch_phase: failure.fetch_phase }),
      ...streamFields,
    })
    // SEGA's lockout holds these credentials, saved or typed, for every import (netLoginHold)
    const lockedOut = authParams ?? saved
    if (error instanceof NetImportError && error.code === 'LOGIN_RESTRICTED' && lockedOut) {
      holdNetLogin(lockedOut, Date.now())
    }
    // An import that reached SEGA with the saved credentials and failed moves the next automatic one (or pauses it)
    if (usesSavedCredentials && netRegion && !(error instanceof ImportAlreadyRunningError)) {
      netAutoImportFailures.set(
        recordNetSyncFailure({
          failure: netSyncFailureOf(error instanceof NetImportError ? error.code : null),
          region: netRegion,
          state: netAutoImportFailures.get(),
          credentials: credentialsFingerprint(saved),
          now: Date.now(),
        }),
      )
    }
    Sentry.metrics.count('net_import.failure', 1, {
      attributes: {
        error_code: error instanceof NetImportError ? error.code : networkFailure ? 'NETWORK_ERROR' : 'unknown',
        ...(errorKind && { error_kind: errorKind.error_kind }),
      },
    })
    // A failure without an import code is a bug to trace, so it goes to Sentry as an issue with its stack, but never
    // its message (see importErrorKindOf). ImportAlreadyRunningError is not: it only says the visitor started a second
    // import while one ran, which is expected and has its own toast
    if (errorKind && !(error instanceof ImportAlreadyRunningError)) {
      // Telemetry must never keep the error toast from showing (a throwing stack getter, an SDK failure)
      try {
        // `catch_site`: the error had no frames of its own (a rejected fetch), so the event shows where it was caught
        const stackOrigin = hasStackFrames(error) ? 'thrown' : 'catch_site'
        Sentry.captureException(messageFreeErrorOf(error, errorKind), (scope) =>
          scope
            .setFingerprint(['net-import-unclassified'])
            .setTags({
              error_kind: errorKind.error_kind,
              ...(errorKind.error_status !== undefined && { error_status: errorKind.error_status }),
              trigger,
              ...(netRegion && { region: netRegion }),
              mode,
              step,
              ...(failure.fetch_target && { fetch_target: failure.fetch_target }),
              ...(failure.fetch_phase && { fetch_phase: failure.fetch_phase }),
              error_code: failure.error_code,
              ...(streamFields && {
                stream_last_step: streamFields.stream_last_step,
                stream_events_received: streamFields.stream_events_received,
              }),
              stack_origin: stackOrigin,
            })
            // The elapsed time is a number of many values: context, not a tag
            .setContext('net_import_stream', streamFields ? { ...streamFields } : null)
            // Console breadcrumbs can quote the records (the import's own warnings name charts and achievements); the
            // other breadcrumbs (requests, navigation) stay
            .addEventProcessor((event) => ({
              ...event,
              breadcrumbs: event.breadcrumbs?.filter((breadcrumb) => breadcrumb.category !== 'console'),
            })),
        )
      } catch {
        // Nothing to do: the toast below still shows
      }
    }

    const title =
      error instanceof NetImportError
        ? ERROR_CODE_MESSAGES[error.code]()
        : error instanceof ImportAlreadyRunningError
          ? m.ratingCalculator_cloudSave_import_errors_alreadyRunning()
          : networkFailure
            ? m.ratingCalculator_io_import_netRecords_errors_network()
            : m.ratingCalculator_io_import_netRecords_errors_unknown()
    const translatedDetail = error instanceof NetImportError ? ERROR_CODE_DETAIL_MESSAGES[error.code] : undefined
    const subtitle = translatedDetail
      ? translatedDetail()
      : error instanceof ImportAlreadyRunningError || networkFailure
        ? null
        : unexpectedErrorSubtitle(error)

    netImportProgress.finish(
      'error',
      <div className="flex min-w-0 max-w-[22rem] flex-col items-start gap-0.5">
        <div className="font-bold leading-snug">{title}</div>
        {subtitle && (
          <div className="break-words text-left text-xs font-normal leading-relaxed text-secondary">{subtitle}</div>
        )}
      </div>,
    )
  } finally {
    importInFlight = false
  }
}

/** The impossible scores an import left out (meta#82), under its success line; nothing when there were none */
function ImpossibleScoresLine({ count }: { count: number }) {
  const notice = impossibleScoresNotice(count, getLocale())
  return notice ? <span className="text-sm text-secondary">{notice}</span> : null
}
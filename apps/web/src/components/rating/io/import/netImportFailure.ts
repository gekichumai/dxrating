import { ORPCError } from '@orpc/client'
import { CloudImportHttpError } from '@/models/scores/cloudImports'
import { importErrorKindOf, type ImportErrorKind } from './importErrorKind'
import { NetImportError } from './netImportErrorFeedback'
import { isFetchNetRecordProgressState, type FetchNetRecordProgressState } from './netImportStages'

/** The phase the maimai NET import is in, for the report of a failure */
export type NetImportStep = 'start' | 'server_import' | 'fetch' | 'normalize' | 'save' | 'finish'

/**
 * How far the request of a request step got:
 * - `connect`: no answer from the route at all (no HTTP status, no stream event);
 * - `response`: the route answered with an error status before any stream (a `CloudImportHttpError`, an `ORPCError`);
 * - `stream`: the route answered and sent at least one stream event, then the import failed.
 */
export type NetImportFetchPhase = 'connect' | 'response' | 'stream'

/** The route each request step calls (a name, never a URL, query or body) */
export type NetImportFetchTarget = 'fetch-net-records' | 'cloud-import'

const FETCH_TARGETS: Partial<Record<NetImportStep, NetImportFetchTarget>> = {
  fetch: 'fetch-net-records',
  server_import: 'cloud-import',
}

/**
 * The last stream step a request saw, from a fixed list (never upstream text): a progress state of the NET fetch
 * (`FetchNetRecordProgressState`, `ready` when the route opened the stream), the final frame (`data` for
 * fetch-net-records, `done` for the cloud import, `error` for both), `unknown_state` for a progress state this build
 * does not know, and `none` before the first one. Only frames the route sent count, never the cloud repository's own
 * stages (`waiting`, `pulling`).
 */
export type NetImportStreamStep = FetchNetRecordProgressState | 'done' | 'data' | 'error' | 'unknown_state' | 'none'

const FINAL_FRAMES = new Set<string>(['done', 'data', 'error'])

/** A stream step name as received, mapped to the fixed list */
export function streamStepOf(name: string): NetImportStreamStep {
  if (isFetchNetRecordProgressState(name)) return name
  if (FINAL_FRAMES.has(name)) return name as NetImportStreamStep
  return 'unknown_state'
}

/**
 * How far one request's stream got: how many stream events (progress, data, error) arrived, the last one's step, and
 * when the request was sent. Records arrive in one final message, so a stream that breaks has received none of them;
 * the event count and the last step say how far the server got instead.
 */
export class NetImportStreamProgress {
  eventsReceived = 0
  lastStep: NetImportStreamStep = 'none'
  readonly startedAt: number

  constructor(now: number = performance.now()) {
    this.startedAt = now
  }

  /** A stream event arrived (the stream's opening counts as `ready`) */
  record(step: NetImportStreamStep) {
    this.eventsReceived += 1
    this.lastStep = step
  }

  /** The progress fields of the failure events: counts, a fixed step name and milliseconds, nothing else */
  fields(now: number = performance.now()): NetImportStreamFields {
    return {
      stream_events_received: this.eventsReceived,
      stream_last_step: this.lastStep,
      elapsed_ms: Math.max(0, Math.round(now - this.startedAt)),
    }
  }
}

export interface NetImportStreamFields {
  /** Stream events received before the failure, the stream's opening (`ready`) included */
  stream_events_received: number
  stream_last_step: NetImportStreamStep
  /** Milliseconds from sending the request to the failure */
  elapsed_ms: number
}

/**
 * The one classification of a maimai NET import failure that both the Sentry event and PostHog's
 * `rating_import_failed` read, so they never disagree on what happened.
 */
export interface NetImportFailure extends Partial<ImportErrorKind> {
  /** `rating_import_failed`'s `error_code`, and the Sentry tag of the same name */
  error_code: string
  /** A request that got no HTTP answer, or whose stream broke: the connection, not the import, failed */
  network_failure: boolean
  fetch_target?: NetImportFetchTarget
  fetch_phase?: NetImportFetchPhase
}

/** An error that is the route's answer: it sent a status, so the request reached it */
const isAnswer = (error: unknown) => error instanceof CloudImportHttpError || error instanceof ORPCError

/**
 * Classifies a failure of the maimai NET import. `progress` is the stream progress of the request step's last request;
 * it decides `connect` against `stream`.
 *
 * A `TypeError` in a request step (`fetch` or `server_import`) is a network failure, `error_code: network_error`: the
 * browser's fetch rejected (Chrome's `Failed to fetch`, Safari's `Load failed`) or the stream broke while it was read
 * (the cloud import's transport says `The import stream closed early` with a TypeError too). A non-OK answer is a
 * `CloudImportHttpError` or an `ORPCError`, a route's own error a `NetImportError` and a message the page cannot read
 * a `RouteMessageError`, so none of them is one.
 */
export function classifyNetImportFailure(
  error: unknown,
  step: NetImportStep,
  progress: Pick<NetImportStreamProgress, 'eventsReceived'> | null,
): NetImportFailure {
  const fetchTarget = FETCH_TARGETS[step]
  const location =
    fetchTarget === undefined
      ? {}
      : {
          fetch_target: fetchTarget,
          fetch_phase: isAnswer(error)
            ? ('response' as const)
            : (progress?.eventsReceived ?? 0) > 0
              ? ('stream' as const)
              : ('connect' as const),
        }
  if (error instanceof NetImportError) {
    return { error_code: error.code.toLowerCase(), network_failure: false, ...location }
  }
  const networkFailure = fetchTarget !== undefined && error instanceof TypeError
  return {
    error_code: networkFailure ? 'network_error' : 'unknown',
    network_failure: networkFailure,
    ...importErrorKindOf(error),
    ...location,
  }
}
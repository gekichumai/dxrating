import { Cause, Effect, Data, Exit } from 'effect'
import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { AuthParams, StateUpdateCallback } from '../../../lib/functions/client'
import { reportFailure, Sentry } from '../../../lib/functions/sentry'
import { holdCredentials, scrubString } from '../../../lib/credential-hygiene'
import { detectRequestLocale } from '../../../lib/auth-locale'
import { runApp } from '../../../runtime'
import { NetImportFailure } from './answer'
import { runNetImport } from './run'

export class NetStreamError extends Data.TaggedError('NetStreamError')<{
  readonly operation: string
  readonly cause: unknown
}> {
  get message() {
    return this.cause instanceof Error ? this.cause.message : this.operation + ' failed'
  }
}

const reportError = (error: unknown, region: string, streaming: boolean) => {
  // the NET failure itself, so Sentry's classification sees its code and step
  const reported = error instanceof NetImportFailure ? error.cause : error
  if (!(reported instanceof Error)) return
  reportFailure(reported, {
    contexts: {
      function: { name: streaming ? 'fetchNetRecords_v1' : 'fetchNetRecords_v0' },
      parameters: { region },
      endpoint: { name: streaming ? 'MaimaiNET (SSE)' : 'MaimaiNET' },
    },
    tags: { 'net.region': region },
  })
}

/**
 * The SSE `error` event: the answer of a maimai NET failure (answer.ts), else `UNKNOWN_ERROR`. maimai NET not
 * answering at all is `UNKNOWN_ERROR` here too, the code the web's import knows it by.
 */
const sseErrorOf = (error: unknown) =>
  error instanceof NetImportFailure
    ? {
        ...error.answer.data,
        code: error.answer.data.code === 'NET_UNREACHABLE' ? 'UNKNOWN_ERROR' : error.answer.data.code,
        error: error.answer.message,
      }
    : { code: 'UNKNOWN_ERROR', error: error instanceof Error ? scrubString(error.message) : 'internal server error' }

export const v0Handler = (c: Context) => {
  const region = c.get('region') as 'jp' | 'intl'
  const program = runNetImport(
    region,
    c.get('authParams'),
    { kind: 'records', route: 'json' },
    { locale: detectRequestLocale(c.req.raw.headers) },
  ).pipe(
    Effect.map(({ recentRecords, musicRecords, playerProfile }) =>
      c.json({ recentRecords, musicRecords, ...(playerProfile ? { playerProfile } : {}) }),
    ),
    Effect.tapError((error) => Effect.sync(() => reportError(error, region, false))),
    // maimai NET's failure is an answer with its own status (answer.ts), not a 500
    Effect.catchTag('NetImportFailure', ({ answer }) =>
      Effect.sync(() =>
        c.json(
          { error: answer.message, ...answer.data },
          answer.status,
          answer.data.retryAfterSeconds === undefined ? {} : { 'Retry-After': String(answer.data.retryAfterSeconds) },
        ),
      ),
    ),
  )
  return Sentry.startSpan({ name: 'fetchNetRecords_v0', op: 'function' }, () =>
    runApp(program, { signal: c.req.raw.signal }),
  )
}

export const v1Handler = (c: Context) => {
  const region = c.get('region') as 'jp' | 'intl'
  return streamSSE(c, async (stream) => {
    // the credentials are filtered from telemetry while the stream runs (design §7.2)
    const authParams = c.get('authParams') as AuthParams
    const releaseCredentials = holdCredentials([authParams.id, authParams.password])
    const disconnected = new AbortController()
    stream.onAbort(() => disconnected.abort())
    const signal = AbortSignal.any([c.req.raw.signal, disconnected.signal])
    const onProgress: StateUpdateCallback = (state) => {
      Sentry.addBreadcrumb({
        message: `Progress update: ${state}`,
        category: 'progress',
        data: { state, region },
        level: 'info',
      })
      return stream.writeSSE({ event: 'progress', data: JSON.stringify({ state }) })
    }
    let interrupted = false
    const program = Effect.gen(function* () {
      const { recentRecords, musicRecords, playerProfile } = yield* runNetImport(
        region,
        authParams,
        { kind: 'records', route: 'sse' },
        { locale: detectRequestLocale(c.req.raw.headers), onProgress },
      )
      yield* Effect.tryPromise({
        try: () => stream.writeSSE({ event: 'progress', data: JSON.stringify({ state: 'concluded' }) }),
        catch: (cause) => new NetStreamError({ operation: 'write NET import completion', cause }),
      })
      yield* Effect.tryPromise({
        try: () =>
          stream.writeSSE({
            event: 'data',
            data: JSON.stringify({
              recent: recentRecords,
              music: musicRecords,
              ...(playerProfile ? { playerProfile } : {}),
            }),
          }),
        catch: (cause) => new NetStreamError({ operation: 'write NET import records', cause }),
      })
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          yield* Effect.sync(() => reportError(error, region, true))
          yield* Effect.tryPromise({
            try: () => stream.writeSSE({ event: 'error', data: JSON.stringify(sseErrorOf(error)) }),
            catch: (cause) => new NetStreamError({ operation: 'write NET import error', cause }),
          })
        }),
      ),
    )
    const observedProgram = program.pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          interrupted = Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
        }),
      ),
    )
    try {
      await Sentry.startSpan({ name: 'fetchNetRecords_v1', op: 'function' }, () => runApp(observedProgram, { signal }))
    } catch (error) {
      if (!signal.aborted && !interrupted) {
        throw error
      }
    } finally {
      releaseCredentials()
    }
  })
}
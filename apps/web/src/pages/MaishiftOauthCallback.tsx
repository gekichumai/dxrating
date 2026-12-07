import { useNavigate } from '@tanstack/react-router'
import { Button, CircularProgress } from '@mui/material'
import { ORPCError } from '@orpc/client'
import { type FC, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import IconCheck from '~icons/material-symbols/check-circle-outline'
import IconError from '~icons/material-symbols/error-outline'
import { apiClient } from '@/lib/orpc'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'

type Outcome =
  | { status: 'booting' }
  | { status: 'pending'; code: string; state: string }
  | { status: 'success' }
  | { status: 'error'; code: string }

function readOutcome(search: string): Outcome {
  const params = new URLSearchParams(search)
  const code = params.get('code')
  const state = params.get('state')
  if (code && state) return { status: 'pending', code, state }
  if (params.get('status') === 'success') return { status: 'success' }
  return { status: 'error', code: params.get('error') || 'missing_params' }
}

function completionErrorCode(error: unknown): string {
  if (error instanceof ORPCError) {
    const reason = (error.data as { reason?: unknown } | undefined)?.reason
    if (reason === 'session_mismatch' || reason === 'not_signed_in' || reason === 'invalid_state') {
      return reason
    }
  }
  return 'exchange_failed'
}

const REDIRECT_DELAY_MS = 2000

function callbackErrorMessage(code: string, locale: ReturnType<typeof useLocale>): string {
  switch (code) {
    case 'access_denied':
      return m.ratingCalculator_io_import_maishift_callback_errors_accessDenied({}, { locale })
    case 'missing_params':
      return m.ratingCalculator_io_import_maishift_callback_errors_missingParams({}, { locale })
    case 'session_mismatch':
      return m.ratingCalculator_io_import_maishift_callback_errors_sessionMismatch({}, { locale })
    case 'not_signed_in':
      return m.ratingCalculator_io_import_maishift_callback_errors_notSignedIn({}, { locale })
    case 'invalid_state':
      return m.ratingCalculator_io_import_maishift_callback_errors_invalidState({}, { locale })
    case 'exchange_failed':
      return m.ratingCalculator_io_import_maishift_callback_errors_exchangeFailed({}, { locale })
    default:
      return m.ratingCalculator_io_import_maishift_callback_errors_unknown({ error: code }, { locale })
  }
}

export const MaishiftOauthCallback: FC = () => {
  const locale = useLocale()
  const navigate = useNavigate()
  // Server-rendered and hydrated deterministically before reading window.location.search on mount.
  const [outcome, setOutcome] = useState<Outcome>({ status: 'booting' })
  const startedState = useRef<string | null>(null)

  useEffect(() => {
    const initial = readOutcome(window.location.search)
    if (initial.status !== 'pending') {
      setOutcome(initial)
      return
    }
    if (startedState.current === initial.state) return
    startedState.current = initial.state
    setOutcome(initial)
    window.history.replaceState(window.history.state, '', window.location.pathname)
    apiClient.maishift
      .complete({ code: initial.code, state: initial.state })
      .then(() => setOutcome({ status: 'success' }))
      .catch((error: unknown) => setOutcome({ status: 'error', code: completionErrorCode(error) }))
  }, [])

  useEffect(() => {
    if (outcome.status !== 'success') return
    const timer = setTimeout(() => {
      toast.success(m.ratingCalculator_io_import_maishift_callback_success({}, { locale }), {
        id: 'maishift-connected',
      })
      navigate({ to: '/rating' }).catch(() => undefined)
    }, REDIRECT_DELAY_MS)
    return () => clearTimeout(timer)
  }, [locale, outcome.status, navigate])

  const isLoading = outcome.status === 'booting' || outcome.status === 'pending'

  return (
    <div className="flex min-h-[50vh] items-center justify-center px-4 py-8">
      <section
        aria-labelledby="maishift-callback-title"
        className="glass flex w-full max-w-md flex-col items-center gap-3 p-6 text-center sm:p-8"
      >
        {isLoading ? (
          <>
            <CircularProgress aria-hidden="true" size={40} />
            <h1 id="maishift-callback-title" className="m-0 text-xl font-semibold leading-snug text-fg-1 text-balance">
              {m.ratingCalculator_io_import_maishift_callback_connecting({}, { locale })}
            </h1>
          </>
        ) : outcome.status === 'success' ? (
          <>
            <IconCheck aria-hidden="true" className="size-12 text-status-positive" />
            <h1 id="maishift-callback-title" className="m-0 text-xl font-semibold leading-snug text-fg-1 text-balance">
              {m.ratingCalculator_io_import_maishift_callback_successTitle({}, { locale })}
            </h1>
            <p className="m-0 text-sm leading-normal text-fg-2">
              {m.ratingCalculator_io_import_maishift_callback_redirecting({}, { locale })}
            </p>
          </>
        ) : (
          <>
            <IconError aria-hidden="true" className="size-12 text-danger" />
            <h1 id="maishift-callback-title" className="m-0 text-xl font-semibold leading-snug text-fg-1 text-balance">
              {m.ratingCalculator_io_import_maishift_title({}, { locale })}
            </h1>
            <p className="m-0 text-base leading-normal text-fg-2 text-pretty">
              {callbackErrorMessage(outcome.code, locale)}
            </p>
          </>
        )}
        <div className="mt-2">
          <Button
            variant={outcome.status === 'error' ? 'contained' : 'text'}
            disabled={isLoading}
            onClick={() => {
              navigate({ to: '/rating' }).catch(() => undefined)
            }}
          >
            {m.ratingCalculator_io_import_maishift_callback_back({}, { locale })}
          </Button>
        </div>
      </section>
    </div>
  )
}
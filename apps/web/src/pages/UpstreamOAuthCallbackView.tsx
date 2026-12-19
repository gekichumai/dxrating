import { useNavigate } from '@tanstack/react-router'
import { Button, CircularProgress } from '@mui/material'
import { ORPCError } from '@orpc/client'
import { type FC, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import IconCheck from '~icons/material-symbols/check-circle-outline'
import IconError from '~icons/material-symbols/error-outline'
import { useLocale } from '@/i18n/LocaleProvider'
import type { Locale } from '@/paraglide/runtime'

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

export interface UpstreamOAuthCallbackMessages {
  title: (locale: Locale) => string
  connecting: (locale: Locale) => string
  successTitle: (locale: Locale) => string
  redirecting: (locale: Locale) => string
  successToast: (locale: Locale) => string
  back: (locale: Locale) => string
  errorMessage: (code: string, locale: Locale) => string
}

export const UpstreamOAuthCallbackView: FC<{
  titleId: string
  toastId: string
  complete: (input: { code: string; state: string }) => Promise<unknown>
  messages: UpstreamOAuthCallbackMessages
}> = ({ titleId, toastId, complete, messages }) => {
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
    complete({ code: initial.code, state: initial.state })
      .then(() => setOutcome({ status: 'success' }))
      .catch((error: unknown) => setOutcome({ status: 'error', code: completionErrorCode(error) }))
  }, [complete])

  useEffect(() => {
    if (outcome.status !== 'success') return
    const timer = setTimeout(() => {
      toast.success(messages.successToast(locale), { id: toastId })
      navigate({ to: '/rating' }).catch(() => undefined)
    }, REDIRECT_DELAY_MS)
    return () => clearTimeout(timer)
  }, [locale, messages, navigate, outcome.status, toastId])

  const isLoading = outcome.status === 'booting' || outcome.status === 'pending'

  return (
    <div className="flex min-h-[50vh] items-center justify-center px-4 py-8">
      <section
        aria-labelledby={titleId}
        className="glass flex w-full max-w-md flex-col items-center gap-3 p-6 text-center sm:p-8"
      >
        {isLoading ? (
          <>
            <CircularProgress aria-hidden="true" size={40} />
            <h1 id={titleId} className="m-0 text-xl font-semibold leading-snug text-fg-1 text-balance">
              {messages.connecting(locale)}
            </h1>
          </>
        ) : outcome.status === 'success' ? (
          <>
            <IconCheck aria-hidden="true" className="size-12 text-status-positive" />
            <h1 id={titleId} className="m-0 text-xl font-semibold leading-snug text-fg-1 text-balance">
              {messages.successTitle(locale)}
            </h1>
            <p className="m-0 text-sm leading-normal text-fg-2">{messages.redirecting(locale)}</p>
          </>
        ) : (
          <>
            <IconError aria-hidden="true" className="size-12 text-danger" />
            <h1 id={titleId} className="m-0 text-xl font-semibold leading-snug text-fg-1 text-balance">
              {messages.title(locale)}
            </h1>
            <p className="m-0 text-base leading-normal text-fg-2 text-pretty">
              {messages.errorMessage(outcome.code, locale)}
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
            {messages.back(locale)}
          </Button>
        </div>
      </section>
    </div>
  )
}
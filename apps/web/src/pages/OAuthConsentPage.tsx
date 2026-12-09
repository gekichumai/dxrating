import { Alert, Button, Checkbox, Chip, CircularProgress, FormControlLabel, MenuItem, TextField } from '@mui/material'
import { useQuery } from '@tanstack/react-query'
import { type FC, useId, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import IconMdiShieldCheck from '~icons/mdi/shield-check-outline'
import IconMdiOpenInNew from '~icons/mdi/open-in-new'
import { LoginForm } from '@/components/auth/LoginForm'
import { InternalLink } from '@/components/global/InternalLink'
import { useSettledSession } from '@/hooks/useSettledSession'
import { useLocale } from '@/i18n/LocaleProvider'
import { requestQuery } from '@/lib/query'
import { asyncHandler } from '@/lib/rejections'
import { knownServerValue, type OAuthAuthorizePreviewDTO, type SaveDTO } from '@/lib/serverTypes'
import { m } from '@/paraglide/messages'
import { formatErrorMessage } from '@/utils/formatErrorMessage'

type AgentScope = 'scores:read' | 'imports:trigger' | 'scores:write'

export interface OAuthAuthorizeQuery {
  clientId: string
  redirectUri: string
  responseType: string
  scope?: string
  codeChallenge: string
  codeChallengeMethod: string
  state?: string
  resource?: string
}

export function parseOAuthAuthorizeQuery(search: string): OAuthAuthorizeQuery | null {
  const params = new URLSearchParams(search)
  const clientId = params.get('client_id')?.trim() ?? ''
  const redirectUri = params.get('redirect_uri')?.trim() ?? ''
  const responseType = params.get('response_type')?.trim() ?? ''
  const codeChallenge = params.get('code_challenge')?.trim() ?? ''
  const codeChallengeMethod = params.get('code_challenge_method')?.trim() ?? ''
  if (!clientId || !redirectUri || !responseType || !codeChallenge || !codeChallengeMethod) {
    return null
  }
  const scope = params.get('scope')?.trim() || undefined
  const state = params.get('state') ?? undefined
  const resource = params.get('resource')?.trim() || undefined
  return {
    clientId,
    redirectUri,
    responseType,
    scope,
    codeChallenge,
    codeChallengeMethod,
    state,
    resource,
  }
}

function safeExternalClientUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

const ConsentDecisionForm: FC<{
  userId: string
  userEmail: string
  query: OAuthAuthorizeQuery
  preview: OAuthAuthorizePreviewDTO
  saves: readonly SaveDTO[]
  onRedirect: (url: string) => void
}> = ({ userId, userEmail, query, preview, saves, onRedirect }) => {
  const locale = useLocale()
  const titleId = useId()
  const permittedSet = useMemo(() => new Set(preview.allowedScopes.map(String)), [preview.allowedScopes])
  const requestedSet = useMemo(() => new Set(preview.requestedScopes.map(String)), [preview.requestedScopes])
  const [readScope, setReadScope] = useState(() => permittedSet.has('scores:read') && requestedSet.has('scores:read'))
  const [importScope, setImportScope] = useState(
    () => permittedSet.has('imports:trigger') && requestedSet.has('imports:trigger'),
  )
  // scores:write is ALWAYS unchecked by default so the user must explicitly opt in.
  const [writeScope, setWriteScope] = useState(false)
  const [pinnedSaveId, setPinnedSaveId] = useState('')
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null)
  const activeRequestRef = useRef<symbol | null>(null)

  const selectedScopes = useMemo(() => {
    const scopes: AgentScope[] = []
    if (permittedSet.has('scores:read') && readScope) scopes.push('scores:read')
    if (permittedSet.has('imports:trigger') && importScope) scopes.push('imports:trigger')
    if (permittedSet.has('scores:write') && writeScope) scopes.push('scores:write')
    return scopes
  }, [permittedSet, readScope, importScope, writeScope])

  const scopeChoices = useMemo(
    () =>
      (
        [
          {
            scope: 'scores:read' as const,
            label: m.oauth_authorize_scopeRead({}, { locale }),
            help: m.oauth_authorize_scopeReadHelp({}, { locale }),
            checked: readScope,
            onChange: setReadScope,
          },
          {
            scope: 'imports:trigger' as const,
            label: m.oauth_authorize_scopeImport({}, { locale }),
            help: m.oauth_authorize_scopeImportHelp({}, { locale }),
            checked: importScope,
            onChange: setImportScope,
          },
          {
            scope: 'scores:write' as const,
            label: m.oauth_authorize_scopeWrite({}, { locale }),
            help: m.oauth_authorize_scopeWriteHelp({}, { locale }),
            checked: writeScope,
            onChange: setWriteScope,
          },
        ] as const
      ).filter((item) => permittedSet.has(item.scope)),
    [locale, permittedSet, readScope, importScope, writeScope],
  )

  const registrationBadge =
    knownServerValue(
      {
        dcr: m.oauth_authorize_badgeDcr({}, { locale }),
        allowlisted: m.oauth_authorize_badgeAllowlisted({}, { locale }),
      },
      preview.client.registrationType,
    ) ?? m.oauth_authorize_badgeUnknown({}, { locale })

  const registrationColor = knownServerValue(
    {
      dcr: 'default' as const,
      allowlisted: 'success' as const,
    },
    preview.client.registrationType,
  )

  const clientWebsite = safeExternalClientUrl(preview.client.clientUri)

  const submitDecision = async (decision: 'approve' | 'deny') => {
    if (submitting) return
    if (decision === 'approve' && selectedScopes.length === 0) return
    const token = Symbol()
    activeRequestRef.current = token
    setSubmitting(decision)
    try {
      const { privateApiClientFor } = await import('@/lib/privateApi')
      const result = await privateApiClientFor(userId).oauth.authorizeDecision({
        clientId: query.clientId,
        redirectUri: query.redirectUri,
        responseType: 'code',
        codeChallenge: query.codeChallenge,
        codeChallengeMethod: 'S256',
        state: query.state,
        resource: query.resource,
        decision,
        scopes: decision === 'approve' ? selectedScopes : [],
        pinnedSaveId: decision === 'approve' ? pinnedSaveId || null : null,
      })
      if (activeRequestRef.current !== token) return
      onRedirect(result.redirectUrl)
    } catch (e: unknown) {
      if (activeRequestRef.current !== token) return
      toast.error(m.oauth_authorize_error({ error: formatErrorMessage(e) }, { locale }))
      setSubmitting(null)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2 text-fg-2">
          <IconMdiShieldCheck className="text-xl text-accent-strong shrink-0" aria-hidden="true" />
          <span className="text-xs font-medium text-fg-2">
            {m.oauth_authorize_signedInAs({ email: userEmail }, { locale })}
          </span>
        </div>
        <h1 id={titleId} className="m-0 text-xl font-semibold leading-snug text-fg-1 text-balance">
          {m.oauth_authorize_title({ clientName: preview.client.clientName }, { locale })}
        </h1>
      </div>

      <div className="glass-inset flex flex-col gap-2.5 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-fg-1">{preview.client.clientName}</span>
          <Chip
            label={registrationBadge}
            size="small"
            color={registrationColor ?? 'default'}
            variant="outlined"
            className="!h-5 !text-xs"
          />
        </div>
        {clientWebsite && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-fg-2">
            <span className="font-semibold">{m.oauth_authorize_websiteLabel({}, { locale })}:</span>
            <a
              href={clientWebsite}
              target="_blank"
              rel="noopener noreferrer"
              className="link inline-flex items-center gap-1 font-mono [overflow-wrap:anywhere]"
            >
              {clientWebsite}
              <IconMdiOpenInNew className="size-3.5 shrink-0" aria-hidden="true" />
            </a>
          </div>
        )}
        <div className="flex flex-col gap-0.5 text-xs text-fg-2">
          <span className="font-semibold">{m.oauth_authorize_redirectLabel({}, { locale })}:</span>
          <span className="font-semibold text-fg-1" translate="no">
            {preview.client.redirectOrigin}
          </span>
          <code className="font-mono text-[0.75rem] text-fg-3 [overflow-wrap:anywhere]" translate="no">
            {preview.client.redirectUri}
          </code>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-xs font-semibold text-fg-2">{m.oauth_authorize_scopesLabel({}, { locale })}</span>
        <div className="flex flex-col gap-1.5">
          {scopeChoices.map(({ scope, label, help, checked, onChange }) => {
            const isRequested = requestedSet.has(scope)
            return (
              <FormControlLabel
                key={scope}
                control={<Checkbox size="small" checked={checked} onChange={(e) => onChange(e.target.checked)} />}
                label={
                  <span className="flex flex-col">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-mono font-semibold text-fg-1" translate="no">
                        {label}
                      </span>
                      <Chip
                        label={
                          isRequested
                            ? m.oauth_authorize_scopeRequested({}, { locale })
                            : m.oauth_authorize_scopeOptional({}, { locale })
                        }
                        size="small"
                        variant="outlined"
                        className="!h-4 !text-[0.65rem]"
                      />
                    </span>
                    <span className="text-xs text-fg-2">{help}</span>
                  </span>
                }
                className="!items-start"
              />
            )
          })}
        </div>
        <p className="m-0 text-xs text-fg-3 leading-normal">{m.oauth_authorize_destructiveBanNote({}, { locale })}</p>
      </div>

      <TextField
        select
        label={m.oauth_authorize_pinnedSaveLabel({}, { locale })}
        value={pinnedSaveId}
        onChange={(e) => setPinnedSaveId(e.target.value)}
        size="small"
        fullWidth
      >
        <MenuItem value="">{m.oauth_authorize_allSaves({}, { locale })}</MenuItem>
        {saves.map((save) => (
          <MenuItem key={save.id} value={save.id}>
            {save.name} ({String(save.region).toUpperCase()})
          </MenuItem>
        ))}
      </TextField>

      {!preview.cloudSaveEnabled && <Alert severity="info">{m.oauth_authorize_cloudSaveNote({}, { locale })}</Alert>}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <Button
          variant="outlined"
          color="inherit"
          disabled={submitting !== null}
          onClick={asyncHandler(() => submitDecision('deny'))}
        >
          {submitting === 'deny' ? m.oauth_authorize_denying({}, { locale }) : m.oauth_authorize_deny({}, { locale })}
        </Button>
        <Button
          variant="contained"
          disableElevation
          disabled={submitting !== null || selectedScopes.length === 0}
          onClick={asyncHandler(() => submitDecision('approve'))}
        >
          {submitting === 'approve'
            ? m.oauth_authorize_approving({}, { locale })
            : m.oauth_authorize_approve({}, { locale })}
        </Button>
      </div>
    </div>
  )
}

export const OAuthConsentPage: FC<{
  search?: string
  onRedirect?: (url: string) => void
}> = ({ search, onRedirect = (url) => window.location.assign(url) }) => {
  const locale = useLocale()
  const [resolvedSearch] = useState(() => search ?? (typeof window !== 'undefined' ? window.location.search : ''))
  const query = useMemo(() => parseOAuthAuthorizeQuery(resolvedSearch), [resolvedSearch])
  const { data: sessionData, isPending: sessionPending } = useSettledSession()
  const userId = sessionData?.user.id

  const previewQuery = useQuery({
    ...requestQuery('oauthAuthorizePreview', { user: userId ?? null, query }, async () => {
      if (!userId || !query) {
        throw new Error('Missing user or authorization query')
      }
      const { privateApiClientFor } = await import('@/lib/privateApi')
      return privateApiClientFor(userId).oauth.authorizePreview({
        clientId: query.clientId,
        redirectUri: query.redirectUri,
        responseType: query.responseType,
        scope: query.scope,
        codeChallenge: query.codeChallenge,
        codeChallengeMethod: query.codeChallengeMethod,
        state: query.state,
        resource: query.resource,
      })
    }),
    enabled: Boolean(userId && query),
    retry: false,
  })

  const savesQuery = useQuery({
    ...requestQuery('oauthAuthorizeSaves', { user: userId ?? null }, async () => {
      if (!userId) return [] as SaveDTO[]
      try {
        const { privateApiClientFor } = await import('@/lib/privateApi')
        const res = await privateApiClientFor(userId).cloudSave.saves.list()
        return res.saves
      } catch {
        return [] as SaveDTO[]
      }
    }),
    enabled: Boolean(userId && previewQuery.isSuccess),
  })

  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-xl items-center justify-center px-4 py-8">
      <section className="glass w-full p-5 sm:p-8" aria-label={m.oauth_authorize_pageTitle({}, { locale })}>
        {!query ? (
          <div className="flex flex-col gap-4">
            <h1 className="m-0 text-xl font-semibold text-fg-1">{m.oauth_authorize_invalidTitle({}, { locale })}</h1>
            <Alert severity="error">{m.oauth_authorize_invalidParams({}, { locale })}</Alert>
            <div>
              <InternalLink href="/" className="link text-sm font-semibold">
                {m.oauth_authorize_backHome({}, { locale })}
              </InternalLink>
            </div>
          </div>
        ) : sessionPending ? (
          <div className="flex min-h-48 flex-col items-center justify-center gap-3" aria-busy="true">
            <CircularProgress size="2rem" aria-label={m.oauth_authorize_loading({}, { locale })} />
          </div>
        ) : !sessionData?.session || !userId ? (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1">
              <h1 className="m-0 text-xl font-semibold leading-snug text-fg-1 text-balance">
                {m.oauth_authorize_signInTitle({}, { locale })}
              </h1>
              <p className="m-0 text-sm leading-normal text-fg-2 text-pretty">
                {m.oauth_authorize_signInDescription({}, { locale })}
              </p>
            </div>
            <LoginForm idPrefix="oauth-authorize" hideTitleFromMd />
          </div>
        ) : previewQuery.isPending ? (
          <div className="flex min-h-48 flex-col items-center justify-center gap-3" aria-busy="true">
            <CircularProgress size="2rem" aria-label={m.oauth_authorize_loading({}, { locale })} />
            <span className="text-sm text-fg-2">{m.oauth_authorize_loading({}, { locale })}</span>
          </div>
        ) : previewQuery.isError || !previewQuery.data ? (
          <div className="flex flex-col gap-4">
            <h1 className="m-0 text-xl font-semibold text-fg-1">{m.oauth_authorize_invalidTitle({}, { locale })}</h1>
            <Alert severity="error">{formatErrorMessage(previewQuery.error)}</Alert>
            <div>
              <InternalLink href="/" className="link text-sm font-semibold">
                {m.oauth_authorize_backHome({}, { locale })}
              </InternalLink>
            </div>
          </div>
        ) : (
          <ConsentDecisionForm
            key={`${userId}:${query.clientId}:${query.redirectUri}:${query.codeChallenge}`}
            userId={userId}
            userEmail={sessionData.user.email}
            query={query}
            preview={previewQuery.data}
            saves={savesQuery.data ?? []}
            onRedirect={onRedirect}
          />
        )}
      </section>
    </div>
  )
}
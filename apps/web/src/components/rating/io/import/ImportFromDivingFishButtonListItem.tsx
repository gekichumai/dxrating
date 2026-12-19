import { useSongCatalogLoader } from '@/catalog/CatalogContext'
import { importFailureMessage } from '@/components/cloud-save/importFailureMessage'
import { ImportRegionSupportTag } from '@/components/rating/io/import/ImportRegionSupportTag'
import { useAuth } from '@/hooks/useAuth'
import { useLocale } from '@/i18n/LocaleProvider'
import { apiClient } from '@/lib/orpc'
import { asyncHandler } from '@/lib/rejections'
import type { ImportJobDTO } from '@/lib/serverTypes'
import { ServerImportFailedError } from '@/models/scores/cloudImports'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import { useScoreRepository } from '@/models/scores/useScoreRepository'
import { m } from '@/paraglide/messages'
import { formatErrorMessage } from '@/utils/formatErrorMessage'
import { usePersisted } from '@/utils/persisted'
import type { SongCatalog } from '@gekichumai/maimai-domain'
import {
  Alert,
  AlertTitle,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  ListItemIcon,
  ListItemText,
  MenuItem,
  TextField,
} from '@mui/material'
import { type FC, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { WebHaptics } from 'web-haptics'
import CarbonFish from '~icons/carbon/fish'
import {
  impossibleScoreCount,
  impossibleScoresNotice,
  jobImpossibleScoreCount,
  maskedRowsNotice,
  summarizeImportJob,
} from './cloudImport'
import {
  divingFishOAuthErrorMessage,
  type DivingFishProfile,
  importFromDivingFish,
  isDivingFishOAuthNotConfiguredError,
  storedDivingFishProfile,
} from './divingFishImport'
import { forgetProberSource, isDivingFishReconnectError } from './proberAutoRefresh'

const haptics = new WebHaptics()

type OAuthStatus = {
  connected: boolean
  username: string | null
  oauthConfigured: boolean
}

type StatusState = { kind: 'signed-out' } | { kind: 'loading' } | { kind: 'ready'; status: OAuthStatus }

type DivingFishImportMessages = {
  loading: string
  success: (count: number) => string
  /** The impossible scores (meta#82) a local import left out, or `null` for none */
  impossible: (count: number) => string | null
  /** A cloud save: what the server's job changed */
  serverSuccess: (job: ImportJobDTO) => string
  /** A cloud save: the failed job's code in words */
  serverError?: (code: string) => string
  error: (error: unknown) => string
  cancelled: string
}

const fetchDivingFish = async (
  catalog: SongCatalog,
  divingFishProfile: DivingFishProfile | null,
  repository: WebScoreRepository,
  messages: DivingFishImportMessages,
  userId?: string | null,
) => {
  const toastId = toast.loading(messages.loading)
  try {
    const outcome = await importFromDivingFish(catalog, divingFishProfile, repository, {
      trigger: 'manual',
      userId,
    })
    if (outcome.path === 'server') {
      haptics.trigger('success')
      toast.success(messages.serverSuccess(outcome.job), { id: toastId })
      return true
    }
    if (!outcome.applied) {
      toast(messages.cancelled, { id: toastId })
      return false
    }
    haptics.trigger('success')
    toast.success(messages.success(outcome.count), {
      id: toastId,
    })
    const impossible = messages.impossible(impossibleScoreCount(outcome.warnings))
    if (impossible) toast(impossible)
    return true
  } catch (error) {
    console.error('There was a problem with the fetch operation:', error)
    const message =
      error instanceof ServerImportFailedError
        ? (messages.serverError?.(error.code) ?? messages.error(error))
        : messages.error(error)
    toast.error(message, {
      id: toastId,
    })
    throw error
  }
}

export const ImportDivingFishDialogContent: FC<{
  onClose: () => void
  userId: string | null
  isAuthenticated: boolean
  openLoginDialog: () => void
  statusState: StatusState
  onStatusChange: (next: StatusState) => void
}> = ({ onClose, userId, isAuthenticated, openLoginDialog, statusState, onStatusChange }) => {
  const loadCatalog = useSongCatalogLoader()
  const repository = useScoreRepository()
  const [busy, setBusy] = useState<'public' | 'connect' | 'oauth' | 'disconnect' | null>(null)
  const locale = useLocale()
  const [divingFishConfig, setDivingFishConfig] = usePersisted(storedDivingFishProfile)

  const invalidReason = useMemo(() => {
    if (!divingFishConfig) return 'missing' as const
    if (!divingFishConfig.username && !divingFishConfig.qq) return 'missing' as const
    if (divingFishConfig.username && divingFishConfig.qq) return 'excessive' as const
    return null
  }, [divingFishConfig])

  const buildMessages = (): DivingFishImportMessages => ({
    loading: m.ratingCalculator_io_import_divingFish_loading({}, { locale }),
    success: (count) => m.ratingCalculator_io_import_divingFish_success({ count }, { locale }),
    impossible: (count) => impossibleScoresNotice(count, locale),
    serverSuccess: (job) =>
      [
        m.ratingCalculator_cloudSave_import_success(
          {
            source: 'Diving-Fish',
            summary: summarizeImportJob(job, locale),
          },
          { locale },
        ),
        maskedRowsNotice(job, locale),
        impossibleScoresNotice(jobImpossibleScoreCount(job), locale),
      ]
        .filter(Boolean)
        .join(' '),
    serverError: (code) => importFailureMessage(code, locale),
    error: (error) =>
      divingFishOAuthErrorMessage(error, locale) ??
      m.ratingCalculator_io_import_divingFish_error({ error: String(formatErrorMessage(error)) }, { locale }),
    cancelled: m.ratingCalculator_io_import_review_cancelled({}, { locale }),
  })

  const handleConnect = async () => {
    setBusy('connect')
    try {
      const result = await apiClient.divingFish.authorize()
      window.location.href = result.url
    } catch (error) {
      if (isDivingFishOAuthNotConfiguredError(error)) {
        toast.error(m.ratingCalculator_io_import_divingFish_oauthNotConfigured({}, { locale }))
      } else {
        toast.error(
          m.ratingCalculator_io_import_divingFish_error({ error: String(formatErrorMessage(error)) }, { locale }),
        )
      }
      setBusy(null)
    }
  }

  const handleOauthImport = async () => {
    setDivingFishConfig({ ...(divingFishConfig ?? {}), mode: 'oauth' })
    setBusy('oauth')
    try {
      const catalog = await loadCatalog()
      const ok = await fetchDivingFish(
        catalog,
        { ...(divingFishConfig ?? {}), mode: 'oauth' },
        repository,
        buildMessages(),
        userId,
      )
      if (ok) onClose()
    } catch (error) {
      if (isDivingFishReconnectError(error) && statusState.kind === 'ready') {
        onStatusChange({ kind: 'ready', status: { ...statusState.status, connected: false, username: null } })
      }
    } finally {
      setBusy(null)
    }
  }

  const handleDisconnect = async () => {
    setBusy('disconnect')
    try {
      await apiClient.divingFish.disconnect()
      forgetProberSource('diving-fish')
      if (divingFishConfig?.mode === 'oauth') {
        if (divingFishConfig.username || divingFishConfig.qq) {
          setDivingFishConfig({
            mode: 'public',
            username: divingFishConfig.username,
            qq: divingFishConfig.qq,
          })
        } else {
          storedDivingFishProfile.remove()
        }
      }
      if (statusState.kind === 'ready') {
        onStatusChange({ kind: 'ready', status: { ...statusState.status, connected: false, username: null } })
      }
      toast.success(m.ratingCalculator_io_import_divingFish_disconnected({}, { locale }))
    } catch (error) {
      toast.error(
        m.ratingCalculator_io_import_divingFish_error({ error: String(formatErrorMessage(error)) }, { locale }),
      )
    } finally {
      setBusy(null)
    }
  }

  const oauthConfigured = statusState.kind === 'ready' ? statusState.status.oauthConfigured : true

  return (
    <>
      <DialogTitle>{m.ratingCalculator_io_import_divingFish_title({}, { locale })}</DialogTitle>
      <DialogContent className="flex flex-col items-start gap-3">
        <div className="flex w-full flex-col gap-2 pt-1">
          <div className="text-sm font-medium">
            {m.ratingCalculator_io_import_divingFish_oauthSectionTitle({}, { locale })}
          </div>

          {!isAuthenticated && (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-secondary m-0">
                {m.ratingCalculator_io_import_divingFish_signInHint({}, { locale })}
              </p>
              <Button size="small" variant="outlined" className="shrink-0" onClick={openLoginDialog}>
                {m.ratingCalculator_io_import_divingFish_signInButton({}, { locale })}
              </Button>
            </div>
          )}

          {isAuthenticated && statusState.kind === 'loading' && (
            <div className="flex justify-center py-2">
              <CircularProgress size="1.5rem" />
            </div>
          )}

          {isAuthenticated && statusState.kind === 'ready' && !statusState.status.oauthConfigured && (
            <Alert severity="info" className="w-full">
              {m.ratingCalculator_io_import_divingFish_oauthNotConfigured({}, { locale })}
            </Alert>
          )}

          {isAuthenticated && statusState.kind === 'ready' && statusState.status.oauthConfigured && (
            <>
              {statusState.status.connected ? (
                <div className="flex flex-col gap-2">
                  <p className="text-sm text-green-700 m-0">
                    {statusState.status.username
                      ? m.ratingCalculator_io_import_divingFish_connectedAs(
                          { username: statusState.status.username },
                          { locale },
                        )
                      : m.ratingCalculator_io_import_divingFish_connected({}, { locale })}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button variant="contained" disabled={busy !== null} onClick={asyncHandler(handleOauthImport)}>
                      {busy === 'oauth' ? (
                        <CircularProgress size="1rem" color="inherit" />
                      ) : (
                        m.ratingCalculator_io_import_divingFish_importOauth({}, { locale })
                      )}
                    </Button>
                    <Button
                      color="inherit"
                      size="small"
                      disabled={busy !== null}
                      onClick={asyncHandler(handleDisconnect)}
                    >
                      {m.ratingCalculator_io_import_divingFish_disconnect({}, { locale })}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-start gap-2">
                  <p className="text-sm text-secondary m-0">
                    {m.ratingCalculator_io_import_divingFish_oauthDescription({}, { locale })}
                  </p>
                  <Button
                    variant="contained"
                    disabled={busy !== null || !oauthConfigured}
                    onClick={asyncHandler(handleConnect)}
                  >
                    {busy === 'connect' ? (
                      <CircularProgress size="1rem" color="inherit" />
                    ) : (
                      m.ratingCalculator_io_import_divingFish_connect({}, { locale })
                    )}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>

        <Divider className="w-full" />

        <div className="text-sm font-medium">
          {m.ratingCalculator_io_import_divingFish_publicSectionTitle({}, { locale })}
        </div>

        <div className="text-sm text-secondary mb-1">
          {m.ratingCalculator_io_import_divingFish_description({}, { locale })}
        </div>

        {repository.kind === 'cloud' ? (
          <Alert severity="info" className="w-full">
            {m.ratingCalculator_io_import_divingFish_cloudMerge({}, { locale })}
          </Alert>
        ) : (
          <Alert severity="warning" className="w-full">
            <AlertTitle>{m.ratingCalculator_io_import_divingFish_warning_title({}, { locale })}</AlertTitle>
            {m.ratingCalculator_io_import_divingFish_warning_description({}, { locale })}
          </Alert>
        )}

        <TextField
          fullWidth
          label={m.settings_importProvider_divingFish_username({}, { locale })}
          value={divingFishConfig?.username ?? ''}
          onChange={(e) => {
            setDivingFishConfig({
              ...divingFishConfig,
              mode: 'public',
              username: e.target.value,
            })
          }}
          data-attr="diving-fish-profile.username"
          error={invalidReason === 'excessive'}
          helperText={
            invalidReason === 'missing'
              ? m.ratingCalculator_io_import_divingFish_missingProfileInfo({}, { locale })
              : invalidReason === 'excessive'
                ? m.ratingCalculator_io_import_divingFish_onlyOneOfTheTwoFieldsShouldBeFilled({}, { locale })
                : undefined
          }
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
        />

        <div className="w-full flex items-center gap-2 select-none">
          <div className="h-px w-full bg-zinc-200" />
          <span className="text-sm text-secondary whitespace-nowrap uppercase tracking-[0.05em]">
            {m.ratingCalculator_io_import_divingFish_or({}, { locale })}
          </span>
          <div className="h-px w-full bg-zinc-200" />
        </div>

        <TextField
          fullWidth
          label={m.settings_importProvider_divingFish_qq({}, { locale })}
          value={divingFishConfig?.qq ?? ''}
          onChange={(e) => {
            setDivingFishConfig({
              ...divingFishConfig,
              mode: 'public',
              qq: e.target.value,
            })
          }}
          data-attr="diving-fish-profile.qq"
          error={invalidReason === 'excessive'}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
        />

        {busy === 'public' && (
          <div className="w-full flex justify-center items-center py-4 bg-white/70 rounded-[inherit] absolute inset-0 z-100 backdrop-blur-sm">
            <CircularProgress size="1rem" />
          </div>
        )}
      </DialogContent>

      <DialogActions>
        <Button onClick={onClose} disabled={busy !== null}>
          {m.ratingCalculator_io_import_divingFish_close({}, { locale })}
        </Button>
        <Button
          onClick={asyncHandler(async () => {
            if (invalidReason) {
              toast.error(m.ratingCalculator_io_import_divingFish_invalidProfile({}, { locale }))
              return
            }
            const publicProfile: DivingFishProfile = {
              mode: 'public',
              username: divingFishConfig?.username,
              qq: divingFishConfig?.qq,
            }
            setDivingFishConfig(publicProfile)
            setBusy('public')
            try {
              const ok = await fetchDivingFish(await loadCatalog(), publicProfile, repository, buildMessages(), userId)
              if (ok) onClose()
            } catch {
              // Toast already surfaced in fetchDivingFish
            } finally {
              setBusy(null)
            }
          })}
          disabled={busy !== null}
          variant="contained"
        >
          {busy === 'public' ? (
            <div className="flex gap-2 items-center">
              <CircularProgress size="1rem" />
              <span>{m.ratingCalculator_io_import_divingFish_importing({}, { locale })}</span>
            </div>
          ) : (
            m.ratingCalculator_io_import_divingFish_import({}, { locale })
          )}
        </Button>
      </DialogActions>
    </>
  )
}

export const ImportFromDivingFishButtonListItem: FC<{
  onClose: () => void
}> = ({ onClose }) => {
  const locale = useLocale()
  const { isAuthenticated, user, openLoginDialog, loginDialog } = useAuth()
  const [open, setOpen] = useState(false)
  const [statusState, setStatusState] = useState<StatusState>({ kind: 'signed-out' })

  const loadStatus = async () => {
    if (!isAuthenticated) {
      setStatusState({ kind: 'signed-out' })
      return
    }
    setStatusState({ kind: 'loading' })
    try {
      const status = await apiClient.divingFish.status()
      setStatusState({ kind: 'ready', status })
    } catch {
      setStatusState({
        kind: 'ready',
        status: { connected: false, username: null, oauthConfigured: true },
      })
    }
  }

  // Refresh OAuth status whenever the dialog is open and auth state becomes signed in.
  useEffect(() => {
    if (!open) return
    if (!isAuthenticated) {
      setStatusState({ kind: 'signed-out' })
      return
    }
    loadStatus().catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isAuthenticated])

  const handleClose = () => {
    setOpen(false)
    onClose()
  }

  return (
    <>
      <MenuItem
        onClick={() => {
          setOpen(true)
        }}
      >
        <ListItemIcon>
          <CarbonFish />
        </ListItemIcon>
        <ListItemText
          primary={m.ratingCalculator_io_import_divingFish_title({}, { locale })}
          secondary={
            <span className="flex flex-wrap items-center gap-1">
              <ImportRegionSupportTag region="cn" />
              <span className="text-xs text-secondary">
                {m.ratingCalculator_io_import_divingFish_subtitle({}, { locale })}
              </span>
            </span>
          }
        />
      </MenuItem>

      {!isAuthenticated && (
        <span role="presentation" className="contents" onKeyDown={(event) => event.stopPropagation()}>
          {loginDialog}
        </span>
      )}

      {open && (
        <Dialog onClose={handleClose} open={open} onKeyDown={(event) => event.stopPropagation()}>
          <ImportDivingFishDialogContent
            onClose={handleClose}
            userId={user?.id ?? null}
            isAuthenticated={isAuthenticated}
            openLoginDialog={openLoginDialog}
            statusState={statusState}
            onStatusChange={setStatusState}
          />
        </Dialog>
      )}
    </>
  )
}
import { useSongCatalogLoader } from '@/catalog/CatalogContext'
import { importFailureMessage } from '@/components/cloud-save/importFailureMessage'
import { ImportRegionSupportTag } from '@/components/rating/io/import/ImportRegionSupportTag'
import { useAuth } from '@/hooks/useAuth'
import { useLocale } from '@/i18n/LocaleProvider'
import { apiClient } from '@/lib/orpc'
import { asyncHandler } from '@/lib/rejections'
import { ServerImportFailedError } from '@/models/scores/cloudImports'
import { useScoreRepository } from '@/models/scores/useScoreRepository'
import { m } from '@/paraglide/messages'
import { formatErrorMessage } from '@/utils/formatErrorMessage'
import { usePersisted } from '@/utils/persisted'
import {
  Alert,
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
import { type FC, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { WebHaptics } from 'web-haptics'
import CarbonUserAvatar from '~icons/carbon/user-avatar'
import {
  impossibleScoreCount,
  impossibleScoresNotice,
  jobImpossibleScoreCount,
  summarizeImportJob,
} from './cloudImport'
import {
  importFromKamaitachi,
  isKamaitachiNotConfiguredError,
  kamaitachiErrorMessage,
  normalizeKamaitachiUserInput,
  storedKamaitachiProfile,
} from './kamaitachiImport'
import { forgetProberSource, isKamaitachiReconnectError } from './proberAutoRefresh'

const haptics = new WebHaptics()

type OAuthStatus = {
  connected: boolean
  userId: string | null
  username: string | null
  oauthConfigured: boolean
}

type StatusState = { kind: 'signed-out' } | { kind: 'loading' } | { kind: 'ready'; status: OAuthStatus }

const KamaitachiImportDialogContent: FC<{
  onClose: () => void
  userId: string | null
  isAuthenticated: boolean
  openLoginDialog: () => void
  statusState: StatusState
  onStatusChange: (next: StatusState) => void
}> = ({ onClose, userId, isAuthenticated, openLoginDialog, statusState, onStatusChange }) => {
  const locale = useLocale()
  const repository = useScoreRepository()
  const loadCatalog = useSongCatalogLoader()
  const [savedProfile, setSavedProfile] = usePersisted(storedKamaitachiProfile)
  const [userInput, setUserInput] = useState(savedProfile?.user ?? '')
  const [busy, setBusy] = useState<'connect' | 'oauth' | 'public' | 'disconnect' | null>(null)

  const handleImportOutcome = (outcome: Awaited<ReturnType<typeof importFromKamaitachi>>) => {
    if (outcome.path === 'server') {
      haptics.trigger('success')
      toast.success(
        m.ratingCalculator_cloudSave_import_success(
          {
            source: 'Kamaitachi',
            summary: summarizeImportJob(outcome.job, locale),
          },
          { locale },
        ),
      )
      const rejected = impossibleScoresNotice(jobImpossibleScoreCount(outcome.job), locale)
      if (rejected) toast(rejected)
      onClose()
      return
    }
    if (!outcome.applied) return
    haptics.trigger('success')
    toast.success(m.ratingCalculator_io_import_kamaitachi_success({ count: outcome.count }, { locale }))
    const impossible = impossibleScoresNotice(impossibleScoreCount(outcome.warnings), locale)
    if (impossible) toast(impossible)
    onClose()
  }

  const showImportError = (error: unknown) => {
    if (isKamaitachiReconnectError(error) && statusState.kind === 'ready') {
      onStatusChange({
        kind: 'ready',
        status: { ...statusState.status, connected: false, userId: null, username: null },
      })
    }
    const specific = kamaitachiErrorMessage(error, locale)
    if (specific) {
      toast.error(specific)
      return
    }
    if (error instanceof ServerImportFailedError) {
      toast.error(importFailureMessage(error.code, locale))
      return
    }
    toast.error(m.ratingCalculator_io_import_kamaitachi_error({ error: String(formatErrorMessage(error)) }, { locale }))
  }

  const handlePublicImport = async () => {
    const normalized = normalizeKamaitachiUserInput(userInput)
    if (!normalized) {
      toast.error(m.ratingCalculator_io_import_kamaitachi_userRequired({}, { locale }))
      return
    }
    setSavedProfile({ mode: 'public', user: normalized })
    setBusy('public')
    try {
      const outcome = await importFromKamaitachi(loadCatalog, repository, {
        trigger: 'manual',
        userId,
        mode: 'public',
        user: normalized,
      })
      handleImportOutcome(outcome)
    } catch (error) {
      showImportError(error)
    } finally {
      setBusy(null)
    }
  }

  const handleConnect = async () => {
    setBusy('connect')
    try {
      const result = await apiClient.kamaitachi.authorize()
      window.location.href = result.url
    } catch (error) {
      if (isKamaitachiNotConfiguredError(error)) {
        toast.error(m.ratingCalculator_io_import_kamaitachi_oauthNotConfigured({}, { locale }))
      } else {
        toast.error(m.ratingCalculator_io_import_kamaitachi_error({ error: formatErrorMessage(error) }, { locale }))
      }
      setBusy(null)
    }
  }

  const handleOauthImport = async () => {
    setSavedProfile({ ...(savedProfile ?? {}), mode: 'oauth' })
    setBusy('oauth')
    try {
      const outcome = await importFromKamaitachi(loadCatalog, repository, {
        trigger: 'manual',
        userId,
        mode: 'oauth',
      })
      handleImportOutcome(outcome)
    } catch (error) {
      showImportError(error)
    } finally {
      setBusy(null)
    }
  }

  const handleDisconnect = async () => {
    setBusy('disconnect')
    try {
      await apiClient.kamaitachi.disconnect()
      forgetProberSource('kamaitachi')
      if (savedProfile?.mode === 'oauth') {
        if (savedProfile.user) {
          setSavedProfile({ mode: 'public', user: savedProfile.user })
        } else {
          storedKamaitachiProfile.remove()
        }
      }
      if (statusState.kind === 'ready') {
        onStatusChange({
          kind: 'ready',
          status: { ...statusState.status, connected: false, userId: null, username: null },
        })
      }
      toast.success(m.ratingCalculator_io_import_kamaitachi_disconnected({}, { locale }))
    } catch (error) {
      toast.error(m.ratingCalculator_io_import_kamaitachi_error({ error: formatErrorMessage(error) }, { locale }))
    } finally {
      setBusy(null)
    }
  }

  const oauthConfigured = statusState.kind === 'ready' ? statusState.status.oauthConfigured : true

  return (
    <>
      <DialogTitle>{m.ratingCalculator_io_import_kamaitachi_title({}, { locale })}</DialogTitle>
      <DialogContent className="flex flex-col gap-4 min-w-[20rem] sm:min-w-[26rem]">
        <div className="flex flex-col gap-2 pt-1">
          <div className="text-sm font-medium">
            {m.ratingCalculator_io_import_kamaitachi_publicSectionTitle({}, { locale })}
          </div>
          <div className="flex items-start gap-2">
            <TextField
              size="small"
              fullWidth
              label={m.ratingCalculator_io_import_kamaitachi_userLabel({}, { locale })}
              placeholder={m.ratingCalculator_io_import_kamaitachi_userPlaceholder({}, { locale })}
              value={userInput}
              disabled={busy !== null}
              onChange={(event) => setUserInput(event.target.value)}
            />
            <Button
              variant="outlined"
              className="shrink-0 whitespace-nowrap"
              disabled={busy !== null || !userInput.trim()}
              onClick={asyncHandler(handlePublicImport)}
            >
              {busy === 'public' ? (
                <CircularProgress size="1rem" />
              ) : (
                m.ratingCalculator_io_import_kamaitachi_publicImport({}, { locale })
              )}
            </Button>
          </div>
        </div>

        <Divider />

        <div className="flex flex-col gap-2">
          <div className="text-sm font-medium">
            {m.ratingCalculator_io_import_kamaitachi_oauthSectionTitle({}, { locale })}
          </div>

          {!isAuthenticated && (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-secondary m-0">
                {m.ratingCalculator_io_import_kamaitachi_signInHint({}, { locale })}
              </p>
              <Button size="small" variant="outlined" className="shrink-0" onClick={openLoginDialog}>
                {m.ratingCalculator_io_import_kamaitachi_signInButton({}, { locale })}
              </Button>
            </div>
          )}

          {isAuthenticated && statusState.kind === 'loading' && (
            <div className="flex justify-center py-2">
              <CircularProgress size="1.5rem" />
            </div>
          )}

          {isAuthenticated && statusState.kind === 'ready' && !statusState.status.oauthConfigured && (
            <Alert severity="info">{m.ratingCalculator_io_import_kamaitachi_oauthNotConfigured({}, { locale })}</Alert>
          )}

          {isAuthenticated && statusState.kind === 'ready' && statusState.status.oauthConfigured && (
            <>
              {statusState.status.connected ? (
                <div className="flex flex-col gap-2">
                  <p className="text-sm text-green-700 m-0">
                    {statusState.status.username
                      ? m.ratingCalculator_io_import_kamaitachi_connectedAs(
                          { user: statusState.status.username },
                          { locale },
                        )
                      : m.ratingCalculator_io_import_kamaitachi_connected({}, { locale })}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button variant="contained" disabled={busy !== null} onClick={asyncHandler(handleOauthImport)}>
                      {busy === 'oauth' ? (
                        <CircularProgress size="1rem" color="inherit" />
                      ) : (
                        m.ratingCalculator_io_import_kamaitachi_importOauth({}, { locale })
                      )}
                    </Button>
                    <Button
                      color="inherit"
                      size="small"
                      disabled={busy !== null}
                      onClick={asyncHandler(handleDisconnect)}
                    >
                      {m.ratingCalculator_io_import_kamaitachi_disconnect({}, { locale })}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-start gap-2">
                  <p className="text-sm text-secondary m-0">
                    {m.ratingCalculator_io_import_kamaitachi_description({}, { locale })}
                  </p>
                  <Button
                    variant="contained"
                    disabled={busy !== null || !oauthConfigured}
                    onClick={asyncHandler(handleConnect)}
                  >
                    {busy === 'connect' ? (
                      <CircularProgress size="1rem" color="inherit" />
                    ) : (
                      m.ratingCalculator_io_import_kamaitachi_connect({}, { locale })
                    )}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy !== null}>
          {m.ratingCalculator_io_import_lxns_close({}, { locale })}
        </Button>
      </DialogActions>
    </>
  )
}

export const ImportFromKamaitachiButtonListItem: FC<{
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
      const status = await apiClient.kamaitachi.status()
      setStatusState({ kind: 'ready', status })
    } catch {
      setStatusState({
        kind: 'ready',
        status: { connected: false, userId: null, username: null, oauthConfigured: true },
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

  const handleOpen = () => {
    setOpen(true)
  }

  const handleClose = () => {
    setOpen(false)
    onClose()
  }

  return (
    <>
      <MenuItem onClick={handleOpen}>
        <ListItemIcon>
          <CarbonUserAvatar />
        </ListItemIcon>
        <ListItemText
          primary={m.ratingCalculator_io_import_kamaitachi_label({}, { locale })}
          secondary={
            <span className="flex flex-wrap items-center gap-1">
              <ImportRegionSupportTag region="jp" />
              <ImportRegionSupportTag region="intl" />
              <span className="text-xs text-secondary">
                {m.ratingCalculator_io_import_kamaitachi_subtitle({}, { locale })}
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
        <Dialog open={open} onClose={handleClose} onKeyDown={(event) => event.stopPropagation()}>
          <KamaitachiImportDialogContent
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
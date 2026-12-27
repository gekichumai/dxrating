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
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material'
import { type FC, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { WebHaptics } from 'web-haptics'
import CarbonCloud from '~icons/carbon/cloud'
import {
  impossibleScoreCount,
  impossibleScoresNotice,
  jobImpossibleScoreCount,
  summarizeImportJob,
} from './cloudImport'
import {
  importFromMaishift,
  isMaishiftNotConfiguredError,
  maishiftErrorMessage,
  normalizeMaishiftHandleInput,
  storedMaishiftProfile,
  type MaishiftRegion,
} from './maishiftImport'
import { forgetProberSource, isMaishiftReconnectError } from './proberAutoRefresh'

const haptics = new WebHaptics()

type OAuthStatus = {
  connected: boolean
  handle: string | null
  configured: boolean
  oauthConfigured: boolean
}

/** `unknown`: signed in, but the status call failed, so nothing is known about the server's maishift setup */
type StatusState =
  | { kind: 'signed-out' }
  | { kind: 'loading' }
  | { kind: 'unknown' }
  | { kind: 'ready'; status: OAuthStatus }

/**
 * What the server's `not_configured` answers showed. A signed-out visitor can't read `maishift.status`, so the first
 * import try is the only way to learn that this server has no maishift key (DXRATING-BACKEND-3B).
 */
type NotConfigured = { server: boolean; oauth: boolean }

const NOTHING_LEARNED: NotConfigured = { server: false, oauth: false }

/** The setup the dialog acts on: the status when it was read, and anything a `not_configured` answer showed. */
function maishiftAvailability(
  statusState: StatusState,
  notConfigured: NotConfigured,
): { serverConfigured: boolean; oauthConfigured: boolean } {
  const status = statusState.kind === 'ready' ? statusState.status : null
  // Without a status, an import may be tried: the server's answer says whether it is set up.
  const serverConfigured = !notConfigured.server && (status?.configured ?? true)
  const oauthConfigured = serverConfigured && !notConfigured.oauth && (status?.oauthConfigured ?? true)
  return { serverConfigured, oauthConfigured }
}

const MaishiftImportDialogContent: FC<{
  onClose: () => void
  userId: string | null
  isAuthenticated: boolean
  openLoginDialog: () => void
  statusState: StatusState
  onStatusChange: (next: StatusState) => void
  notConfigured: NotConfigured
  onNotConfigured: (next: NotConfigured) => void
}> = ({
  onClose,
  userId,
  isAuthenticated,
  openLoginDialog,
  statusState,
  onStatusChange,
  notConfigured,
  onNotConfigured,
}) => {
  const locale = useLocale()
  const repository = useScoreRepository()
  const loadCatalog = useSongCatalogLoader()
  const [savedProfile, setSavedProfile] = usePersisted(storedMaishiftProfile)
  const [region, setRegion] = useState<MaishiftRegion>(savedProfile?.region === 'intl' ? 'intl' : 'jp')
  const [handleInput, setHandleInput] = useState(savedProfile?.handle ?? '')
  const [busy, setBusy] = useState<'connect' | 'oauth' | 'handle' | 'disconnect' | null>(null)

  const handleImportOutcome = (outcome: Awaited<ReturnType<typeof importFromMaishift>>) => {
    if (outcome.path === 'server') {
      haptics.trigger('success')
      toast.success(
        m.ratingCalculator_cloudSave_import_success(
          {
            source: region === 'jp' ? 'maishift (JP)' : 'maishift (INTL)',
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
    toast.success(m.ratingCalculator_io_import_maishift_success({ count: outcome.count }, { locale }))
    const impossible = impossibleScoresNotice(impossibleScoreCount(outcome.warnings), locale)
    if (impossible) toast(impossible)
    onClose()
  }

  const showImportError = (error: unknown, mode: 'handle' | 'oauth') => {
    if (isMaishiftNotConfiguredError(error)) {
      // The alert in the dialog says it and the form is disabled; a toast would repeat it
      onNotConfigured(mode === 'handle' ? { server: true, oauth: true } : { ...notConfigured, oauth: true })
      return
    }
    if (isMaishiftReconnectError(error) && statusState.kind === 'ready') {
      onStatusChange({ kind: 'ready', status: { ...statusState.status, connected: false, handle: null } })
    }
    const specific = maishiftErrorMessage(error, locale)
    if (specific) {
      toast.error(specific)
      return
    }
    if (error instanceof ServerImportFailedError) {
      toast.error(importFailureMessage(error.code, locale))
      return
    }
    toast.error(m.ratingCalculator_io_import_maishift_error({ error: String(formatErrorMessage(error)) }, { locale }))
  }

  const handlePublicImport = async () => {
    const normalized = normalizeMaishiftHandleInput(handleInput)
    if (!normalized) {
      toast.error(m.ratingCalculator_io_import_maishift_handleRequired({}, { locale }))
      return
    }
    setSavedProfile({ mode: 'handle', handle: normalized, region })
    setBusy('handle')
    try {
      const outcome = await importFromMaishift(loadCatalog, repository, {
        trigger: 'manual',
        userId,
        mode: 'handle',
        handle: normalized,
        region,
      })
      handleImportOutcome(outcome)
    } catch (error) {
      showImportError(error, 'handle')
    } finally {
      setBusy(null)
    }
  }

  const handleConnect = async () => {
    setBusy('connect')
    try {
      const result = await apiClient.maishift.authorize()
      window.location.href = result.url
    } catch (error) {
      if (isMaishiftNotConfiguredError(error)) {
        onNotConfigured({ ...notConfigured, oauth: true })
      } else {
        toast.error(m.ratingCalculator_io_import_maishift_error({ error: formatErrorMessage(error) }, { locale }))
      }
      setBusy(null)
    }
  }

  const handleOauthImport = async () => {
    setSavedProfile({ ...(savedProfile ?? {}), mode: 'oauth', region })
    setBusy('oauth')
    try {
      const outcome = await importFromMaishift(loadCatalog, repository, {
        trigger: 'manual',
        userId,
        mode: 'oauth',
        region,
      })
      handleImportOutcome(outcome)
    } catch (error) {
      showImportError(error, 'oauth')
    } finally {
      setBusy(null)
    }
  }

  const handleDisconnect = async () => {
    setBusy('disconnect')
    try {
      await apiClient.maishift.disconnect()
      forgetProberSource('maishift')
      if (savedProfile?.mode === 'oauth') {
        if (savedProfile.handle) {
          setSavedProfile({ mode: 'handle', handle: savedProfile.handle, region })
        } else {
          storedMaishiftProfile.remove()
        }
      }
      if (statusState.kind === 'ready') {
        onStatusChange({ kind: 'ready', status: { ...statusState.status, connected: false, handle: null } })
      }
      toast.success(m.ratingCalculator_io_import_maishift_disconnected({}, { locale }))
    } catch (error) {
      toast.error(m.ratingCalculator_io_import_maishift_error({ error: formatErrorMessage(error) }, { locale }))
    } finally {
      setBusy(null)
    }
  }

  const { serverConfigured, oauthConfigured } = maishiftAvailability(statusState, notConfigured)
  // The status as read, or, when the status call failed, an account shown as not connected
  const shownStatus =
    statusState.kind === 'ready'
      ? statusState.status
      : statusState.kind === 'unknown'
        ? { connected: false, handle: null }
        : null

  return (
    <>
      <DialogTitle>{m.ratingCalculator_io_import_maishift_title({}, { locale })}</DialogTitle>
      <DialogContent className="flex flex-col gap-4 min-w-[20rem] sm:min-w-[26rem]">
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-sm font-medium text-secondary">
            {m.ratingCalculator_io_import_maishift_regionLabel({}, { locale })}
          </span>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={region}
            disabled={busy !== null}
            onChange={(_, nextRegion: MaishiftRegion | null) => {
              if (!nextRegion) return
              setRegion(nextRegion)
              if (savedProfile) setSavedProfile({ ...savedProfile, region: nextRegion })
            }}
          >
            <ToggleButton value="jp">{m.ratingCalculator_io_import_maishift_regionJp({}, { locale })}</ToggleButton>
            <ToggleButton value="intl">{m.ratingCalculator_io_import_maishift_regionIntl({}, { locale })}</ToggleButton>
          </ToggleButtonGroup>
        </div>

        {!serverConfigured && (
          <Alert severity="info">{m.ratingCalculator_io_import_maishift_notConfigured({}, { locale })}</Alert>
        )}

        <div className="flex flex-col gap-2">
          <div className="text-sm font-medium">
            {m.ratingCalculator_io_import_maishift_handleSectionTitle({}, { locale })}
          </div>
          <div className="flex items-start gap-2">
            <TextField
              size="small"
              fullWidth
              label={m.ratingCalculator_io_import_maishift_handleLabel({}, { locale })}
              placeholder={m.ratingCalculator_io_import_maishift_handlePlaceholder({}, { locale })}
              value={handleInput}
              disabled={busy !== null || !serverConfigured}
              onChange={(event) => setHandleInput(event.target.value)}
            />
            <Button
              variant="outlined"
              className="shrink-0 whitespace-nowrap"
              disabled={busy !== null || !serverConfigured || !handleInput.trim()}
              onClick={asyncHandler(handlePublicImport)}
            >
              {busy === 'handle' ? (
                <CircularProgress size="1rem" />
              ) : (
                m.ratingCalculator_io_import_maishift_handleImport({}, { locale })
              )}
            </Button>
          </div>
        </div>

        <Divider />

        <div className="flex flex-col gap-2">
          <div className="text-sm font-medium">
            {m.ratingCalculator_io_import_maishift_oauthSectionTitle({}, { locale })}
          </div>

          {!isAuthenticated && (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-secondary m-0">
                {m.ratingCalculator_io_import_maishift_signInHint({}, { locale })}
              </p>
              <Button size="small" variant="outlined" className="shrink-0" onClick={openLoginDialog}>
                {m.ratingCalculator_io_import_maishift_signInButton({}, { locale })}
              </Button>
            </div>
          )}

          {isAuthenticated && statusState.kind === 'loading' && (
            <div className="flex justify-center py-2">
              <CircularProgress size="1.5rem" />
            </div>
          )}

          {isAuthenticated && shownStatus && !oauthConfigured && serverConfigured && (
            <Alert severity="info">{m.ratingCalculator_io_import_maishift_oauthNotConfigured({}, { locale })}</Alert>
          )}

          {isAuthenticated && shownStatus && oauthConfigured && (
            <>
              {shownStatus.connected ? (
                <div className="flex flex-col gap-2">
                  <p className="text-sm text-green-700 m-0">
                    {shownStatus.handle
                      ? m.ratingCalculator_io_import_maishift_connectedAs({ handle: shownStatus.handle }, { locale })
                      : m.ratingCalculator_io_import_maishift_connected({}, { locale })}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button variant="contained" disabled={busy !== null} onClick={asyncHandler(handleOauthImport)}>
                      {busy === 'oauth' ? (
                        <CircularProgress size="1rem" color="inherit" />
                      ) : (
                        m.ratingCalculator_io_import_maishift_importOauth({}, { locale })
                      )}
                    </Button>
                    <Button
                      color="inherit"
                      size="small"
                      disabled={busy !== null}
                      onClick={asyncHandler(handleDisconnect)}
                    >
                      {m.ratingCalculator_io_import_maishift_disconnect({}, { locale })}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-start gap-2">
                  <p className="text-sm text-secondary m-0">
                    {m.ratingCalculator_io_import_maishift_description({}, { locale })}
                  </p>
                  <Button
                    variant="contained"
                    disabled={busy !== null || !oauthConfigured}
                    onClick={asyncHandler(handleConnect)}
                  >
                    {busy === 'connect' ? (
                      <CircularProgress size="1rem" color="inherit" />
                    ) : (
                      m.ratingCalculator_io_import_maishift_connect({}, { locale })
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

export const ImportFromMaishiftButtonListItem: FC<{
  onClose: () => void
}> = ({ onClose }) => {
  const locale = useLocale()
  const { isAuthenticated, user, openLoginDialog, loginDialog } = useAuth()
  const [open, setOpen] = useState(false)
  const [statusState, setStatusState] = useState<StatusState>({ kind: 'signed-out' })
  const [notConfigured, setNotConfigured] = useState<NotConfigured>(NOTHING_LEARNED)

  const loadStatus = async () => {
    if (!isAuthenticated) {
      setStatusState({ kind: 'signed-out' })
      return
    }
    setStatusState({ kind: 'loading' })
    try {
      const status = await apiClient.maishift.status()
      setStatusState({ kind: 'ready', status })
      // A status read is the server's word on its setup; it replaces what earlier answers showed
      setNotConfigured(NOTHING_LEARNED)
    } catch {
      setStatusState({ kind: 'unknown' })
    }
  }

  // Refresh OAuth status whenever the dialog is open and auth state becomes signed in (e.g. session resolves or user signs in).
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
          <CarbonCloud />
        </ListItemIcon>
        <ListItemText
          primary={m.ratingCalculator_io_import_maishift_label({}, { locale })}
          secondary={
            <span className="flex flex-wrap items-center gap-1">
              <ImportRegionSupportTag region="jp" />
              <ImportRegionSupportTag region="intl" />
              <span className="text-xs text-secondary">
                {m.ratingCalculator_io_import_maishift_subtitle({}, { locale })}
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
        <Dialog open={open} onClose={handleClose}>
          <MaishiftImportDialogContent
            onClose={handleClose}
            userId={user?.id ?? null}
            isAuthenticated={isAuthenticated}
            openLoginDialog={openLoginDialog}
            statusState={statusState}
            onStatusChange={setStatusState}
            notConfigured={notConfigured}
            onNotConfigured={setNotConfigured}
          />
        </Dialog>
      )}
    </>
  )
}
import { useSongCatalogLoader } from '@/catalog/CatalogContext'
import { ImportRegionSupportTag } from '@/components/rating/io/import/ImportRegionSupportTag'
import {
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  ListItemIcon,
  ListItemText,
  MenuItem,
} from '@mui/material'
import { type FC, useCallback, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import CarbonCloud from '~icons/carbon/cloud'
import { formatErrorMessage } from '../../../../utils/formatErrorMessage'
import { useAuth } from '../../../../hooks/useAuth'
import { apiClient } from '../../../../lib/orpc'
import { WebHaptics } from 'web-haptics'
import { useScoreRepository } from '@/models/scores/useScoreRepository'
import {
  impossibleScoreCount,
  impossibleScoresNotice,
  jobImpossibleScoreCount,
  summarizeImportJob,
} from './cloudImport'
import { importFailureMessage } from '@/components/cloud-save/importFailureMessage'
import { ServerImportFailedError } from '@/models/scores/cloudImports'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { asyncHandler, reportRejection } from '@/lib/rejections'
import { importFromLxns } from './lxnsImport'
import { forgetProberSource, isLxnsReconnectError } from './proberAutoRefresh'

const haptics = new WebHaptics()

type ConnectionState = 'loading' | 'not-connected' | 'connected' | 'connecting' | 'importing' | 'error'

const LxnsImportDialogContent: FC<{
  onClose: () => void
  /** The signed-in user, whose LXNS connection the server holds */
  userId: string | null
}> = ({ onClose, userId }) => {
  const locale = useLocale()
  const repository = useScoreRepository()
  const loadCatalog = useSongCatalogLoader()
  const [state, setState] = useState<ConnectionState>('loading')

  const checkStatus = useCallback(async () => {
    try {
      setState('loading')
      const result = await apiClient.lxns.status()
      setState(result.connected ? 'connected' : 'not-connected')
    } catch {
      setState('not-connected')
    }
  }, [])

  useEffect(() => {
    checkStatus().catch(reportRejection)
  }, [checkStatus])

  const handleConnect = async () => {
    setState('connecting')
    try {
      const result = await apiClient.lxns.authorize()
      window.location.href = result.url
    } catch (error) {
      toast.error(m.ratingCalculator_io_import_lxns_error({ error: formatErrorMessage(error) }, { locale }))
      setState('not-connected')
    }
  }

  const handleImport = async () => {
    setState('importing')
    try {
      const outcome = await importFromLxns(loadCatalog, repository, { trigger: 'manual', userId })
      if (outcome.path === 'server') {
        haptics.trigger('success')
        toast.success(
          m.ratingCalculator_cloudSave_import_success(
            { source: 'LXNS', summary: summarizeImportJob(outcome.job, locale) },
            { locale },
          ),
        )
        // Impossible scores the server rejected (meta#82)
        const rejected = impossibleScoresNotice(jobImpossibleScoreCount(outcome.job), locale)
        if (rejected) toast(rejected)
        onClose()
        return
      }
      if (!outcome.applied) {
        setState('connected')
        return
      }
      haptics.trigger('success')
      toast.success(m.ratingCalculator_io_import_lxns_success({ count: outcome.count }, { locale }))
      // Impossible scores (meta#82) never reach the save: said apart
      const impossible = impossibleScoresNotice(impossibleScoreCount(outcome.warnings), locale)
      if (impossible) toast(impossible)
      onClose()
    } catch (error) {
      if (isLxnsReconnectError(error)) {
        // The server dropped the connection (its token could not be refreshed) or has none: connect again
        toast.error(m.ratingCalculator_io_import_lxns_reconnectRequired({}, { locale }))
        setState('not-connected')
        return
      }
      if (error instanceof ServerImportFailedError) {
        // A cloud save's server import that failed: what happened in words, not its code
        toast.error(importFailureMessage(error.code, locale))
        setState('connected')
        return
      }
      toast.error(m.ratingCalculator_io_import_lxns_error({ error: String(formatErrorMessage(error)) }, { locale }))
      setState('connected')
    }
  }

  const handleDisconnect = async () => {
    try {
      await apiClient.lxns.disconnect()
      // Disconnecting ends the refresh on open too, until the next import
      forgetProberSource('lxns')
      toast.success(m.ratingCalculator_io_import_lxns_disconnected({}, { locale }))
      setState('not-connected')
    } catch (error) {
      toast.error(m.ratingCalculator_io_import_lxns_error({ error: formatErrorMessage(error) }, { locale }))
    }
  }

  return (
    <>
      <DialogTitle>{m.ratingCalculator_io_import_lxns_title({}, { locale })}</DialogTitle>
      <DialogContent className="flex flex-col items-start gap-3">
        {state === 'loading' && (
          <div className="w-full flex justify-center py-4">
            <CircularProgress size="1.5rem" />
          </div>
        )}

        {state === 'not-connected' && (
          <>
            <p className="text-sm text-secondary">{m.ratingCalculator_io_import_lxns_description({}, { locale })}</p>
          </>
        )}

        {state === 'connected' && (
          <p className="text-sm text-green-700">{m.ratingCalculator_io_import_lxns_connected({}, { locale })}</p>
        )}

        {state === 'connecting' && (
          <div className="w-full flex justify-center items-center gap-2 py-4">
            <CircularProgress size="1rem" />
            <span className="text-sm text-secondary">
              {m.ratingCalculator_io_import_lxns_connecting({}, { locale })}
            </span>
          </div>
        )}

        {state === 'importing' && (
          <div className="w-full flex justify-center items-center gap-2 py-4">
            <CircularProgress size="1rem" />
            <span className="text-sm text-secondary">
              {m.ratingCalculator_io_import_lxns_importing({}, { locale })}
            </span>
          </div>
        )}
      </DialogContent>

      <DialogActions>
        {state === 'connected' && (
          <Button onClick={asyncHandler(handleDisconnect)} color="inherit" size="small">
            {m.ratingCalculator_io_import_lxns_disconnect({}, { locale })}
          </Button>
        )}

        <div className="flex-1" />

        <Button onClick={onClose}>{m.ratingCalculator_io_import_lxns_close({}, { locale })}</Button>

        {state === 'not-connected' && (
          <Button onClick={asyncHandler(handleConnect)} variant="contained">
            {m.ratingCalculator_io_import_lxns_connect({}, { locale })}
          </Button>
        )}

        {state === 'connected' && (
          <Button onClick={asyncHandler(handleImport)} variant="contained">
            {m.ratingCalculator_io_import_lxns_import({}, { locale })}
          </Button>
        )}
      </DialogActions>
    </>
  )
}

export const ImportFromLxnsButtonListItem: FC<{
  onClose: () => void
}> = ({ onClose }) => {
  const locale = useLocale()
  const { isAuthenticated, user, openLoginDialog, loginDialog } = useAuth()
  const [open, setOpen] = useState(false)

  const handleClose = () => {
    setOpen(false)
    onClose()
  }

  return (
    <>
      {/* Signed out, the item opens sign-in instead of being a dead end; the menu stays open, so the item is ready
          to use once signed in */}
      <MenuItem
        onClick={() => {
          if (isAuthenticated) setOpen(true)
          else openLoginDialog()
        }}
      >
        <ListItemIcon>
          <CarbonCloud />
        </ListItemIcon>
        <ListItemText
          primary={m.ratingCalculator_io_import_lxns_title({}, { locale })}
          secondary={
            isAuthenticated ? (
              <span className="flex gap-1">
                <ImportRegionSupportTag region="cn" />
              </span>
            ) : (
              m.ratingCalculator_io_import_lxns_loginRequired({}, { locale })
            )
          }
        />
      </MenuItem>

      {/* The dialog is portalled, but its React events still bubble to the open import Menu, which closes on Tab
          and would unmount the form mid-sign-in */}
      {!isAuthenticated && (
        <span className="contents" onKeyDown={(event) => event.stopPropagation()}>
          {loginDialog}
        </span>
      )}
      {open && (
        <Dialog open={open} onClose={handleClose}>
          <LxnsImportDialogContent onClose={handleClose} userId={user?.id ?? null} />
        </Dialog>
      )}
    </>
  )
}
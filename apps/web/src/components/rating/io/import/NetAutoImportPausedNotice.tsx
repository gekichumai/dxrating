import { Button } from '@mui/material'
import toast from 'react-hot-toast'
import IconMdiSyncOff from '~icons/mdi/sync-off'
import { m } from '@/paraglide/messages'
import type { Locale } from '@/paraglide/runtime'

export const NET_AUTO_IMPORT_PAUSED_TOAST_ID = 'net-auto-import-paused'

const REASONS = {
  invalidCredentials: m.ratingCalculator_io_import_netRecords_autoPaused_invalidCredentials,
  loginRestricted: m.ratingCalculator_io_import_netRecords_autoPaused_loginRestricted,
} as const

/**
 * The one notice of a paused automatic import (netAutoImportPolicy): it stays until the player retries or closes it,
 * and the fixed id keeps it to one however often the page asks.
 */
export function showNetAutoImportPausedNotice({
  failure,
  locale,
  onRetry,
}: {
  failure: keyof typeof REASONS
  locale: Locale
  onRetry: () => void
}) {
  toast(
    <div className="flex min-w-0 flex-col gap-1">
      <span className="font-semibold">{m.ratingCalculator_io_import_netRecords_autoPaused_title({}, { locale })}</span>
      <span className="text-sm text-fg-2">{REASONS[failure]({}, { locale })}</span>
      <div className="mt-1 flex gap-2">
        <Button
          size="small"
          variant="outlined"
          color="inherit"
          onClick={() => {
            toast.dismiss(NET_AUTO_IMPORT_PAUSED_TOAST_ID)
            onRetry()
          }}
        >
          {m.ratingCalculator_io_import_netRecords_autoPaused_retry({}, { locale })}
        </Button>
        <Button size="small" color="inherit" onClick={() => toast.dismiss(NET_AUTO_IMPORT_PAUSED_TOAST_ID)}>
          {m.ratingCalculator_io_import_netRecords_autoPaused_dismiss({}, { locale })}
        </Button>
      </div>
    </div>,
    {
      id: NET_AUTO_IMPORT_PAUSED_TOAST_ID,
      icon: <IconMdiSyncOff aria-hidden="true" className="h-4 w-4 shrink-0 text-fg-2" />,
      duration: Number.POSITIVE_INFINITY,
    },
  )
}
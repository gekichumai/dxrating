import { Button } from '@mui/material'
import toast from 'react-hot-toast'
import IconMdiSyncOff from '~icons/mdi/sync-off'
import { usePersisted } from '@/utils/persisted'
import { m } from '@/paraglide/messages'
import type { Locale } from '@/paraglide/runtime'
import { NetLoginHoldUntil, useNetLoginHold } from './netLoginHold'
import { netCredentials } from './netImportStorage'

export const NET_AUTO_IMPORT_PAUSED_TOAST_ID = 'net-auto-import-paused'

const REASONS = {
  invalidCredentials: m.ratingCalculator_io_import_netRecords_autoPaused_invalidCredentials,
  loginRestricted: m.ratingCalculator_io_import_netRecords_autoPaused_loginRestricted,
} as const

/**
 * The one notice of a paused automatic import (netAutoImportPolicy): it stays until the player retries or closes it
 * (the toaster's own close button), and the fixed id keeps it to one however often the page asks.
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
      <RetryNow locale={locale} onRetry={onRetry} />
    </div>,
    {
      id: NET_AUTO_IMPORT_PAUSED_TOAST_ID,
      icon: <IconMdiSyncOff aria-hidden="true" className="h-4 w-4 shrink-0 text-fg-2" />,
      duration: Number.POSITIVE_INFINITY,
    },
  )
}
/** "Retry now", held while SEGA's lockout of the saved credentials lasts (netLoginHold) */
function RetryNow({ locale, onRetry }: { locale: Locale; onRetry: () => void }) {
  const [saved] = usePersisted(netCredentials)
  const heldUntil = useNetLoginHold(saved)
  return (
    <div className="mt-1 flex flex-col items-start gap-1">
      <Button
        size="small"
        variant="outlined"
        color="inherit"
        disabled={heldUntil !== null}
        onClick={() => {
          toast.dismiss(NET_AUTO_IMPORT_PAUSED_TOAST_ID)
          onRetry()
        }}
      >
        {m.ratingCalculator_io_import_netRecords_autoPaused_retry({}, { locale })}
      </Button>
      {heldUntil !== null && (
        <span className="text-xs text-fg-2">
          <NetLoginHoldUntil until={heldUntil} locale={locale} />
        </span>
      )}
    </div>
  )
}
import { useSongCatalogLoader } from '@/catalog/CatalogContext'
import { ImportRegionSupportTag } from '@/components/rating/io/import/ImportRegionSupportTag'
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
  ListItemIcon,
  ListItemText,
  MenuItem,
  TextField,
} from '@mui/material'
import { type FC, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import CarbonFish from '~icons/carbon/fish'
import { formatErrorMessage } from '../../../../utils/formatErrorMessage'
import { WebHaptics } from 'web-haptics'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import { useScoreRepository } from '@/models/scores/useScoreRepository'
import type { ImportJobDTO } from '@gekichumai/api-contract'
import {
  impossibleScoreCount,
  impossibleScoresNotice,
  jobImpossibleScoreCount,
  maskedRowsNotice,
  summarizeImportJob,
} from './cloudImport'
import { importFailureMessage } from '@/components/cloud-save/importFailureMessage'
import { ServerImportFailedError } from '@/models/scores/cloudImports'
import { usePersisted } from '@/utils/persisted'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { asyncHandler } from '@/lib/rejections'
import { type DivingFishProfile, importFromDivingFish, storedDivingFishProfile } from './divingFishImport'

const haptics = new WebHaptics()

type DivingFishImportMessages = {
  loading: string
  success: (count: number) => string
  /** The impossible scores (meta#82) a local import left out, or `null` for none */
  impossible: (count: number) => string | null
  /** A cloud save: what the server's job changed */
  serverSuccess: (job: ImportJobDTO) => string
  /** A cloud save: the failed job's code in words */
  serverError?: (code: string) => string
  error: (error: string) => string
  cancelled: string
}

const fetchDivingFish = async (
  catalog: SongCatalog,
  divingFishProfile: DivingFishProfile | null,
  repository: WebScoreRepository,
  messages: DivingFishImportMessages,
) => {
  const toastId = toast.loading(messages.loading)
  try {
    const outcome = await importFromDivingFish(catalog, divingFishProfile, repository, { trigger: 'manual' })
    if (outcome.path === 'server') {
      haptics.trigger('success')
      toast.success(messages.serverSuccess(outcome.job), { id: toastId })
      return
    }
    if (!outcome.applied) {
      toast(messages.cancelled, { id: toastId })
      return
    }
    haptics.trigger('success')
    toast.success(messages.success(outcome.count), {
      id: toastId,
    })
    const impossible = messages.impossible(impossibleScoreCount(outcome.warnings))
    if (impossible) toast(impossible)
  } catch (error) {
    console.error('There was a problem with the fetch operation:', error)
    // A cloud save's server import that failed: what happened in words, not its code
    const message =
      error instanceof ServerImportFailedError
        ? (messages.serverError?.(error.code) ?? messages.error(''))
        : messages.error(String(formatErrorMessage(error)))
    toast.error(message, {
      id: toastId,
    })
  }
}

export const ImportDivingFishDialogContent: FC<{
  onClose: () => void
}> = ({ onClose }) => {
  const loadCatalog = useSongCatalogLoader()
  const repository = useScoreRepository()
  const [busy, setBusy] = useState(false)
  const locale = useLocale()
  const [divingFishConfig, setDivingFishConfig] = usePersisted(storedDivingFishProfile)

  const invalidReason = useMemo(() => {
    if (!divingFishConfig) return 'missing' as const
    if (!divingFishConfig.username && !divingFishConfig.qq) return 'missing' as const
    if (divingFishConfig.username && divingFishConfig.qq) return 'excessive' as const
    return null
  }, [divingFishConfig])

  return (
    <>
      <DialogTitle>{m.ratingCalculator_io_import_divingFish_title({}, { locale })}</DialogTitle>
      <DialogContent className="flex flex-col items-start gap-2">
        <div className="text-sm text-secondary mb-2">
          {m.ratingCalculator_io_import_divingFish_description({}, { locale })}
        </div>

        <Alert severity="warning" className="w-full">
          <AlertTitle>{m.ratingCalculator_io_import_divingFish_warning_title({}, { locale })}</AlertTitle>
          {m.ratingCalculator_io_import_divingFish_warning_description({}, { locale })}
        </Alert>

        <TextField
          fullWidth
          label={m.settings_importProvider_divingFish_username({}, { locale })}
          value={divingFishConfig?.username ?? ''}
          onChange={(e) => {
            setDivingFishConfig({
              ...divingFishConfig,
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
              qq: e.target.value,
            })
          }}
          data-attr="diving-fish-profile.qq"
          error={invalidReason === 'excessive'}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
        />

        {busy && (
          <div className="w-full flex justify-center items-center py-4 bg-white/70 rounded-[inherit] absolute inset-0 z-100 backdrop-blur-sm">
            <CircularProgress size="1rem" />
          </div>
        )}
      </DialogContent>

      <DialogActions>
        <Button onClick={onClose}>{m.ratingCalculator_io_import_divingFish_close({}, { locale })}</Button>
        <Button
          onClick={asyncHandler(async () => {
            setBusy(true)
            try {
              if (invalidReason) {
                toast.error(m.ratingCalculator_io_import_divingFish_invalidProfile({}, { locale }))
                return
              }
              await fetchDivingFish(await loadCatalog(), divingFishConfig!, repository, {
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
                    // Rows the player hid on Diving-Fish: said apart, as nothing here can import them
                    maskedRowsNotice(job, locale),
                    // Impossible scores the server rejected (meta#82)
                    impossibleScoresNotice(jobImpossibleScoreCount(job), locale),
                  ]
                    .filter(Boolean)
                    .join(' '),
                serverError: (code) => importFailureMessage(code, locale),
                error: (error) => m.ratingCalculator_io_import_divingFish_error({ error }, { locale }),
                cancelled: m.ratingCalculator_io_import_review_cancelled({}, { locale }),
              })
              onClose()
            } finally {
              setBusy(false)
            }
          })}
          disabled={busy}
          variant="contained"
        >
          {busy ? (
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
  const [open, setOpen] = useState(false)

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
            <span className="flex gap-1">
              <ImportRegionSupportTag region="cn" />
            </span>
          }
        />
      </MenuItem>

      <Dialog onClose={handleClose} open={open}>
        <ImportDivingFishDialogContent onClose={handleClose} />
      </Dialog>
    </>
  )
}
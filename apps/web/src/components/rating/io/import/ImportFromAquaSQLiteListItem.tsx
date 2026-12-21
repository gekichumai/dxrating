import { useCompleteSongCatalog } from '@/catalog/CatalogContext'
import { normalizeAquaSqliteRows, type ImportWarning, type SongCatalog } from '@gekichumai/maimai-domain'
import {
  Alert,
  AlertTitle,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  List,
  ListItem,
  ListItemAvatar,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  MenuItem,
} from '@mui/material'
import { type FC, useCallback, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import sqljs, { type Database } from 'sql.js'
// The binary of the installed sql.js, served with the app: sql.js.org only hosts the latest build, under another
// name than the browser build of the package asks for (sql-wasm-browser.wasm), and the versions must match.
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url'
import IconMdiDatabase from '~icons/mdi/database'
import { type FlattenedSheet, useSheets } from '../../../../songs'
import { type AquaUser, readAquaGamePlays, readAquaUsers } from '../../../../utils/aquaDB'
import { formatErrorMessage } from '../../../../utils/formatErrorMessage'
import { FadedImage } from '../../../global/FadedImage'
import { SheetListItemContent } from '../../../sheet/SheetListItem'
import { useWebHaptics } from 'web-haptics/react'
import type { PlayEntry } from '../../RatingCalculatorAddEntryForm'
import { useScoreRepository } from '@/models/scores/useScoreRepository'
import { importResultToPlayEntries } from './importResultToPlayEntries'
import { createRatingImportTracker } from '@/lib/analytics'
import {
  announceImportLeftOut,
  cloudImportErrorMessage,
  importFileEntries,
  impossibleScoreCount,
  impossibleScoresNotice,
} from './cloudImport'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { asyncHandler, reportRejection } from '@/lib/rejections'

export const ImportFromAquaSQLiteListItem: FC<{
  onClose: () => void
}> = ({ onClose }) => {
  const locale = useLocale()
  const [db, setDb] = useState<Database | null>(null)
  const handleClose = useCallback(() => {
    setDb(null)
    onClose()
  }, [onClose])

  return (
    <>
      {db && (
        <Dialog open={true} onClose={handleClose}>
          <ImportFromAquaSQLiteDatabaseContent db={db} onClose={handleClose} />
        </Dialog>
      )}

      <MenuItem
        color="primary"
        onClick={() => {
          toast.promise(
            new Promise((resolve, reject) => {
              const fileInput = document.createElement('input')
              fileInput.type = 'file'
              fileInput.accept = '.sqlite'

              const onChange = async () => {
                const file = fileInput.files?.[0]
                if (!file) {
                  return reject('No file selected')
                }

                const SQL = await sqljs({
                  locateFile: () => sqlWasmUrl,
                })

                const r = new FileReader()
                r.onload = () => {
                  if (r.result === null || typeof r.result === 'string') {
                    return reject(
                      `Failed to load file: unknown error: no result received from FileReader (typeof: ${typeof r.result})`,
                    )
                  }
                  try {
                    console.info(`Loaded file: ${file.name}`, r.result)
                    const uints = new Uint8Array(r.result)
                    console.log(`Size: ${uints.length}`)
                    const db = new SQL.Database(uints)
                    setDb(db)
                    resolve('Database loaded.')
                  } catch (e) {
                    console.error(e)
                    reject(`Failed to load file: ${e}`)
                  }
                }
                r.onerror = () => {
                  reject(`Failed to load file: ${r.error}`)
                }
                r.readAsArrayBuffer(file)
              }

              fileInput.addEventListener('change', () => {
                onChange().catch(reject)
              })
              fileInput.addEventListener('cancel', () => {
                reject('User cancelled file selection')
              })
              fileInput.click()
            }),
            {
              loading: m.ratingCalculator_io_import_aquaSqlite_loadingDb({}, { locale }),
              success: m.ratingCalculator_io_import_aquaSqlite_loadedDb({}, { locale }),
              error: m.ratingCalculator_io_import_aquaSqlite_loadDbFailed({}, { locale }),
            },
          )
        }}
      >
        <ListItemIcon>
          <IconMdiDatabase />
        </ListItemIcon>
        <ListItemText
          primary={m.ratingCalculator_io_import_aquaSqlite_title({}, { locale })}
          secondary={m.global_deprecated({}, { locale })}
        />
      </MenuItem>
    </>
  )
}

type AquaFilteredMappedEntry = {
  entry: PlayEntry
  sheet: FlattenedSheet
}

const ImportFromAquaSQLiteDatabaseContent: FC<{
  db: Database
  onClose?: () => void
}> = ({ db, onClose }) => {
  const locale = useLocale()
  const repository = useScoreRepository()
  const haptic = useWebHaptics()
  const readUsers = useMemo((): { users: AquaUser[]; error?: unknown } => {
    try {
      return { users: readAquaUsers(db) }
    } catch (error) {
      return { users: [], error }
    }
  }, [db])
  const { users } = readUsers
  useEffect(() => {
    if (!('error' in readUsers)) return
    toast.error(m.ratingCalculator_io_import_aquaSqlite_readUsersFailed({ error: formatErrorMessage(readUsers.error) }))
    console.error('Failed to read users from Aqua SQLite database', readUsers.error)
  }, [readUsers])
  const [selectedUser, setSelectedUser] = useState<AquaUser | null>(null)
  const { data: sheets } = useSheets()
  const catalog = useCompleteSongCatalog()
  const { records, warnings } = useMemo(() => {
    if (!selectedUser) return { records: [], warnings: [] }
    if (!sheets || !catalog) return { records: [], warnings: [] }

    return getUserGamePlays(db, selectedUser, sheets, catalog)
  }, [catalog, db, selectedUser, sheets])

  const mode = !selectedUser ? 'select-user' : 'confirm-import'

  return (
    <>
      <DialogTitle className="flex flex-col items-start">
        <div>{m.ratingCalculator_io_import_aquaSqlite_dialogTitle({}, { locale })}</div>
        <div className="text-sm text-secondary">
          {mode === 'select-user'
            ? m.ratingCalculator_io_import_aquaSqlite_selectUser({}, { locale })
            : m.ratingCalculator_io_import_aquaSqlite_confirmImport({}, { locale })}
        </div>
      </DialogTitle>

      <DialogContent>
        {mode === 'select-user' ? (
          <List className="b-1 b-solid b-gray-200 rounded-lg !py-0 overflow-hidden">
            {users.flatMap((user, i) => [
              <ListItemButton key={user.id} onClick={() => setSelectedUser(user)} className="flex gap-2">
                <ListItemAvatar>
                  <FadedImage
                    src={`https://shama.dxrating.net/assetbundle/icon/ui_icon_${String(user.icon_id).padStart(6, '0')}.png`}
                    alt={m.ratingCalculator_io_import_aquaSqlite_userIconAlt({ name: user.user_name }, { locale })}
                    className="w-16 h-16 rounded-md bg-gray-400"
                  />
                </ListItemAvatar>
                <ListItemText
                  primary={user.user_name}
                  secondary={`${m.ratingCalculator_table_headers_rating({}, { locale })} ${user.highest_rating}`}
                  secondaryTypographyProps={{ className: 'num' }}
                />
              </ListItemButton>,

              i !== users.length - 1 && <Divider component="li" key={`divider-after-${user.id}`} />,
            ])}
          </List>
        ) : (
          <div className="flex flex-col">
            {warnings.length > 0 && (
              <Alert severity="warning" className="mb-4">
                <AlertTitle>{m.global_warnings({}, { locale })}</AlertTitle>

                <ul className="list-disc list-inside">
                  {warnings.map((warning, index) => (
                    <li key={`${warning.code}-${index}`}>
                      {warning.code === 'sheet-not-found'
                        ? m.ratingCalculator_io_import_aquaSqlite_sheetNotFound({}, { locale })
                        : warning.message}{' '}
                      <code className="bg-gray-2 px-1 py-0.5 rounded-sm b-1 b-solid b-gray-3">
                        {formatAquaWarningRow(warning)}
                      </code>
                    </li>
                  ))}
                </ul>
              </Alert>
            )}

            <List className="b-1 b-solid b-gray-200 rounded-lg overflow-hidden !p-1 space-y-1">
              {records.map((record) => (
                <ListItem className="flex flex-col gap-2 w-full bg-gray-2 p-1 rounded-md" key={record.entry.sheetId}>
                  <div className="w-full">
                    <SheetListItemContent sheet={record.sheet} />
                  </div>

                  <div className="text-sm self-end">{record.entry.achievementRate}%</div>
                </ListItem>
              ))}
            </List>
          </div>
        )}
      </DialogContent>

      {mode === 'confirm-import' && (
        <DialogActions>
          <Button onClick={() => setSelectedUser(null)}>{m.global_back({}, { locale })}</Button>
          <Button
            color="primary"
            variant="contained"
            onClick={asyncHandler(async () => {
              const analytics = createRatingImportTracker(repository.kind, 'aqua_sqlite')
              let result: Awaited<ReturnType<typeof importFileEntries>>
              try {
                result = await importFileEntries(
                  repository,
                  records.map((record) => record.entry),
                  // A cloud save keeps the Aqua user ID as the account the file claims
                  {
                    source: 'aqua-sqlite',
                    mode: 'replace',
                    claimedAccountId: String(selectedUser?.id ?? '') || undefined,
                  },
                )
              } catch (error) {
                analytics.failed('invalid_file')
                console.error(error)
                toast.error(cloudImportErrorMessage(error, locale) ?? String(formatErrorMessage(error)))
                return
              }
              // `null`: the user cancelled the preview (local save) or the merge / clear-first choice (cloud save)
              if (!result) {
                analytics.failed('cancelled_by_user')
                return
              }
              analytics.succeeded(result.count, warnings.length)

              haptic.trigger('success')?.catch(reportRejection)
              // A cloud save counts what the server took, not what was sent
              toast.success(m.ratingCalculator_io_import_aquaSqlite_success({ count: result.count }, { locale }))
              announceImportLeftOut(result, locale, (message) => toast(message))
              // Impossible scores (meta#82) never reach the save: said apart from rows that failed
              const impossible = impossibleScoresNotice(impossibleScoreCount(warnings), locale)
              if (impossible) toast(impossible)

              onClose?.()
            })}
          >
            {m.ratingCalculator_io_import_aquaSqlite_importAction({}, { locale })}
          </Button>
        </DialogActions>
      )}
    </>
  )
}

function getUserGamePlays(db: Database, selectedUser: AquaUser, sheets: FlattenedSheet[], catalog: SongCatalog) {
  const gameplays = readAquaGamePlays(db)
  const importResult = normalizeAquaSqliteRows(catalog, {
    selectedUserId: selectedUser.id,
    gameplays,
  })
  const entries = importResultToPlayEntries(importResult)
  for (const warning of importResult.warnings) {
    console.warn('[ImportFromAquaSQLiteButton]', warning.message, warning.row)
  }

  const records = entries.flatMap((entry): AquaFilteredMappedEntry[] => {
    const sheet = sheets.find((sheet) => sheet.id === entry.sheetId)
    if (!sheet) {
      console.warn('[ImportFromAquaSQLiteButton] Failed to find normalized sheet: ', entry)
      return []
    }

    return [{ entry, sheet }]
  })

  return {
    records,
    warnings: importResult.warnings,
  }
}

function formatAquaWarningRow(warning: ImportWarning): string {
  if (typeof warning.row !== 'object' || warning.row === null) return warning.message

  const row = warning.row as Record<string, unknown>
  return [
    `code=${warning.code}`,
    `music_id=${String(row.music_id)}`,
    `[${String(row.type)}, ${String(row.level)}]`,
    `achievement=${String(row.achievement)}`,
  ].join(' ')
}
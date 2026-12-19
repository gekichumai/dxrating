import {
  Alert,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  TextField,
} from '@mui/material'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type FC, useId, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import type { SupportedLocale } from '@/setup/locale'
import { useAsyncFn } from 'react-use'
import IconMdiCheck from '~icons/mdi/check'
import IconMdiContentCopy from '~icons/mdi/content-copy'
import IconMdiDelete from '~icons/mdi/delete-outline'
import IconMdiPlus from '~icons/mdi/plus'
import IconMdiDevices from '~icons/mdi/devices'
import IconMdiKey from '~icons/mdi/key-outline'
import IconMdiLinkVariant from '~icons/mdi/link-variant'
import IconMdiLock from '~icons/mdi/lock-outline'
import IconMdiEmail from '~icons/mdi/email-outline'
import IconPasskey from '~icons/material-symbols/passkey'
import aaguidData from '../../../data/passkey-aaguids.json'
import { authClient } from '../../../lib/auth-client'
import { requestQuery } from '../../../lib/query'
import { knownServerValue, type OAuthGrantDTO, type PersonalAccessTokenDTO, type SaveDTO } from '@/lib/serverTypes'
import { formatErrorMessage } from '../../../utils/formatErrorMessage'
import { hasErrorCode } from '../../auth/authLinks'
import { isAuthMailEnabled } from '../../../setup/auth-mail'
import { PasswordVisibilityAdornment } from '../../auth/PasswordVisibilityAdornment'
import { ConfirmDialog, useConfirmDialog } from '../ConfirmDialog'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { asyncHandler, reportRejection } from '@/lib/rejections'

let privateApiPromise: Promise<typeof import('@/lib/privateApi')> | undefined
const loadPrivateApi = () => (privateApiPromise ??= import('@/lib/privateApi'))

// -- Email Subsection --

/** The signed-in account's address and whether it is verified (gekichumai/meta#80) */
export interface AccountEmail {
  address: string
  verified: boolean
}

const EmailSubsection: FC<{ email: AccountEmail; headingAs: HeadingTag; idPrefix: string }> = ({
  email,
  headingAs: Heading,
  idPrefix,
}) => {
  const locale = useLocale()
  const [resendState, resend] = useAsyncFn(async () => {
    // The backend sends the link to the web's verification page in this page's language
    const { error } = await authClient.sendVerificationEmail({ email: email.address })
    if (error) {
      toast.error(
        hasErrorCode(error, 'VERIFICATION_EMAIL_NOT_ENABLED')
          ? m.auth_userProfile_email_unavailable({}, { locale })
          : m.auth_userProfile_email_resendError({ error: formatErrorMessage(error) }, { locale }),
      )
      return
    }
    toast.success(m.auth_userProfile_email_resent({}, { locale }))
  }, [email.address, locale])

  const titleId = `${idPrefix}-email-title`
  const descriptionId = `${idPrefix}-email-description`
  // Without account email nothing can verify an address: say nothing about it rather than offer a link that can't come
  const mailEnabled = isAuthMailEnabled()

  return (
    <section className="flex flex-col gap-4" aria-labelledby={titleId}>
      <div className="flex items-center gap-2">
        <IconMdiEmail className="text-lg text-fg-2" aria-hidden="true" />
        <Heading id={titleId} className="text-base font-semibold text-fg-1 m-0">
          {m.auth_userProfile_email_title({}, { locale })}
        </Heading>
      </div>
      <div className="glass-inset flex flex-wrap items-center gap-x-3 gap-y-2 py-2 px-3">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg-1" translate="no">
          {email.address}
        </span>
        {(email.verified || mailEnabled) && (
          <Chip
            label={
              email.verified
                ? m.auth_userProfile_email_verified({}, { locale })
                : m.auth_userProfile_email_unverified({}, { locale })
            }
            size="small"
            color={email.verified ? 'success' : 'warning'}
            variant="outlined"
            className="!h-5 !text-xs"
          />
        )}
      </div>
      {!email.verified && mailEnabled && (
        <>
          <p id={descriptionId} className="m-0 text-sm leading-normal text-fg-2 text-pretty">
            {m.auth_userProfile_email_unverifiedDescription({}, { locale })}
          </p>
          <Button
            onClick={asyncHandler(() => resend())}
            disabled={resendState.loading}
            aria-busy={resendState.loading || undefined}
            aria-describedby={descriptionId}
            variant="outlined"
            startIcon={resendState.loading ? <CircularProgress size="1rem" /> : undefined}
            className="!self-start"
          >
            {m.auth_userProfile_email_resend({}, { locale })}
          </Button>
        </>
      )}
    </section>
  )
}

// -- Password Subsection --

type HeadingTag = 'h2' | 'h4'

const PASSWORD_MIN_LENGTH = 8
const PASSWORD_MAX_LENGTH = 128

/** Whether the signed-in account has a password (a `credential` account), shared by everything that changes it */
const hasPasswordQuery = (userId: string | undefined) =>
  // An account made with a passkey or a social provider has no password: it sets a first one, with no current password
  // to give. If the accounts can't be read, the change form stays (the server refuses whichever doesn't apply).
  requestQuery('has-password', { user: userId ?? null }, async () => {
    const { data, error } = await authClient.listAccounts()
    if (error) throw error
    return data.some((account) => account.providerId === 'credential')
  })

const PasswordSubsection: FC<{ idPrefix: string; headingAs: HeadingTag; userId: string | undefined }> = ({
  idPrefix,
  headingAs: Heading,
  userId,
}) => {
  const locale = useLocale()
  const queryClient = useQueryClient()
  const passwordQuery = useMemo(() => hasPasswordQuery(userId), [userId])
  const hasPasswordKey = passwordQuery.queryKey
  const { data: hasPassword = true, isPending: accountsPending } = useQuery(passwordQuery)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [visiblePasswords, setVisiblePasswords] = useState({ current: false, new: false, confirm: false })

  // Required-field errors appear after the first submit attempt; the mismatch shows as soon as both fields differ
  const [attempted, setAttempted] = useState(false)
  const currentRef = useRef<HTMLInputElement>(null)
  const newRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)

  const mismatch = confirmPassword.length > 0 && newPassword !== confirmPassword
  const currentMissing = hasPassword && attempted && currentPassword.length === 0
  const newMissing = attempted && newPassword.length === 0
  const newLengthError =
    attempted && newPassword.length > 0
      ? newPassword.length < PASSWORD_MIN_LENGTH
        ? m.auth_form_validation_passwordMinLength({}, { locale })
        : newPassword.length > PASSWORD_MAX_LENGTH
          ? m.auth_form_validation_passwordMaxLength({}, { locale })
          : undefined
      : undefined
  const confirmMissing = attempted && confirmPassword.length === 0
  const newValid = newPassword.length >= PASSWORD_MIN_LENGTH && newPassword.length <= PASSWORD_MAX_LENGTH
  const canSubmit = (!hasPassword || currentPassword.length > 0) && newValid && confirmPassword.length > 0 && !mismatch

  const resetFields = () => {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setAttempted(false)
  }

  const [changeState, handleChange] = useAsyncFn(async () => {
    if (!hasPassword) {
      const { error } = await authClient.setInitialPassword({ newPassword })
      if (error) {
        toast.error(m.auth_userProfile_password_setError({ error: error.message ?? '' }, { locale }))
        // Set from another tab meanwhile: show the change form
        if (error.code === 'PASSWORD_ALREADY_SET')
          queryClient.invalidateQueries({ queryKey: hasPasswordKey }).catch(reportRejection)
        return
      }
      toast.success(m.auth_userProfile_password_setSuccess({}, { locale }))
      resetFields()
      queryClient.setQueryData(hasPasswordKey, true)
      return
    }
    const { error } = await authClient.changePassword({
      currentPassword,
      newPassword,
      revokeOtherSessions: true,
    })
    if (error) {
      toast.error(m.auth_userProfile_password_error({ error: error.message ?? '' }, { locale }))
      return
    }
    toast.success(m.auth_userProfile_password_success({}, { locale }))
    resetFields()
  }, [hasPassword, currentPassword, newPassword, locale, queryClient, hasPasswordKey])

  const togglePasswordVisibility = (field: keyof typeof visiblePasswords) => {
    setVisiblePasswords((visible) => ({ ...visible, [field]: !visible[field] }))
  }

  const titleId = `${idPrefix}-password-settings-title`
  const descriptionId = `${idPrefix}-password-settings-description`
  const currentPasswordId = `${idPrefix}-current-password`
  const newPasswordId = `${idPrefix}-new-password`
  const confirmPasswordId = `${idPrefix}-confirm-password`

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <IconMdiLock className="text-lg text-fg-2" aria-hidden="true" />
        <Heading id={titleId} className="text-base font-semibold text-fg-1 m-0">
          {m.auth_userProfile_password_title({}, { locale })}
        </Heading>
      </div>
      {accountsPending ? (
        <div className="flex justify-center py-4">
          <CircularProgress size="1.5rem" />
        </div>
      ) : (
        <form
          aria-labelledby={titleId}
          aria-describedby={hasPassword ? undefined : descriptionId}
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (changeState.loading) return
            if (!canSubmit) {
              setAttempted(true)
              // Focus the first field that needs attention
              if (hasPassword && currentPassword.length === 0) currentRef.current?.focus()
              else if (!newValid) newRef.current?.focus()
              else confirmRef.current?.focus()
              return
            }
            handleChange().catch(reportRejection)
          }}
          noValidate
        >
          {hasPassword ? (
            <TextField
              id={currentPasswordId}
              name="current-password"
              label={m.auth_userProfile_password_current({}, { locale })}
              type={visiblePasswords.current ? 'text' : 'password'}
              inputRef={currentRef}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              error={currentMissing}
              helperText={currentMissing ? m.auth_userProfile_password_currentRequired({}, { locale }) : undefined}
              size="small"
              fullWidth
              autoComplete="current-password"
              required
              InputProps={{
                endAdornment: (
                  <PasswordVisibilityAdornment
                    visible={visiblePasswords.current}
                    fieldLabel={m.auth_userProfile_password_current({}, { locale })}
                    inputId={currentPasswordId}
                    onToggle={() => togglePasswordVisibility('current')}
                  />
                ),
              }}
            />
          ) : (
            <p id={descriptionId} className="m-0 text-sm leading-normal text-fg-2 text-pretty">
              {m.auth_userProfile_password_setDescription({}, { locale })}
            </p>
          )}
          <TextField
            id={newPasswordId}
            name="new-password"
            label={m.auth_userProfile_password_new({}, { locale })}
            type={visiblePasswords.new ? 'text' : 'password'}
            inputRef={newRef}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            error={newMissing || !!newLengthError}
            helperText={
              newMissing
                ? m.auth_userProfile_password_newRequired({}, { locale })
                : (newLengthError ?? m.auth_form_passwordHint({}, { locale }))
            }
            size="small"
            fullWidth
            autoComplete="new-password"
            required
            InputProps={{
              endAdornment: (
                <PasswordVisibilityAdornment
                  visible={visiblePasswords.new}
                  fieldLabel={m.auth_userProfile_password_new({}, { locale })}
                  inputId={newPasswordId}
                  onToggle={() => togglePasswordVisibility('new')}
                />
              ),
            }}
          />
          <TextField
            id={confirmPasswordId}
            name="confirm-password"
            label={m.auth_userProfile_password_confirm({}, { locale })}
            type={visiblePasswords.confirm ? 'text' : 'password'}
            inputRef={confirmRef}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            size="small"
            fullWidth
            error={mismatch || confirmMissing}
            helperText={
              mismatch
                ? m.auth_userProfile_password_mismatch({}, { locale })
                : confirmMissing
                  ? m.auth_userProfile_password_confirmRequired({}, { locale })
                  : undefined
            }
            autoComplete="new-password"
            required
            InputProps={{
              endAdornment: (
                <PasswordVisibilityAdornment
                  visible={visiblePasswords.confirm}
                  fieldLabel={m.auth_userProfile_password_confirm({}, { locale })}
                  inputId={confirmPasswordId}
                  onToggle={() => togglePasswordVisibility('confirm')}
                />
              ),
            }}
          />
          <Button
            type="submit"
            disabled={changeState.loading}
            aria-busy={changeState.loading || undefined}
            variant="contained"
            className="!self-start"
          >
            {changeState.loading ? (
              <CircularProgress size="1.25rem" color="inherit" aria-label={m.auth_userProfile_saving({}, { locale })} />
            ) : hasPassword ? (
              m.auth_userProfile_password_save({}, { locale })
            ) : (
              m.auth_userProfile_password_set({}, { locale })
            )}
          </Button>
        </form>
      )}
    </div>
  )
}

// -- Passkeys Subsection --

// AAGUID database from https://github.com/passkeydeveloper/passkey-authenticator-aaguids
const aaguids = aaguidData as Record<string, { name: string; icon?: string }>

function getPasskeyInfo(passkey: PasskeyItem, locale: SupportedLocale): { name: string; icon?: string } {
  const entry = passkey.aaguid ? aaguids[passkey.aaguid] : undefined
  const name =
    passkey.name ||
    entry?.name ||
    (passkey.deviceType === 'singleDevice'
      ? m.auth_userProfile_passkeys_fallbackSecurityKey({}, { locale })
      : m.auth_userProfile_passkeys_fallbackPasskey({}, { locale }))
  return { name, icon: entry?.icon }
}

interface PasskeyItem {
  id: string
  name?: string | null
  createdAt: Date
  aaguid?: string | null
  deviceType?: string | null
}

// Client-only: the passkey list is fetched after mount, so formatting in the viewer's locale and time zone is safe here
const PasskeyCreatedDate: FC<{ createdAt: Date }> = ({ createdAt }) => {
  const locale = useLocale()
  const formattedDate = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(createdAt)),
    [createdAt, locale],
  )

  return (
    <span className="text-xs text-fg-2">
      {m.auth_userProfile_passkeys_created({ date: formattedDate }, { locale })}
    </span>
  )
}

const PasskeysSubsection: FC<{ headingAs: HeadingTag; userId: string | undefined }> = ({
  headingAs: Heading,
  userId,
}) => {
  const locale = useLocale()
  const confirmDelete = useConfirmDialog()

  const {
    data: passkeys = [],
    isLoading: loading,
    refetch,
  } = useQuery(
    requestQuery('passkeys', { user: userId ?? null }, async () => {
      const res = await authClient.passkey.listUserPasskeys()
      return (res.data ?? []) as PasskeyItem[]
    }),
  )

  const [addState, handleAdd] = useAsyncFn(async () => {
    const res = await authClient.passkey.addPasskey()
    if (res.error) {
      toast.error(m.auth_userProfile_passkeys_error({ error: formatErrorMessage(res.error) }, { locale }))
      return
    }
    toast.success(m.auth_userProfile_passkeys_added({}, { locale }))
    refetch().catch(reportRejection)
  }, [refetch, locale])

  const handleDelete = async (id: string) => {
    const confirmed = await confirmDelete.confirm()
    if (!confirmed) return
    try {
      await authClient.passkey.deletePasskey({ id })
      toast.success(m.auth_userProfile_passkeys_deleted({}, { locale }))
      refetch().catch(reportRejection)
    } catch (e: unknown) {
      toast.error(m.auth_userProfile_passkeys_error({ error: formatErrorMessage(e) }, { locale }))
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <ConfirmDialog
        open={confirmDelete.open}
        title={m.auth_userProfile_passkeys_confirmDeleteTitle({}, { locale })}
        description={m.auth_userProfile_passkeys_confirmDeleteDescription({}, { locale })}
        confirmLabel={m.auth_userProfile_passkeys_confirmDeleteButton({}, { locale })}
        confirmColor="error"
        cancelLabel={m.auth_userProfile_confirmCancel({}, { locale })}
        onConfirm={confirmDelete.onConfirm}
        onCancel={confirmDelete.onCancel}
      />

      <div className="flex items-center gap-2">
        <IconPasskey className="text-lg text-fg-2" aria-hidden="true" />
        <Heading className="text-base font-semibold text-fg-1 m-0">
          {m.auth_userProfile_passkeys_title({}, { locale })}
        </Heading>
      </div>

      {loading ? (
        <div className="flex justify-center py-4">
          <CircularProgress size="1.5rem" />
        </div>
      ) : passkeys.length === 0 ? (
        <p className="text-sm text-fg-2 m-0">{m.auth_userProfile_passkeys_empty({}, { locale })}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {passkeys.map((pk) => {
            const info = getPasskeyInfo(pk, locale)
            return (
              <div key={pk.id} className="glass-inset flex items-center gap-3 py-2 px-3">
                {info.icon ? (
                  <img src={info.icon} alt="" className="size-5 shrink-0" />
                ) : (
                  <IconPasskey className="text-lg text-fg-2 shrink-0" aria-hidden="true" />
                )}
                <div className="flex flex-col flex-1 min-w-0">
                  <span className="text-sm font-semibold text-fg-1 truncate">{info.name}</span>
                  <PasskeyCreatedDate createdAt={pk.createdAt} />
                </div>
                <IconButton
                  size="small"
                  onClick={asyncHandler(() => handleDelete(pk.id))}
                  aria-label={m.auth_userProfile_passkeys_deleteNamed({ name: info.name }, { locale })}
                  title={m.auth_userProfile_passkeys_deleteNamed({ name: info.name }, { locale })}
                  className="!text-danger"
                >
                  <IconMdiDelete className="text-lg" aria-hidden="true" />
                </IconButton>
              </div>
            )
          })}
        </div>
      )}

      <Button
        onClick={asyncHandler(handleAdd)}
        disabled={addState.loading}
        variant="outlined"
        startIcon={addState.loading ? <CircularProgress size="1rem" /> : <IconMdiPlus />}
        className="!self-start"
      >
        {m.auth_userProfile_passkeys_add({}, { locale })}
      </Button>
    </div>
  )
}

// -- Active Devices Subsection --

interface SessionItem {
  id: string
  token: string
  ipAddress?: string | null
  userAgent?: string | null
  createdAt: Date
}

function parseUserAgent(ua: string | null | undefined, locale: SupportedLocale): string {
  if (!ua) return m.auth_userProfile_devices_unknownDevice({}, { locale })

  let browser: string = m.auth_userProfile_devices_unknownBrowser({}, { locale })
  if (ua.includes('Firefox/')) browser = 'Firefox'
  else if (ua.includes('Edg/')) browser = 'Edge'
  else if (ua.includes('Chrome/')) browser = 'Chrome'
  else if (ua.includes('Safari/') && !ua.includes('Chrome')) browser = 'Safari'

  let os = ''
  if (ua.includes('Windows')) os = 'Windows'
  else if (ua.includes('Mac OS')) os = 'macOS'
  else if (ua.includes('Android')) os = 'Android'
  else if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS'
  else if (ua.includes('Linux')) os = 'Linux'

  return os ? m.auth_userProfile_devices_browserOnOs({ browser, os }, { locale }) : browser
}

const DevicesSubsection: FC<{ currentSessionToken?: string; headingAs: HeadingTag; userId: string | undefined }> = ({
  currentSessionToken,
  headingAs: Heading,
  userId,
}) => {
  const locale = useLocale()
  const confirmRevoke = useConfirmDialog()

  const {
    data: sessions = [],
    isLoading: loading,
    refetch,
  } = useQuery(
    requestQuery('sessions', { user: userId ?? null }, async () => {
      const res = await authClient.listSessions()
      return (res.data ?? []) as SessionItem[]
    }),
  )

  const handleRevoke = async (token: string) => {
    const confirmed = await confirmRevoke.confirm()
    if (!confirmed) return
    try {
      await authClient.revokeSession({ token })
      toast.success(m.auth_userProfile_devices_revoked({}, { locale }))
      refetch().catch(reportRejection)
    } catch (e: unknown) {
      toast.error(m.auth_userProfile_devices_error({ error: formatErrorMessage(e) }, { locale }))
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <ConfirmDialog
        open={confirmRevoke.open}
        title={m.auth_userProfile_devices_confirmRevokeTitle({}, { locale })}
        description={m.auth_userProfile_devices_confirmRevokeDescription({}, { locale })}
        confirmLabel={m.auth_userProfile_devices_confirmRevokeButton({}, { locale })}
        cancelLabel={m.auth_userProfile_confirmCancel({}, { locale })}
        onConfirm={confirmRevoke.onConfirm}
        onCancel={confirmRevoke.onCancel}
      />

      <div className="flex items-center gap-2">
        <IconMdiDevices className="text-lg text-fg-2" aria-hidden="true" />
        <Heading className="text-base font-semibold text-fg-1 m-0">
          {m.auth_userProfile_devices_title({}, { locale })}
        </Heading>
      </div>

      {loading ? (
        <div className="flex justify-center py-4">
          <CircularProgress size="1.5rem" />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {sessions.map((session) => {
            const isCurrent = session.token === currentSessionToken
            return (
              <div key={session.id} className="glass-inset flex items-center gap-3 py-2 px-3">
                <IconMdiDevices className="text-lg text-fg-2 shrink-0" aria-hidden="true" />
                <div className="flex flex-col flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-fg-1 truncate">
                      {parseUserAgent(session.userAgent, locale)}
                    </span>
                    {isCurrent && (
                      <Chip
                        label={m.auth_userProfile_devices_current({}, { locale })}
                        size="small"
                        color="success"
                        variant="outlined"
                        className="!h-5 !text-xs"
                      />
                    )}
                  </div>
                  <span className="text-xs text-fg-2 num">
                    {session.ipAddress || m.auth_userProfile_devices_unknownIp({}, { locale })}
                  </span>
                </div>
                {!isCurrent && (
                  <Button
                    size="small"
                    onClick={asyncHandler(() => handleRevoke(session.token))}
                    variant="text"
                    className="!text-xs !shrink-0"
                  >
                    {m.auth_userProfile_devices_revoke({}, { locale })}
                  </Button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// -- Personal Access Tokens Subsection --

type PatScope = 'scores:read' | 'imports:trigger' | 'scores:write'

const formatPatDate = (iso: string, locale: SupportedLocale): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso))

const CreateTokenDialog: FC<{
  open: boolean
  userId: string
  saves: readonly SaveDTO[]
  onClose: () => void
  onCreated: () => Promise<unknown>
}> = ({ open, userId, saves, onClose, onCreated }) => {
  const locale = useLocale()
  const titleId = useId()
  const [name, setName] = useState('')
  const [readScope, setReadScope] = useState(true)
  const [importScope, setImportScope] = useState(true)
  const [writeScope, setWriteScope] = useState(false)
  const [pinnedSaveId, setPinnedSaveId] = useState('')
  const [expiresInDays, setExpiresInDays] = useState<number>(90)
  const [submitting, setSubmitting] = useState(false)
  const [createdPlaintext, setCreatedPlaintext] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const activeRequestRef = useRef<symbol | null>(null)
  const latestUserIdRef = useRef(userId)
  latestUserIdRef.current = userId

  const resetAndClose = () => {
    activeRequestRef.current = null
    setName('')
    setReadScope(true)
    setImportScope(true)
    setWriteScope(false)
    setPinnedSaveId('')
    setExpiresInDays(90)
    setCreatedPlaintext(null)
    setCopied(false)
    onClose()
  }

  const selectedScopes = useMemo(() => {
    const scopes: PatScope[] = []
    if (readScope) scopes.push('scores:read')
    if (importScope) scopes.push('imports:trigger')
    if (writeScope) scopes.push('scores:write')
    return scopes
  }, [readScope, importScope, writeScope])

  const handleSubmit = async () => {
    const trimmed = name.trim()
    if (!trimmed || selectedScopes.length === 0) return
    const targetUserId = userId
    const requestToken = Symbol()
    activeRequestRef.current = requestToken
    setSubmitting(true)
    try {
      const { privateApiClientFor } = await loadPrivateApi()
      const result = await privateApiClientFor(targetUserId).tokens.create({
        name: trimmed,
        scopes: selectedScopes,
        pinnedSaveId: pinnedSaveId || null,
        expiresInDays: expiresInDays === 0 ? null : expiresInDays,
      })
      if (activeRequestRef.current !== requestToken || latestUserIdRef.current !== targetUserId) return
      setCreatedPlaintext(result.plaintextToken)
      await onCreated()
    } catch (e: unknown) {
      if (activeRequestRef.current !== requestToken || latestUserIdRef.current !== targetUserId) return
      toast.error(m.auth_userProfile_tokens_error({ error: formatErrorMessage(e) }, { locale }))
    } finally {
      if (activeRequestRef.current === requestToken) {
        activeRequestRef.current = null
        setSubmitting(false)
      }
    }
  }

  const handleCopy = async () => {
    if (!createdPlaintext) return
    try {
      await navigator.clipboard.writeText(createdPlaintext)
      setCopied(true)
    } catch (e: unknown) {
      toast.error(m.auth_userProfile_tokens_error({ error: formatErrorMessage(e) }, { locale }))
    }
  }

  return (
    <Dialog
      open={open}
      onClose={(_event, reason) => {
        if (submitting && (reason === 'backdropClick' || reason === 'escapeKeyDown')) return
        resetAndClose()
      }}
      maxWidth="sm"
      fullWidth
      aria-labelledby={titleId}
    >
      <DialogTitle id={titleId} className="!text-lg !font-semibold !leading-snug !text-fg-1">
        {createdPlaintext
          ? m.auth_userProfile_tokens_createdTitle({}, { locale })
          : m.auth_userProfile_tokens_createTitle({}, { locale })}
      </DialogTitle>
      <DialogContent className="flex flex-col gap-4 !pt-2">
        {createdPlaintext ? (
          <>
            <p className="m-0 text-sm text-fg-2 leading-normal text-pretty">
              {m.auth_userProfile_tokens_createdWarning({}, { locale })}
            </p>
            <div className="glass-inset flex items-center gap-2 py-2.5 px-3">
              <code className="flex-1 min-w-0 break-all text-xs font-mono text-fg-1 select-all" translate="no">
                {createdPlaintext}
              </code>
              <Button
                size="small"
                variant="outlined"
                onClick={asyncHandler(handleCopy)}
                startIcon={copied ? <IconMdiCheck /> : <IconMdiContentCopy />}
                className="!shrink-0"
              >
                {copied
                  ? m.auth_userProfile_tokens_copied({}, { locale })
                  : m.auth_userProfile_tokens_copy({}, { locale })}
              </Button>
            </div>
          </>
        ) : (
          <>
            <TextField
              label={m.auth_userProfile_tokens_nameLabel({}, { locale })}
              placeholder={m.auth_userProfile_tokens_namePlaceholder({}, { locale })}
              value={name}
              onChange={(e) => setName(e.target.value)}
              inputProps={{ maxLength: 64 }}
              size="small"
              fullWidth
            />

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-fg-2">
                {m.auth_userProfile_tokens_scopesLabel({}, { locale })}
              </span>
              <div className="flex flex-col gap-1">
                <FormControlLabel
                  control={
                    <Checkbox size="small" checked={readScope} onChange={(e) => setReadScope(e.target.checked)} />
                  }
                  label={
                    <span className="flex flex-col">
                      <span className="text-sm font-mono font-semibold text-fg-1" translate="no">
                        {m.auth_userProfile_tokens_scopeRead({}, { locale })}
                      </span>
                      <span className="text-xs text-fg-2">
                        {m.auth_userProfile_tokens_scopeReadHelp({}, { locale })}
                      </span>
                    </span>
                  }
                  className="!items-start"
                />
                <FormControlLabel
                  control={
                    <Checkbox size="small" checked={importScope} onChange={(e) => setImportScope(e.target.checked)} />
                  }
                  label={
                    <span className="flex flex-col">
                      <span className="text-sm font-mono font-semibold text-fg-1" translate="no">
                        {m.auth_userProfile_tokens_scopeImport({}, { locale })}
                      </span>
                      <span className="text-xs text-fg-2">
                        {m.auth_userProfile_tokens_scopeImportHelp({}, { locale })}
                      </span>
                    </span>
                  }
                  className="!items-start"
                />
                <FormControlLabel
                  control={
                    <Checkbox size="small" checked={writeScope} onChange={(e) => setWriteScope(e.target.checked)} />
                  }
                  label={
                    <span className="flex flex-col">
                      <span className="text-sm font-mono font-semibold text-fg-1" translate="no">
                        {m.auth_userProfile_tokens_scopeWrite({}, { locale })}
                      </span>
                      <span className="text-xs text-fg-2">
                        {m.auth_userProfile_tokens_scopeWriteHelp({}, { locale })}
                      </span>
                    </span>
                  }
                  className="!items-start"
                />
              </div>
              <p className="m-0 text-xs text-fg-3 leading-normal">
                {m.auth_userProfile_tokens_destructiveBanNote({}, { locale })}
              </p>
            </div>

            <TextField
              select
              label={m.auth_userProfile_tokens_pinnedSaveLabel({}, { locale })}
              value={pinnedSaveId}
              onChange={(e) => setPinnedSaveId(e.target.value)}
              size="small"
              fullWidth
            >
              <MenuItem value="">{m.auth_userProfile_tokens_allSaves({}, { locale })}</MenuItem>
              {saves.map((save) => (
                <MenuItem key={save.id} value={save.id}>
                  {save.name} ({String(save.region).toUpperCase()})
                </MenuItem>
              ))}
            </TextField>

            <TextField
              select
              label={m.auth_userProfile_tokens_expiresLabel({}, { locale })}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Number(e.target.value))}
              size="small"
              fullWidth
            >
              <MenuItem value={30}>{m.auth_userProfile_tokens_expires30d({}, { locale })}</MenuItem>
              <MenuItem value={90}>{m.auth_userProfile_tokens_expires90d({}, { locale })}</MenuItem>
              <MenuItem value={365}>{m.auth_userProfile_tokens_expires365d({}, { locale })}</MenuItem>
              <MenuItem value={0}>{m.auth_userProfile_tokens_expiresNever({}, { locale })}</MenuItem>
            </TextField>
          </>
        )}
      </DialogContent>
      <DialogActions className="!px-4 !pb-4 !gap-1">
        {createdPlaintext ? (
          <Button onClick={resetAndClose} variant="contained">
            {m.auth_userProfile_tokens_done({}, { locale })}
          </Button>
        ) : (
          <>
            <Button onClick={resetAndClose} color="inherit" disabled={submitting}>
              {m.auth_userProfile_confirmCancel({}, { locale })}
            </Button>
            <Button
              onClick={asyncHandler(handleSubmit)}
              variant="contained"
              disabled={submitting || name.trim().length === 0 || selectedScopes.length === 0}
            >
              {submitting
                ? m.auth_userProfile_tokens_creating({}, { locale })
                : m.auth_userProfile_tokens_submit({}, { locale })}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  )
}

const PersonalAccessTokensSubsection: FC<{
  headingAs: HeadingTag
  idPrefix: string
  userId: string | undefined
}> = ({ headingAs: Heading, idPrefix, userId }) => {
  const locale = useLocale()
  const titleId = `${idPrefix}-tokens-title`
  const [createOpen, setCreateOpen] = useState(false)
  const [dialogEpoch, setDialogEpoch] = useState(0)
  const [pendingRevoke, setPendingRevoke] = useState<PersonalAccessTokenDTO | null>(null)
  const confirmRevoke = useConfirmDialog()

  const {
    data: tokens = [],
    isLoading: loading,
    refetch,
  } = useQuery({
    ...requestQuery('personalTokens', { user: userId ?? null }, async () => {
      if (!userId) return [] as PersonalAccessTokenDTO[]
      try {
        const { privateApiClientFor } = await loadPrivateApi()
        const res = await privateApiClientFor(userId).tokens.list()
        return res.tokens
      } catch {
        return [] as PersonalAccessTokenDTO[]
      }
    }),
    enabled: Boolean(userId),
  })

  const { data: saves = [] } = useQuery({
    ...requestQuery('personalTokenSaves', { user: userId ?? null }, async () => {
      if (!userId) return [] as SaveDTO[]
      try {
        const { privateApiClientFor } = await loadPrivateApi()
        const res = await privateApiClientFor(userId).cloudSave.saves.list()
        return res.saves
      } catch {
        return [] as SaveDTO[]
      }
    }),
    enabled: Boolean(userId) && createOpen,
  })

  const handleRevoke = async (token: PersonalAccessTokenDTO) => {
    if (!userId) return
    setPendingRevoke(token)
    const confirmed = await confirmRevoke.confirm()
    setPendingRevoke(null)
    if (!confirmed) return
    try {
      const { privateApiClientFor } = await loadPrivateApi()
      await privateApiClientFor(userId).tokens.revoke({ id: token.id })
      toast.success(m.auth_userProfile_tokens_revokedToast({}, { locale }))
      refetch().catch(reportRejection)
    } catch (e: unknown) {
      toast.error(m.auth_userProfile_tokens_error({ error: formatErrorMessage(e) }, { locale }))
    }
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby={titleId}>
      <ConfirmDialog
        open={confirmRevoke.open}
        title={m.auth_userProfile_tokens_confirmRevokeTitle({}, { locale })}
        description={m.auth_userProfile_tokens_confirmRevokeDescription(
          { name: pendingRevoke?.name ?? '' },
          { locale },
        )}
        confirmLabel={m.auth_userProfile_tokens_confirmRevokeButton({}, { locale })}
        confirmColor="error"
        cancelLabel={m.auth_userProfile_confirmCancel({}, { locale })}
        onConfirm={confirmRevoke.onConfirm}
        onCancel={confirmRevoke.onCancel}
      />

      {userId && createOpen && (
        <CreateTokenDialog
          key={`${userId}-${dialogEpoch}`}
          open={createOpen}
          userId={userId}
          saves={saves}
          onClose={() => setCreateOpen(false)}
          onCreated={() => refetch()}
        />
      )}

      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <IconMdiKey className="text-lg text-fg-2" aria-hidden="true" />
          <Heading id={titleId} className="text-base font-semibold text-fg-1 m-0">
            {m.auth_userProfile_tokens_title({}, { locale })}
          </Heading>
        </div>
        <p className="m-0 text-sm text-fg-2 leading-normal text-pretty">
          {m.auth_userProfile_tokens_description({}, { locale })}
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-4">
          <CircularProgress size="1.5rem" />
        </div>
      ) : tokens.length === 0 ? (
        <p className="text-sm text-fg-2 m-0">{m.auth_userProfile_tokens_empty({}, { locale })}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {tokens.map((token) => {
            const isRevoked = token.revokedAt !== null
            return (
              <div
                key={token.id}
                className={`glass-inset flex items-start gap-3 py-2.5 px-3 ${isRevoked ? 'opacity-60' : ''}`}
              >
                <IconMdiKey className="text-lg text-fg-2 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex flex-col flex-1 min-w-0 gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-fg-1 truncate">{token.name}</span>
                    <code className="text-xs font-mono text-fg-2 num" translate="no">
                      {token.tokenPrefix}…
                    </code>
                    {isRevoked && (
                      <Chip
                        label={m.auth_userProfile_tokens_revokedBadge({}, { locale })}
                        size="small"
                        variant="outlined"
                        className="!h-5 !text-xs"
                      />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {token.scopes.map((scope) => (
                      <Chip
                        key={String(scope)}
                        label={String(scope)}
                        size="small"
                        variant="outlined"
                        className="!h-5 !text-xs !font-mono"
                      />
                    ))}
                    <Chip
                      label={
                        token.pinnedSaveId
                          ? m.auth_userProfile_tokens_pinnedSaveChip(
                              { name: token.pinnedSaveName ?? token.pinnedSaveId },
                              { locale },
                            )
                          : m.auth_userProfile_tokens_allSaves({}, { locale })
                      }
                      size="small"
                      variant="outlined"
                      className="!h-5 !text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-fg-3">
                    <span>
                      {token.lastUsedAt
                        ? m.auth_userProfile_tokens_lastUsed(
                            { date: formatPatDate(token.lastUsedAt, locale) },
                            { locale },
                          )
                        : m.auth_userProfile_tokens_neverUsed({}, { locale })}
                    </span>
                    <span>
                      {token.expiresAt
                        ? m.auth_userProfile_tokens_expiresAt(
                            { date: formatPatDate(token.expiresAt, locale) },
                            { locale },
                          )
                        : m.auth_userProfile_tokens_noExpiry({}, { locale })}
                    </span>
                  </div>
                </div>
                {!isRevoked && (
                  <Button
                    size="small"
                    color="error"
                    onClick={asyncHandler(() => handleRevoke(token))}
                    variant="text"
                    className="!text-xs !shrink-0"
                  >
                    {m.auth_userProfile_tokens_revoke({}, { locale })}
                  </Button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {userId && (
        <Button
          onClick={() => {
            setDialogEpoch((epoch) => epoch + 1)
            setCreateOpen(true)
          }}
          variant="outlined"
          startIcon={<IconMdiPlus />}
          className="!self-start"
        >
          {m.auth_userProfile_tokens_createButton({}, { locale })}
        </Button>
      )}
    </section>
  )
}

// -- Connected OAuth Apps Subsection --

const OAuthGrantsSubsection: FC<{
  headingAs: HeadingTag
  idPrefix: string
  userId: string | undefined
}> = ({ headingAs: Heading, idPrefix, userId }) => {
  const locale = useLocale()
  const titleId = `${idPrefix}-oauth-grants-title`
  const [pendingRevoke, setPendingRevoke] = useState<OAuthGrantDTO | null>(null)
  const confirmRevoke = useConfirmDialog()

  const {
    data: grants = [],
    isLoading: loading,
    isError,
    error,
    refetch,
  } = useQuery({
    ...requestQuery('oauthGrants', { user: userId ?? null }, async () => {
      if (!userId) return [] as OAuthGrantDTO[]
      const { privateApiClientFor } = await loadPrivateApi()
      const res = await privateApiClientFor(userId).oauth.listGrants()
      return res.grants
    }),
    enabled: Boolean(userId),
  })

  const handleRevoke = async (grant: OAuthGrantDTO) => {
    if (!userId) return
    setPendingRevoke(grant)
    const confirmed = await confirmRevoke.confirm()
    setPendingRevoke(null)
    if (!confirmed) return
    try {
      const { privateApiClientFor } = await loadPrivateApi()
      await privateApiClientFor(userId).oauth.revokeGrant({ id: grant.id })
      toast.success(m.auth_userProfile_oauthGrants_revokedToast({}, { locale }))
      refetch().catch(reportRejection)
    } catch (e: unknown) {
      toast.error(m.auth_userProfile_oauthGrants_error({ error: formatErrorMessage(e) }, { locale }))
    }
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby={titleId}>
      <ConfirmDialog
        open={confirmRevoke.open}
        title={m.auth_userProfile_oauthGrants_confirmRevokeTitle({}, { locale })}
        description={m.auth_userProfile_oauthGrants_confirmRevokeDescription(
          { name: pendingRevoke?.clientName ?? '' },
          { locale },
        )}
        confirmLabel={m.auth_userProfile_oauthGrants_confirmRevokeButton({}, { locale })}
        confirmColor="error"
        cancelLabel={m.auth_userProfile_confirmCancel({}, { locale })}
        onConfirm={confirmRevoke.onConfirm}
        onCancel={confirmRevoke.onCancel}
      />

      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <IconMdiLinkVariant className="text-lg text-fg-2" aria-hidden="true" />
          <Heading id={titleId} className="text-base font-semibold text-fg-1 m-0">
            {m.auth_userProfile_oauthGrants_title({}, { locale })}
          </Heading>
        </div>
        <p className="m-0 text-sm text-fg-2 leading-normal text-pretty">
          {m.auth_userProfile_oauthGrants_description({}, { locale })}
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-4">
          <CircularProgress size="1.5rem" />
        </div>
      ) : isError ? (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={asyncHandler(() => refetch())}>
              {m.auth_userProfile_oauthGrants_retry({}, { locale })}
            </Button>
          }
        >
          {m.auth_userProfile_oauthGrants_loadError({ error: formatErrorMessage(error) }, { locale })}
        </Alert>
      ) : grants.length === 0 ? (
        <p className="text-sm text-fg-2 m-0">{m.auth_userProfile_oauthGrants_empty({}, { locale })}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {grants.map((grant) => {
            const isRevoked = grant.revokedAt !== null
            const clientBadge =
              knownServerValue(
                {
                  dcr: m.oauth_authorize_badgeDcr({}, { locale }),
                  allowlisted: m.oauth_authorize_badgeAllowlisted({}, { locale }),
                },
                grant.registrationType,
              ) ?? m.oauth_authorize_badgeUnknown({}, { locale })
            return (
              <div
                key={grant.id}
                className={`glass-inset flex items-start gap-3 py-2.5 px-3 ${isRevoked ? 'opacity-60' : ''}`}
              >
                <IconMdiLinkVariant className="text-lg text-fg-2 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex flex-col flex-1 min-w-0 gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-fg-1 truncate">{grant.clientName}</span>
                    <Chip label={clientBadge} size="small" variant="outlined" className="!h-5 !text-xs" />
                    {isRevoked && (
                      <Chip
                        label={m.auth_userProfile_oauthGrants_revokedBadge({}, { locale })}
                        size="small"
                        variant="outlined"
                        className="!h-5 !text-xs"
                      />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {grant.scopes.map((scope) => (
                      <Chip
                        key={String(scope)}
                        label={String(scope)}
                        size="small"
                        variant="outlined"
                        className="!h-5 !text-xs !font-mono"
                      />
                    ))}
                    <Chip
                      label={
                        grant.pinnedSaveId
                          ? m.auth_userProfile_oauthGrants_pinnedSaveChip(
                              { name: grant.pinnedSaveName ?? grant.pinnedSaveId },
                              { locale },
                            )
                          : m.auth_userProfile_oauthGrants_allSaves({}, { locale })
                      }
                      size="small"
                      variant="outlined"
                      className="!h-5 !text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-fg-3">
                    <span>
                      {m.auth_userProfile_oauthGrants_createdAt(
                        { date: formatPatDate(grant.createdAt, locale) },
                        { locale },
                      )}
                    </span>
                    <span>
                      {grant.lastUsedAt
                        ? m.auth_userProfile_oauthGrants_lastUsed(
                            { date: formatPatDate(grant.lastUsedAt, locale) },
                            { locale },
                          )
                        : m.auth_userProfile_oauthGrants_neverUsed({}, { locale })}
                    </span>
                  </div>
                </div>
                {!isRevoked && (
                  <Button
                    size="small"
                    color="error"
                    onClick={asyncHandler(() => handleRevoke(grant))}
                    variant="text"
                    className="!text-xs !shrink-0"
                  >
                    {m.auth_userProfile_oauthGrants_revoke({}, { locale })}
                  </Button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

// -- Main Security Section --

export const SecuritySection: FC<{
  currentSessionToken?: string
  /** The signed-in user, which keys what this section caches */
  userId: string | undefined
  /** The account's address and its verification; the email part is left out without it */
  email?: AccountEmail
  idPrefix?: string
  /** `h1` as a page (/account/security); `h3` inside the account dialog, under its `h2` title */
  titleAs?: 'h1' | 'h3'
}> = ({ currentSessionToken, userId, email, idPrefix = 'security', titleAs: Title = 'h1' }) => {
  const locale = useLocale()
  const subheading: HeadingTag = Title === 'h1' ? 'h2' : 'h4'

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-1">
        <Title className="text-lg font-semibold leading-snug text-fg-1 m-0">
          {m.auth_userProfile_security({}, { locale })}
        </Title>
      </div>

      {email && (
        <>
          <EmailSubsection email={email} headingAs={subheading} idPrefix={idPrefix} />

          <div className="h-px bg-black/8" aria-hidden="true" />
        </>
      )}

      <PasswordSubsection idPrefix={idPrefix} headingAs={subheading} userId={userId} />

      <div className="h-px bg-black/8" aria-hidden="true" />

      <PasskeysSubsection headingAs={subheading} userId={userId} />

      <div className="h-px bg-black/8" aria-hidden="true" />

      <DevicesSubsection currentSessionToken={currentSessionToken} headingAs={subheading} userId={userId} />

      <div className="h-px bg-black/8" aria-hidden="true" />

      <PersonalAccessTokensSubsection
        key={userId ?? 'anon'}
        headingAs={subheading}
        idPrefix={idPrefix}
        userId={userId}
      />

      <div className="h-px bg-black/8" aria-hidden="true" />

      <OAuthGrantsSubsection
        key={`oauth-${userId ?? 'anon'}`}
        headingAs={subheading}
        idPrefix={idPrefix}
        userId={userId}
      />
    </div>
  )
}
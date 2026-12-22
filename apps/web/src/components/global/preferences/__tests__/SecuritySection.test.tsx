import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import toast from 'react-hot-toast'
import { LocaleProvider, useSetLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { SecuritySection } from '../SecuritySection'

const {
  addPasskey,
  changePassword,
  listAccounts,
  listUserPasskeys,
  listSessions,
  sendVerificationEmail,
  setInitialPassword,
  listTokens,
  createToken,
  revokeToken,
  listGrants,
  revokeGrant,
  listSaves,
} = vi.hoisted(() => ({
  sendVerificationEmail: vi.fn(),
  addPasskey: vi.fn(),
  changePassword: vi.fn(),
  listAccounts: vi.fn(),
  listUserPasskeys: vi.fn(),
  listSessions: vi.fn(),
  setInitialPassword: vi.fn(),
  listTokens: vi.fn(),
  createToken: vi.fn(),
  revokeToken: vi.fn(),
  listGrants: vi.fn(),
  revokeGrant: vi.fn(),
  listSaves: vi.fn(),
}))

vi.mock('@/lib/privateApi', () => ({
  privateApiClientFor: () => ({
    tokens: {
      list: listTokens,
      create: createToken,
      revoke: revokeToken,
    },
    oauth: {
      listGrants,
      revokeGrant,
    },
    cloudSave: {
      saves: {
        list: listSaves,
      },
    },
  }),
}))

vi.mock('@/lib/auth-client', () => ({
  authClient: {
    changePassword,
    listAccounts,
    listSessions,
    sendVerificationEmail,
    setInitialPassword,
    passkey: {
      addPasskey,
      deletePasskey: vi.fn(),
      listUserPasskeys,
    },
    revokeSession: vi.fn(),
  },
}))

vi.mock('react-hot-toast', () => ({
  default: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

function TestProviders({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}

describe('SecuritySection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.stubEnv('VITE_AUTH_MAIL_ENABLED', 'true')
    changePassword.mockResolvedValue({ error: null })
    listAccounts.mockResolvedValue({ data: [{ id: 'a1', providerId: 'credential', accountId: 'u1' }], error: null })
    setInitialPassword.mockResolvedValue({ data: { status: true }, error: null })
    listUserPasskeys.mockResolvedValue({ data: [] })
    listSessions.mockResolvedValue({ data: [] })
    listTokens.mockResolvedValue({ tokens: [] })
    listGrants.mockResolvedValue({ grants: [] })
    listSaves.mockResolvedValue({ saves: [] })
  })

  it('shows whether the address is verified, and resends the link for one that is not', async () => {
    sendVerificationEmail.mockResolvedValue({ data: { status: true }, error: null })
    const { rerender } = render(
      <SecuritySection userId="u1" email={{ address: 'player@example.com', verified: false }} />,
      { wrapper: TestProviders },
    )
    const email = screen.getByRole('region', { name: 'Email address' })
    expect(email.textContent).toContain('player@example.com')
    expect(email.textContent).toContain('Not verified')

    fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }))
    await waitFor(() => expect(sendVerificationEmail).toHaveBeenCalledWith({ email: 'player@example.com' }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Email sent. Open the link in it to verify your address.'),
    )

    rerender(<SecuritySection userId="u1" email={{ address: 'player@example.com', verified: true }} />)
    expect(screen.getByRole('region', { name: 'Email address' }).textContent).toContain('Verified')
    expect(screen.queryByRole('button', { name: 'Resend verification email' })).toBeNull()
  })

  it('says when verification mail is off', async () => {
    sendVerificationEmail.mockResolvedValue({
      data: null,
      error: { code: 'VERIFICATION_EMAIL_NOT_ENABLED', message: "Verification email isn't enabled", status: 400 },
    })
    render(<SecuritySection userId="u1" email={{ address: 'player@example.com', verified: false }} />, {
      wrapper: TestProviders,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Verification email isn't available right now."))
  })

  it('shows the address alone, with no verification to chase, in a build without account email', () => {
    vi.stubEnv('VITE_AUTH_MAIL_ENABLED', '')
    const { rerender } = render(
      <SecuritySection userId="u1" email={{ address: 'player@example.com', verified: false }} />,
      { wrapper: TestProviders },
    )
    const email = screen.getByRole('region', { name: 'Email address' })
    expect(email.textContent).toContain('player@example.com')
    expect(email.textContent).not.toContain('Not verified')
    expect(screen.queryByRole('button', { name: 'Resend verification email' })).toBeNull()

    rerender(<SecuritySection userId="u1" email={{ address: 'player@example.com', verified: true }} />)
    expect(screen.getByRole('region', { name: 'Email address' }).textContent).toContain('Verified')
  })

  it('uses a semantic password form with stable password-manager fields', async () => {
    render(<SecuritySection userId="u1" />, { wrapper: TestProviders })

    const form = await screen.findByRole('form', { name: 'Password' })
    const currentPassword = screen.getByLabelText(/^Current password/)
    const newPassword = screen.getByLabelText(/^New password/)
    const confirmPassword = screen.getByLabelText(/^Confirm new password/)

    expect(currentPassword.getAttribute('id')).toBe('security-current-password')
    expect(currentPassword.getAttribute('name')).toBe('current-password')
    expect(currentPassword.getAttribute('autocomplete')).toBe('current-password')
    expect(currentPassword.hasAttribute('required')).toBe(true)
    expect(newPassword.getAttribute('id')).toBe('security-new-password')
    expect(newPassword.getAttribute('name')).toBe('new-password')
    expect(newPassword.getAttribute('autocomplete')).toBe('new-password')
    expect(confirmPassword.getAttribute('id')).toBe('security-confirm-password')
    expect(confirmPassword.getAttribute('name')).toBe('confirm-password')
    expect(confirmPassword.getAttribute('autocomplete')).toBe('new-password')
    expect(screen.getByRole('button', { name: 'Change password' }).getAttribute('type')).toBe('submit')

    fireEvent.click(screen.getByRole('button', { name: 'Show Current password' }))
    expect(currentPassword.getAttribute('type')).toBe('text')

    fireEvent.change(currentPassword, { target: { value: 'old-password' } })
    fireEvent.change(newPassword, { target: { value: 'new-password' } })
    fireEvent.change(confirmPassword, { target: { value: 'new-password' } })
    fireEvent.submit(form)

    await waitFor(() =>
      expect(changePassword).toHaveBeenCalledWith({
        currentPassword: 'old-password',
        newPassword: 'new-password',
        revokeOtherSessions: true,
      }),
    )
  })

  it('offers an account without a password to set one, with no current password to give', async () => {
    // A passkey-only account: no credential account (passkeys aren't accounts)
    listAccounts.mockResolvedValue({ data: [], error: null })
    render(<SecuritySection userId="u1" />, { wrapper: TestProviders })

    const form = await screen.findByRole('form', { name: 'Password' })
    expect(screen.queryByLabelText(/^Current password/)).toBeNull()
    expect(form.getAttribute('aria-describedby')).toBe('security-password-settings-description')
    expect(screen.getByText(m.auth_userProfile_password_setDescription({}, { locale: 'en' }))).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Change password' })).toBeNull()

    // Too short: refused before anything is sent
    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: 'short' } })
    fireEvent.change(screen.getByLabelText(/^Confirm new password/), { target: { value: 'short' } })
    fireEvent.submit(form)
    expect(await screen.findByText(m.auth_form_validation_passwordMinLength({}, { locale: 'en' }))).toBeTruthy()
    expect(setInitialPassword).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: 'first-password' } })
    fireEvent.change(screen.getByLabelText(/^Confirm new password/), { target: { value: 'first-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }))

    await waitFor(() => expect(setInitialPassword).toHaveBeenCalledWith({ newPassword: 'first-password' }))
    expect(changePassword).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith(m.auth_userProfile_password_setSuccess({}, { locale: 'en' }))
    // Now it has one: changing it asks for it
    expect(await screen.findByLabelText(/^Current password/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Change password' })).toBeTruthy()
  })

  it("never shows the last account's password form to the next one signed in on the same page", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const Shared = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const { rerender } = render(<SecuritySection userId="u1" />, { wrapper: Shared })
    expect(await screen.findByLabelText(/^Current password/)).toBeTruthy()

    // Signed out, then in as a passkey-only account, whose accounts answer slowly
    let answer: (value: unknown) => void = () => {}
    listAccounts.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    rerender(<SecuritySection userId="u2" />)
    expect(screen.queryByLabelText(/^Current password/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Change password' })).toBeNull()

    answer({ data: [], error: null })
    expect(await screen.findByRole('button', { name: 'Set password' })).toBeTruthy()
    expect(screen.queryByLabelText(/^Current password/)).toBeNull()
  })

  it('shows why a password could not be set, in the server language', async () => {
    listAccounts.mockResolvedValue({ data: [], error: null })
    setInitialPassword.mockResolvedValue({
      data: null,
      error: { code: 'SESSION_NOT_FRESH', message: 'Sign in again first', status: 403, statusText: 'FORBIDDEN' },
    })
    render(<SecuritySection userId="u1" />, { wrapper: TestProviders })

    await screen.findByRole('form', { name: 'Password' })
    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: 'first-password' } })
    fireEvent.change(screen.getByLabelText(/^Confirm new password/), { target: { value: 'first-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        m.auth_userProfile_password_setError({ error: 'Sign in again first' }, { locale: 'en' }),
      ),
    )
    expect(screen.getByRole('button', { name: 'Set password' })).toBeTruthy()
  })

  it('reports account actions in the language switched to after mounting', async () => {
    addPasskey.mockResolvedValue({ error: null })
    const SwitchToJapanese = () => {
      const setLocale = useSetLocale()
      return (
        <button type="button" onClick={() => void setLocale('ja')}>
          switch
        </button>
      )
    }
    render(
      <LocaleProvider initialLocale="en">
        <SwitchToJapanese />
        <SecuritySection userId="u1" />
      </LocaleProvider>,
      { wrapper: TestProviders },
    )

    fireEvent.click(screen.getByRole('button', { name: 'switch' }))
    fireEvent.click(await screen.findByRole('button', { name: m.auth_userProfile_passkeys_add({}, { locale: 'ja' }) }))

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(m.auth_userProfile_passkeys_added({}, { locale: 'ja' })),
    )
  })

  it('lists personal access tokens, enforces safe default scopes on create, shows plaintext once, and revokes', async () => {
    listTokens.mockResolvedValue({
      tokens: [
        {
          id: 'dpat_active1',
          name: 'Claude Desktop',
          tokenPrefix: 'dxr_pat_AbCdEfGh',
          scopes: ['scores:read', 'imports:trigger'],
          pinnedSaveId: null,
          pinnedSaveName: null,
          expiresAt: null,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 'dpat_revoked1',
          name: 'Old Script',
          tokenPrefix: 'dxr_pat_ZyXwVuTs',
          scopes: ['scores:read'],
          pinnedSaveId: 'dsav_jp',
          pinnedSaveName: 'JP Save',
          expiresAt: null,
          lastUsedAt: null,
          revokedAt: '2026-12-02T00:00:00.000Z',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    })
    listSaves.mockResolvedValue({
      saves: [
        {
          id: 'dsav_jp',
          name: 'JP Save',
          region: 'jp',
          gameVersion: null,
          clientProfileKey: null,
          revision: 1,
          recordCount: 10,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          latestSnapshot: null,
        },
      ],
    })
    const plaintext = 'dxr_pat_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123456789_'
    createToken.mockResolvedValue({
      token: {
        id: 'dpat_new1',
        name: 'Cursor Agent',
        tokenPrefix: plaintext.slice(0, 16),
        scopes: ['scores:read', 'imports:trigger'],
        pinnedSaveId: null,
        pinnedSaveName: null,
        expiresAt: '2027-03-01T00:00:00.000Z',
        lastUsedAt: null,
        revokedAt: null,
        createdAt: '2026-12-07T00:00:00.000Z',
      },
      plaintextToken: plaintext,
    })
    revokeToken.mockResolvedValue({ revoked: true })

    render(<SecuritySection userId="u1" />, { wrapper: TestProviders })

    const region = screen.getByRole('region', { name: 'Personal access tokens' })
    await waitFor(() => expect(region.textContent).toContain('Claude Desktop'))
    expect(region.textContent).toContain('dxr_pat_AbCdEfGh…')
    expect(region.textContent).toContain('Old Script')
    expect(region.textContent).toContain('Revoked')
    expect(region.textContent).toContain('Save: JP Save')

    fireEvent.click(screen.getByRole('button', { name: 'Create token' }))

    const readCheckbox = await screen.findByRole('checkbox', { name: /scores:read/ })
    const importCheckbox = screen.getByRole('checkbox', { name: /imports:trigger/ })
    const writeCheckbox = screen.getByRole('checkbox', { name: /scores:write/ })
    expect((readCheckbox as HTMLInputElement).checked).toBe(true)
    expect((importCheckbox as HTMLInputElement).checked).toBe(true)
    expect((writeCheckbox as HTMLInputElement).checked).toBe(false)
    expect(screen.getByText(/can never delete scores, delete saves, or replace whole saves/i)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Token name'), { target: { value: 'Cursor Agent' } })
    fireEvent.click(screen.getByRole('button', { name: 'Generate token' }))

    await waitFor(() =>
      expect(createToken).toHaveBeenCalledWith({
        name: 'Cursor Agent',
        scopes: ['scores:read', 'imports:trigger'],
        pinnedSaveId: null,
        expiresInDays: 90,
      }),
    )
    expect(await screen.findByText(plaintext)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))

    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke token' }))
    await waitFor(() => expect(revokeToken).toHaveBeenCalledWith({ id: 'dpat_active1' }))
  })

  it('clears the one-time token reveal on account switch and ignores stale submissions', async () => {
    let resolvePending: ((value: unknown) => void) | undefined
    createToken.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePending = resolve
        }),
    )
    const { rerender } = render(<SecuritySection userId="u1" />, { wrapper: TestProviders })

    fireEvent.click(await screen.findByRole('button', { name: 'Create token' }))
    fireEvent.change(await screen.findByLabelText('Token name'), { target: { value: 'Account 1 Key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Generate token' }))

    // Switch account while creation is still in flight; dialog closes and resets.
    rerender(<SecuritySection userId="u2" />)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // Resolving the stale request for u1 must never reveal u1's token inside u2's UI.
    const leaked = 'dxr_pat_LeakedFromAccountOne0123456789012345678901'
    resolvePending?.({
      token: {
        id: 'dpat_u1',
        name: 'Account 1 Key',
        tokenPrefix: leaked.slice(0, 16),
        scopes: ['scores:read'],
        pinnedSaveId: null,
        pinnedSaveName: null,
        expiresAt: null,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: '2026-12-07T00:00:00.000Z',
      },
      plaintextToken: leaked,
    })
    await Promise.resolve()
    expect(screen.queryByText(leaked)).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lists and revokes connected OAuth 2.1 apps', async () => {
    listGrants.mockResolvedValue({
      grants: [
        {
          id: 'dgrt_active1',
          clientId: 'dxr_cli_1',
          clientName: 'Claude Desktop',
          clientUri: 'https://claude.ai',
          registrationType: 'dcr',
          scopes: ['scores:read', 'imports:trigger'],
          pinnedSaveId: 'dsav_1',
          pinnedSaveName: 'Main JP',
          createdAt: '2026-12-08T00:00:00.000Z',
          lastUsedAt: '2026-12-09T00:00:00.000Z',
          revokedAt: null,
        },
        {
          id: 'dgrt_old1',
          clientId: 'dxr_cli_2',
          clientName: 'Verified Tourney Bot',
          clientUri: 'https://bot.example.com',
          registrationType: 'allowlisted',
          scopes: ['scores:read'],
          pinnedSaveId: null,
          pinnedSaveName: null,
          createdAt: '2026-12-01T00:00:00.000Z',
          lastUsedAt: null,
          revokedAt: '2026-12-05T00:00:00.000Z',
        },
      ],
    })
    revokeGrant.mockResolvedValue({ revoked: true })

    render(<SecuritySection userId="u1" />, { wrapper: TestProviders })

    const region = screen.getByRole('region', { name: 'Connected apps (OAuth 2.1)' })
    await waitFor(() => expect(listGrants).toHaveBeenCalled())
    await waitFor(() => expect(region.textContent).toContain('Claude Desktop'))
    expect(region.textContent).toContain('Local / Dynamic Client (DCR)')
    expect(region.textContent).toContain('Save: Main JP')
    expect(region.textContent).toContain('Verified Tourney Bot')
    expect(region.textContent).toContain('Verified App')
    expect(region.textContent).toContain('Revoked')

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke access' }))
    await waitFor(() => expect(revokeGrant).toHaveBeenCalledWith({ id: 'dgrt_active1' }))
  })

  it('shows an error alert with retry when connected OAuth apps fail to load', async () => {
    listGrants.mockRejectedValueOnce(new Error('Backend unreachable')).mockResolvedValueOnce({
      grants: [
        {
          id: 'dgrt_retry1',
          clientId: 'dxr_cli_3',
          clientName: 'Retry Client',
          clientUri: null,
          registrationType: 'dcr',
          scopes: ['scores:read'],
          pinnedSaveId: null,
          pinnedSaveName: null,
          createdAt: '2026-12-08T00:00:00.000Z',
          lastUsedAt: null,
          revokedAt: null,
        },
      ],
    })

    render(<SecuritySection userId="u1" />, { wrapper: TestProviders })

    const region = screen.getByRole('region', { name: 'Connected apps (OAuth 2.1)' })
    await waitFor(() => expect(region.textContent).toContain('Could not load connected apps'))
    expect(region.textContent).not.toContain('No OAuth apps connected yet.')

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(region.textContent).toContain('Retry Client'))
  })
})
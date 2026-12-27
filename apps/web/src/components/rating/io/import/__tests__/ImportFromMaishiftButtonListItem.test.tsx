import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MenuList } from '@mui/material'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { authClient } from '@/lib/auth-client'
import { type FC, useState } from 'react'
import { ImportFromMaishiftButtonListItem } from '../ImportFromMaishiftButtonListItem'
import { type MaishiftNotConfigured, NOTHING_LEARNED } from '../maishiftImport'

const sessionPayload = {
  session: {
    id: 'sess-1',
    userId: 'user-1',
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    token: 'tok',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
  user: {
    id: 'user-1',
    email: 'alice@example.com',
    name: 'Alice',
    emailVerified: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
}

/** The answer of a backend without a maishift API key, as oRPC sends it (DXRATING-BACKEND-3B) */
const notConfiguredAnswer = () =>
  Response.json(
    {
      defined: false,
      code: 'SERVICE_UNAVAILABLE',
      status: 503,
      message: 'maishift integration is not configured on this server',
      data: { reason: 'not_configured' },
    },
    { status: 503 },
  )

const stubSessionAndNetwork = ({
  signedIn,
  statusResponse = { connected: false, handle: null, configured: true, oauthConfigured: true },
  publicRecordsResponse,
}: {
  signedIn: boolean
  statusResponse?:
    | { connected: boolean; handle: string | null; configured: boolean; oauthConfigured: boolean }
    | (() => Response)
  publicRecordsResponse?: () => Response
}) => {
  vi.spyOn(authClient, 'useSession').mockReturnValue({
    data: signedIn ? sessionPayload : null,
    isPending: false,
  } as unknown as ReturnType<typeof authClient.useSession>)

  vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.includes('/api/v1/io/import/maishift/status')) {
      return typeof statusResponse === 'function' ? statusResponse() : Response.json(statusResponse)
    }
    if (url.includes('/api/v1/io/import/maishift/public-records') && publicRecordsResponse) {
      return publicRecordsResponse()
    }
    throw new Error(`Unexpected fetch in ImportFromMaishiftButtonListItem.test: ${url}`)
  }) as typeof fetch)
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
  resetAnalyticsForTests()
})

/** The item as ImportMenu holds it: the menu keeps what not_configured answers showed and unmounts the item on close */
const MenuHost: FC = () => {
  const [notConfigured, setNotConfigured] = useState<MaishiftNotConfigured>(NOTHING_LEARNED)
  const [menuOpen, setMenuOpen] = useState(true)
  return menuOpen ? (
    <MenuList>
      <ImportFromMaishiftButtonListItem
        onClose={() => setMenuOpen(false)}
        notConfigured={notConfigured}
        onNotConfigured={setNotConfigured}
      />
    </MenuList>
  ) : (
    <button type="button" onClick={() => setMenuOpen(true)}>
      Reopen menu
    </button>
  )
}

const renderItem = () => render(<MenuHost />)

describe('maishift import menu item', () => {
  it('opens the dialog even when signed out so public @handle import stays available', async () => {
    stubSessionAndNetwork({ signedIn: false })
    renderItem()

    const item = screen.getByRole('menuitem', { name: /maishift/ })
    expect(item.textContent).toContain('JP')
    expect(item.textContent).toContain('INTL')
    fireEvent.click(item)

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByLabelText('maishift @handle')).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
    })
  })

  it('shows graceful notice when OAuth is not configured on the server', async () => {
    stubSessionAndNetwork({
      signedIn: true,
      statusResponse: { connected: false, handle: null, configured: true, oauthConfigured: false },
    })

    renderItem()
    fireEvent.click(screen.getByRole('menuitem', { name: /maishift/ }))
    await waitFor(() => {
      expect(
        screen.queryByText(
          'maishift OAuth is not configured on this server. You can still import public profiles by @handle.',
        ),
      ).toBeTruthy()
    })
  })

  it('shows connected account handle and import/disconnect buttons when OAuth is connected', async () => {
    stubSessionAndNetwork({
      signedIn: true,
      statusResponse: { connected: true, handle: 'alice', configured: true, oauthConfigured: true },
    })

    renderItem()
    fireEvent.click(screen.getByRole('menuitem', { name: /maishift/ }))
    await waitFor(() => {
      expect(screen.queryByText('Connected as @alice')).toBeTruthy()
    })
    expect(screen.getByRole('button', { name: 'Import from account' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy()
  })

  it('disables the @handle import once the server answers that maishift is not configured, and reports not_configured', async () => {
    const capture = vi.fn()
    attachAnalyticsClient({
      capture,
      get_property: () => undefined,
      identify: vi.fn(),
      register: vi.fn(),
      reset: vi.fn(),
    } as unknown as AnalyticsClient)
    stubSessionAndNetwork({ signedIn: false, publicRecordsResponse: notConfiguredAnswer })
    renderItem()
    fireEvent.click(screen.getByRole('menuitem', { name: /maishift/ }))

    const field = screen.getByLabelText('maishift @handle')
    expect(screen.queryByText('maishift integration is not configured on this server.')).toBeNull()
    fireEvent.change(field, { target: { value: '@alice' } })
    fireEvent.click(screen.getByRole('button', { name: 'Import from @handle' }))

    await waitFor(() => {
      expect(screen.queryByText('maishift integration is not configured on this server.')).toBeTruthy()
    })
    expect((screen.getByLabelText('maishift @handle') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Import from @handle' }) as HTMLButtonElement).disabled).toBe(true)
    expect(capture).toHaveBeenCalledWith(
      'rating_import_failed',
      expect.objectContaining({ source: 'maishift', error_code: 'not_configured' }),
    )
  })

  it('keeps the @handle import disabled after the menu closes and opens again', async () => {
    stubSessionAndNetwork({ signedIn: false, publicRecordsResponse: notConfiguredAnswer })
    renderItem()
    fireEvent.click(screen.getByRole('menuitem', { name: /maishift/ }))
    fireEvent.change(screen.getByLabelText('maishift @handle'), { target: { value: 'alice' } })
    fireEvent.click(screen.getByRole('button', { name: 'Import from @handle' }))
    await screen.findByText('maishift integration is not configured on this server.')

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen menu' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /maishift/ }))

    expect(screen.getByText('maishift integration is not configured on this server.')).toBeTruthy()
    expect((screen.getByLabelText('maishift @handle') as HTMLInputElement).disabled).toBe(true)
  })

  it('treats a failed status read as unknown until an import answers not_configured', async () => {
    stubSessionAndNetwork({
      signedIn: true,
      statusResponse: () =>
        Response.json(
          { defined: false, code: 'INTERNAL_SERVER_ERROR', status: 500, message: 'Internal server error' },
          { status: 500 },
        ),
      publicRecordsResponse: notConfiguredAnswer,
    })
    renderItem()
    fireEvent.click(screen.getByRole('menuitem', { name: /maishift/ }))

    // The status is unknown: the account shows as not connected and an import may still be tried
    const connect = await screen.findByRole('button', { name: 'Connect maishift' })
    expect((connect as HTMLButtonElement).disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('maishift @handle'), { target: { value: 'alice' } })
    fireEvent.click(screen.getByRole('button', { name: 'Import from @handle' }))

    await waitFor(() => {
      expect(screen.queryByText('maishift integration is not configured on this server.')).toBeTruthy()
    })
    expect(screen.queryByRole('button', { name: 'Connect maishift' })).toBeNull()
  })
})
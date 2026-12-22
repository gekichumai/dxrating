import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MenuList } from '@mui/material'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { authClient } from '@/lib/auth-client'
import { ImportFromMaishiftButtonListItem } from '../ImportFromMaishiftButtonListItem'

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

const stubSessionAndNetwork = ({
  signedIn,
  statusResponse = { connected: false, handle: null, configured: true, oauthConfigured: true },
}: {
  signedIn: boolean
  statusResponse?: { connected: boolean; handle: string | null; configured: boolean; oauthConfigured: boolean }
}) => {
  vi.spyOn(authClient, 'useSession').mockReturnValue({
    data: signedIn ? sessionPayload : null,
    isPending: false,
  } as unknown as ReturnType<typeof authClient.useSession>)

  vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.includes('/api/v1/io/import/maishift/status')) {
      return Response.json(statusResponse)
    }
    throw new Error(`Unexpected fetch in ImportFromMaishiftButtonListItem.test: ${url}`)
  }) as typeof fetch)
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

const renderItem = () =>
  render(
    <MenuList>
      <ImportFromMaishiftButtonListItem onClose={() => {}} />
    </MenuList>,
  )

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
})
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Menu, MenuList } from '@mui/material'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { authClient } from '@/lib/auth-client'
import { ImportFromKamaitachiButtonListItem } from '../ImportFromKamaitachiButtonListItem'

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
  statusResponse = { connected: false, userId: null, username: null, oauthConfigured: true },
}: {
  signedIn: boolean
  statusResponse?: { connected: boolean; userId: string | null; username: string | null; oauthConfigured: boolean }
}) => {
  vi.spyOn(authClient, 'useSession').mockReturnValue({
    data: signedIn ? sessionPayload : null,
    isPending: false,
  } as unknown as ReturnType<typeof authClient.useSession>)

  vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.includes('/api/v1/io/import/kamaitachi/status')) {
      return Response.json(statusResponse)
    }
    throw new Error(`Unexpected fetch in ImportFromKamaitachiButtonListItem.test: ${url}`)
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
      <ImportFromKamaitachiButtonListItem onClose={() => {}} />
    </MenuList>,
  )

describe('Kamaitachi import menu item', () => {
  it('opens the dialog even when signed out so public username/user ID import stays available', async () => {
    stubSessionAndNetwork({ signedIn: false })
    renderItem()

    const item = screen.getByRole('menuitem', { name: /Kamaitachi/ })
    expect(item.textContent).toContain('JP')
    expect(item.textContent).toContain('INTL')
    fireEvent.click(item)

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByLabelText('Kamaitachi username or user ID')).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
    })
  })

  it('shows graceful notice when OAuth is not configured on the server', async () => {
    stubSessionAndNetwork({
      signedIn: true,
      statusResponse: { connected: false, userId: null, username: null, oauthConfigured: false },
    })

    renderItem()
    fireEvent.click(screen.getByRole('menuitem', { name: /Kamaitachi/ }))
    await waitFor(() => {
      expect(
        screen.queryByText(
          'Kamaitachi OAuth is not configured on this server. You can still import public profiles above.',
        ),
      ).toBeTruthy()
    })
  })

  it('shows connected account user and import/disconnect buttons when OAuth is connected', async () => {
    stubSessionAndNetwork({
      signedIn: true,
      statusResponse: { connected: true, userId: '42', username: 'tachi_alice', oauthConfigured: true },
    })

    renderItem()
    fireEvent.click(screen.getByRole('menuitem', { name: /Kamaitachi/ }))
    await waitFor(() => {
      expect(screen.queryByText('Connected as tachi_alice')).toBeTruthy()
    })
    expect(screen.getByRole('button', { name: 'Import from account' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy()
  })

  it('keeps the dialog open when pressing Tab inside a parent Menu and closes on Escape', () => {
    stubSessionAndNetwork({ signedIn: false })
    const onMenuClose = vi.fn()
    const anchorEl = document.createElement('button')
    document.body.appendChild(anchorEl)

    render(
      <Menu open anchorEl={anchorEl} onClose={onMenuClose}>
        <ImportFromKamaitachiButtonListItem onClose={onMenuClose} />
      </Menu>,
    )

    fireEvent.click(screen.getByRole('menuitem', { name: /Kamaitachi/ }))
    const input = screen.getByLabelText('Kamaitachi username or user ID')
    fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' })

    expect(onMenuClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeTruthy()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' })
    expect(onMenuClose).toHaveBeenCalledTimes(1)
    anchorEl.remove()
  })
})
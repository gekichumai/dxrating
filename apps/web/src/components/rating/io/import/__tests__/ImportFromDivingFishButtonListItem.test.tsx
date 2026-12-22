import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Menu, MenuList } from '@mui/material'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { authClient } from '@/lib/auth-client'
import { ImportFromDivingFishButtonListItem } from '../ImportFromDivingFishButtonListItem'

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
  statusResponse = { connected: false, username: null, oauthConfigured: true },
}: {
  signedIn: boolean
  statusResponse?: { connected: boolean; username: string | null; oauthConfigured: boolean }
}) => {
  vi.spyOn(authClient, 'useSession').mockReturnValue({
    data: signedIn ? sessionPayload : null,
    isPending: false,
  } as unknown as ReturnType<typeof authClient.useSession>)

  vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.includes('/api/v1/io/import/diving-fish/status')) {
      return Response.json(statusResponse)
    }
    throw new Error(`Unexpected fetch in ImportFromDivingFishButtonListItem.test: ${url}`)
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
      <ImportFromDivingFishButtonListItem onClose={() => {}} />
    </MenuList>,
  )

describe('Diving-Fish import menu item', () => {
  it('keeps public B50 fields usable while signed out and shows Sign in hint for OAuth', async () => {
    stubSessionAndNetwork({ signedIn: false })
    renderItem()

    const item = screen.getByRole('menuitem', { name: /diving-fish/ })
    expect(item.textContent).toContain('CN')
    fireEvent.click(item)

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('Connect with Diving-Fish (Full Records)')).toBeTruthy()
    expect(screen.getByLabelText('diving-fish username')).toBeTruthy()
    expect(screen.getByLabelText('QQ number linked to diving-fish')).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
    })
  })

  it('shows fallback notice when Diving-Fish OAuth is unconfigured', async () => {
    stubSessionAndNetwork({
      signedIn: true,
      statusResponse: { connected: false, username: null, oauthConfigured: false },
    })

    renderItem()
    fireEvent.click(screen.getByRole('menuitem', { name: /diving-fish/ }))
    await waitFor(() => {
      expect(
        screen.queryByText(
          'diving-fish OAuth is not configured on this server. You can still import public B50 profiles below.',
        ),
      ).toBeTruthy()
    })
  })

  it('shows connected Diving-Fish username and full-records import/disconnect buttons', async () => {
    stubSessionAndNetwork({
      signedIn: true,
      statusResponse: { connected: true, username: 'df_alice', oauthConfigured: true },
    })

    renderItem()
    fireEvent.click(screen.getByRole('menuitem', { name: /diving-fish/ }))
    await waitFor(() => {
      expect(screen.queryByText('Connected as df_alice')).toBeTruthy()
    })
    expect(screen.getByRole('button', { name: 'Import full records' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy()
  })

  it('keeps the dialog open when pressing Tab inside a parent Menu and closes on Escape', () => {
    stubSessionAndNetwork({ signedIn: false })
    const onMenuClose = vi.fn()
    const anchorEl = document.createElement('button')
    document.body.appendChild(anchorEl)

    render(
      <Menu open anchorEl={anchorEl} onClose={onMenuClose}>
        <ImportFromDivingFishButtonListItem onClose={onMenuClose} />
      </Menu>,
    )

    fireEvent.click(screen.getByRole('menuitem', { name: /diving-fish/ }))
    const input = screen.getByLabelText('diving-fish username')
    fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' })

    expect(onMenuClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeTruthy()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' })
    expect(onMenuClose).toHaveBeenCalledTimes(1)
    anchorEl.remove()
  })
})
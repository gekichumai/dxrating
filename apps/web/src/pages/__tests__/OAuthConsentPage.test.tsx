import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { authClient } from '@/lib/auth-client'
import { OAuthConsentPage } from '../OAuthConsentPage'

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => undefined,
  useNavigate: () => vi.fn(),
}))

function TestProviders({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}

const VALID_SEARCH =
  '?client_id=dxr_cli_test&redirect_uri=' +
  encodeURIComponent('http://127.0.0.1:41234/callback') +
  '&response_type=code&code_challenge=' +
  'a'.repeat(43) +
  '&code_challenge_method=S256&state=xyz123&scope=' +
  encodeURIComponent('scores:read imports:trigger scores:write')

const SIGNED_IN_SESSION = {
  session: {
    id: 'sess_1',
    userId: 'user_1',
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    token: 'sess',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
  user: {
    id: 'user_1',
    email: 'player@example.com',
    name: 'Player',
    emailVerified: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  },
}

describe('OAuthConsentPage', () => {
  let decisionPayloads: unknown[] = []
  let previewCalls = 0
  let previewAllowedScopes: string[] = ['scores:read', 'imports:trigger', 'scores:write']
  let previewRequestedScopes: string[] = ['scores:read', 'imports:trigger', 'scores:write']
  let decisionRedirectUrl = 'http://127.0.0.1:41234/callback?code=dxr_oc_test&state=xyz123'

  const stubSignedIn = (signedIn: boolean) => {
    Object.assign(authClient, { getLastUsedLoginMethod: () => null })
    vi.spyOn(authClient, 'useSession').mockReturnValue({
      data: signedIn ? SIGNED_IN_SESSION : null,
      isPending: false,
    } as unknown as ReturnType<typeof authClient.useSession>)
  }

  beforeEach(() => {
    decisionPayloads = []
    previewCalls = 0
    previewAllowedScopes = ['scores:read', 'imports:trigger', 'scores:write']
    previewRequestedScopes = ['scores:read', 'imports:trigger', 'scores:write']
    decisionRedirectUrl = 'http://127.0.0.1:41234/callback?code=dxr_oc_test&state=xyz123'
    stubSignedIn(true)
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url.includes('/api/v1/me/oauth/authorize/preview')) {
        previewCalls++
        return Response.json({
          client: {
            clientId: 'dxr_cli_test',
            clientName: 'Claude Desktop',
            clientUri: 'https://claude.ai',
            registrationType: 'dcr',
            redirectUri: 'http://127.0.0.1:41234/callback',
            redirectOrigin: 'http://127.0.0.1:41234',
          },
          allowedScopes: previewAllowedScopes,
          requestedScopes: previewRequestedScopes,
          cloudSaveEnabled: true,
        })
      }
      if (url.includes('/api/v1/me/oauth/authorize/decision')) {
        decisionPayloads.push(
          JSON.parse(await new Response(init?.body ?? (input instanceof Request ? input.body : null)).text()),
        )
        return Response.json({ redirectUrl: decisionRedirectUrl })
      }
      if (url.includes('/api/auth/')) {
        return Response.json(null)
      }
      if (url.includes('/api/v1/saves')) {
        return Response.json({
          saves: [
            {
              id: 'dsav_1',
              name: 'JP Main',
              region: 'jp',
              gameVersion: null,
              clientProfileKey: null,
              revision: 1,
              recordCount: 100,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z',
              latestSnapshot: null,
            },
          ],
        })
      }
      throw new Error(`Unexpected fetch in OAuthConsentPage.test: ${url}`)
    }) as typeof fetch)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('shows an error when required OAuth 2.1 query params are missing', () => {
    render(<OAuthConsentPage search="?client_id=only" />, { wrapper: TestProviders })
    expect(screen.getByText('Invalid authorization request')).toBeTruthy()
    expect(previewCalls).toBe(0)
  })

  it('renders the sign-in form when signed out', () => {
    stubSignedIn(false)
    render(<OAuthConsentPage search={VALID_SEARCH} />, { wrapper: TestProviders })
    expect(screen.getByText('Sign in to connect your DXRating account')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Sign in/i })).toBeTruthy()
  })

  it('defaults scores:read and imports:trigger checked and scores:write unchecked, then approves', async () => {
    const onRedirect = vi.fn()
    render(<OAuthConsentPage search={VALID_SEARCH} onRedirect={onRedirect} />, { wrapper: TestProviders })

    await waitFor(() => expect(screen.getByText('Authorize Claude Desktop')).toBeTruthy())
    expect(screen.getByText('Local / Dynamic Client (DCR)')).toBeTruthy()
    expect(screen.getByText('http://127.0.0.1:41234')).toBeTruthy()
    expect(screen.getByText(/can never delete scores, delete saves, or replace whole saves/i)).toBeTruthy()

    const readBox = screen.getByRole('checkbox', { name: /scores:read/ }) as HTMLInputElement
    const importBox = screen.getByRole('checkbox', { name: /imports:trigger/ }) as HTMLInputElement
    const writeBox = screen.getByRole('checkbox', { name: /scores:write/ }) as HTMLInputElement
    expect(readBox.checked).toBe(true)
    expect(importBox.checked).toBe(true)
    expect(writeBox.checked).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(decisionPayloads).toHaveLength(1))
    expect(decisionPayloads[0]).toMatchObject({
      clientId: 'dxr_cli_test',
      decision: 'approve',
      scopes: ['scores:read', 'imports:trigger'],
      pinnedSaveId: null,
    })
    expect(onRedirect).toHaveBeenCalledWith('http://127.0.0.1:41234/callback?code=dxr_oc_test&state=xyz123')
  })

  it('supports denying the authorization request', async () => {
    const onRedirect = vi.fn()
    decisionRedirectUrl = 'http://127.0.0.1:41234/callback?error=access_denied&state=xyz123'
    render(<OAuthConsentPage search={VALID_SEARCH} onRedirect={onRedirect} />, { wrapper: TestProviders })

    await waitFor(() => expect(screen.getByRole('button', { name: 'Deny' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))

    await waitFor(() => expect(decisionPayloads).toHaveLength(1))
    expect(decisionPayloads[0]).toMatchObject({
      clientId: 'dxr_cli_test',
      decision: 'deny',
      scopes: [],
    })
    expect(onRedirect).toHaveBeenCalledWith('http://127.0.0.1:41234/callback?error=access_denied&state=xyz123')
  })

  it('constrains consent checkboxes strictly to client allowedScopes and marks optional permitted scopes', async () => {
    previewAllowedScopes = ['scores:read']
    previewRequestedScopes = ['scores:read']
    const onRedirect = vi.fn()
    render(<OAuthConsentPage search={VALID_SEARCH} onRedirect={onRedirect} />, { wrapper: TestProviders })

    await waitFor(() => expect(screen.getByText('Authorize Claude Desktop')).toBeTruthy())
    expect(screen.getByRole('checkbox', { name: /scores:read/ })).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: /imports:trigger/ })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: /scores:write/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(decisionPayloads).toHaveLength(1))
    expect(decisionPayloads[0]).toMatchObject({
      clientId: 'dxr_cli_test',
      decision: 'approve',
      scopes: ['scores:read'],
    })
  })
})
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

// The real auth client, on the stubbed network: the session checks around the request read it
vi.unmock('@/lib/auth-client')

const FEATURES = { cloudSave: true, serverImports: false, optInAvailable: false }

describe('defaultActiveSaveDependencies.fetchFeatures on the wire', () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    return url.pathname.endsWith('/get-session')
      ? Response.json({ session: { id: 'session-a', userId: 'user-a' }, user: { id: 'user-a' } })
      : Response.json(FEATURES)
  })

  beforeEach(() => {
    vi.stubEnv('VITE_BACKEND_URL', 'https://api.example.test')
    vi.stubEnv('VITE_BETTER_AUTH_URL', 'https://api.example.test')
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.resetModules()
    fetchMock.mockClear()
  })

  // gekichumai/meta#103: the session can go A -> B -> A while the request is out, which both session checks miss, so
  // the request itself names A and the server refuses it with B's cookie
  it('names the account it reads the features of', async () => {
    const { defaultActiveSaveDependencies } = await import('../ActiveSaveContext')

    await expect(defaultActiveSaveDependencies.fetchFeatures('user-a')).resolves.toEqual(FEATURES)
    const features = fetchMock.mock.calls
      .map(([input, init]) => ({
        url: input instanceof Request ? input.url : String(input),
        expectedUser: (input instanceof Request ? input.headers : new Headers(init?.headers)).get(
          'X-DXRating-Expected-User',
        ),
      }))
      .filter((call) => call.url.endsWith('/me/features'))
    expect(features).toEqual([{ url: 'https://api.example.test/api/v1/me/features', expectedUser: 'user-a' }])
  })
})
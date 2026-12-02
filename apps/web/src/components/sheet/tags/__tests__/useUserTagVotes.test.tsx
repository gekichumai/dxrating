import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  session: null as null | { session: { id: string }; user: { id: string } },
  votesByUser: {} as Record<string, Record<string, number>>,
}))

const { useUserTagVotes } = await import('../useSheetTagsDetailed')
const { resetQueriesOnAccountChange } = await import('../../../../lib/query')
const { authClient } = await import('../../../../lib/auth-client')

// The session the auth client reports (test-utils/setup-auth renders anonymously)
vi.spyOn(authClient, 'useSession').mockImplementation((() => ({ data: state.session, isPending: false })) as never)

// The backend answers as the account whose cookie the request carries, like the real endpoint
const fetchMock = vi.fn(async () => Response.json(state.votesByUser[state.session?.user.id ?? ''] ?? {}))
beforeEach(() => vi.stubGlobal('fetch', fetchMock))

const withClient = (client: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }

type SessionState = { data: typeof state.session; isPending: boolean }
const listeners = new Set<(session: SessionState) => void>()
// Better Auth's session store, as the app's root subscribes resetQueriesOnAccountChange to it
const sessionStore = {
  subscribe: (listener: (session: SessionState) => void) => {
    listeners.add(listener)
    listener({ data: state.session, isPending: false })
    return () => listeners.delete(listener)
  },
}

const signIn = (userId: string) => {
  state.session = { session: { id: `session-${userId}` }, user: { id: userId } }
  for (const listener of listeners) listener({ data: state.session, isPending: false })
}

afterEach(() => {
  cleanup()
  listeners.clear()
  vi.unstubAllGlobals()
})

describe('useUserTagVotes', () => {
  it("never shows the previous account's votes after switching accounts", async () => {
    state.votesByUser = { a: { '42': 1 }, b: {} }
    signIn('a')
    const queryClient = new QueryClient()
    const unsubscribe = resetQueriesOnAccountChange(queryClient, sessionStore)
    const { result, rerender } = renderHook(() => useUserTagVotes([42]), { wrapper: withClient(queryClient) })
    await waitFor(() => expect(result.current.data).toEqual({ '42': 1 }))

    act(() => signIn('b'))
    rerender()
    expect(result.current.data).toEqual({})
    await waitFor(() => expect(result.current.data).toEqual({}))
    unsubscribe()
  })

  it('does not fetch while signed out', async () => {
    state.session = null
    const { result } = renderHook(() => useUserTagVotes([42]), { wrapper: withClient(new QueryClient()) })
    expect(result.current.data).toEqual({})
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
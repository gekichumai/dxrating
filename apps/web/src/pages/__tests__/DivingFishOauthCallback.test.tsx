import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const mocks = vi.hoisted(() => ({ navigate: vi.fn() }))

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => undefined,
  useNavigate: () => mocks.navigate,
}))

import { DivingFishOauthCallback } from '../DivingFishOauthCallback'

const open = (search: string) => {
  window.history.replaceState(null, '', `/io/import/diving-fish/oauth_callback${search}`)
  return render(
    <StrictMode>
      <DivingFishOauthCallback />
    </StrictMode>,
  )
}

describe('DivingFishOauthCallback', () => {
  let completeBodies: unknown[] = []

  beforeEach(() => {
    completeBodies = []
    mocks.navigate.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('completes the forwarded code and state once and scrubs the URL', async () => {
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url.includes('/api/v1/io/import/diving-fish/complete')) {
        completeBodies.push(JSON.parse(await new Response(init?.body).text()))
        return Response.json({ success: true })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch)

    open('?code=df-code&state=df-state')

    expect(await screen.findByText('diving-fish connected!')).toBeTruthy()
    await waitFor(() => expect(completeBodies).toHaveLength(1))
    expect(completeBodies[0]).toEqual({ code: 'df-code', state: 'df-state' })
    expect(window.location.search).toBe('')
  })

  it.each([
    ['session_mismatch', 'FORBIDDEN', 403, 'started by another account'],
    ['not_signed_in', 'UNAUTHORIZED', 401, 'Sign in to DXRating before finishing the diving-fish connection'],
  ])('explains %s', async (reason, code, status, text) => {
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url.includes('/api/v1/io/import/diving-fish/complete')) {
        return Response.json({ defined: true, code, status, message: text, data: { reason } }, { status })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as typeof fetch)

    open('?code=df-code&state=df-state')

    expect(await screen.findByText('Diving-Fish OAuth')).toBeTruthy()
    expect(screen.getByText((content) => content.includes(text))).toBeTruthy()
  })

  it('shows provider errors without calling the API', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy as unknown as typeof fetch)

    open('?status=error&error=access_denied')

    expect(await screen.findByText('Authorization was cancelled.')).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
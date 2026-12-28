import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { NetImportSettingsProvider } from '../import/NetImportSettingsContext'
import { ImportMenu } from '../ImportMenu'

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

const notConfiguredText = 'maishift integration is not configured on this server.'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

/** Renders the real menu signed out (the shared auth double), answering only the requests it is expected to send */
const renderMenu = () => {
  const requests: string[] = []
  const unexpected: string[] = []
  vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input)
    requests.push(url)
    if (url.includes('/api/v1/io/import/maishift/public-records')) return notConfiguredAnswer()
    // The NET records item asks for maimai NET's status when the menu opens
    if (url.includes('/api/v1/io/import/maimai-net/status')) {
      return Response.json({
        intl: { status: 'ok', checkedAt: '2026-12-27T08:00:00.000Z' },
        jp: { status: 'ok', checkedAt: '2026-12-27T08:00:00.000Z' },
      })
    }
    unexpected.push(url)
    return Response.json({ message: 'unexpected request' }, { status: 500 })
  }) as typeof fetch)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <NetImportSettingsProvider>
        <ImportMenu />
      </NetImportSettingsProvider>
    </QueryClientProvider>,
  )
  return { requests, unexpected }
}

describe('ImportMenu', () => {
  it('keeps the maishift @handle import disabled after a not_configured answer when the menu is opened again', async () => {
    const { requests, unexpected } = renderMenu()
    const trigger = screen.getByRole('button', { name: 'Import…' })

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: /maishift/ }))
    fireEvent.change(screen.getByLabelText('maishift @handle'), { target: { value: 'alice' } })
    fireEvent.click(screen.getByRole('button', { name: 'Import from @handle' }))
    await screen.findByText(notConfiguredText)

    // Closing the dialog closes the menu; once its exit transition ends the maishift item is unmounted, so only
    // ImportMenu can still know what the server answered
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => {
      expect(screen.queryByRole('menuitem', { name: /maishift/, hidden: true })).toBeNull()
    })

    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('menuitem', { name: /maishift/ }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(notConfiguredText)).toBeTruthy()
    expect((within(dialog).getByLabelText('maishift @handle') as HTMLInputElement).disabled).toBe(true)
    expect((within(dialog).getByRole('button', { name: 'Import from @handle' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect(requests.filter((url) => url.includes('/maishift/public-records'))).toHaveLength(1)
    expect(unexpected).toEqual([])
  })
})
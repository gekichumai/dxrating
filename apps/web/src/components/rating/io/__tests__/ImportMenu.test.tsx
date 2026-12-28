import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { authClient } from '@/lib/auth-client'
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

const renderMenu = () => {
  vi.spyOn(authClient, 'useSession').mockReturnValue({
    data: null,
    isPending: false,
  } as unknown as ReturnType<typeof authClient.useSession>)
  const requests: string[] = []
  vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input)
    requests.push(url)
    if (url.includes('/api/v1/io/import/maishift/public-records')) return notConfiguredAnswer()
    throw new Error(`Unexpected fetch in ImportMenu.test: ${url}`)
  }) as typeof fetch)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <NetImportSettingsProvider>
        <ImportMenu />
      </NetImportSettingsProvider>
    </QueryClientProvider>,
  )
  return { requests }
}

describe('ImportMenu', () => {
  it('keeps the maishift @handle import disabled after a not_configured answer when the menu is opened again', async () => {
    const { requests } = renderMenu()
    const trigger = screen.getByRole('button', { name: 'Import…' })

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: /maishift/ }))
    fireEvent.change(screen.getByLabelText('maishift @handle'), { target: { value: 'alice' } })
    fireEvent.click(screen.getByRole('button', { name: 'Import from @handle' }))
    await screen.findByText(notConfiguredText)

    // Closing the dialog closes the menu, and with it the maishift item unmounts
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('menuitem', { name: /maishift/ })).toBeNull()

    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('menuitem', { name: /maishift/ }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(notConfiguredText)).toBeTruthy()
    expect((within(dialog).getByLabelText('maishift @handle') as HTMLInputElement).disabled).toBe(true)
    expect((within(dialog).getByRole('button', { name: 'Import from @handle' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect(requests.filter((url) => url.includes('/maishift/public-records'))).toHaveLength(1)
  })
})
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { NetImportProgress } from './NetImportProgress'
import { NetImportSettingsProvider } from './NetImportSettingsContext'
import { NetImportSettingsButton } from './NetImportSettingsButton'
import { importFromNETRecords } from './importFromNETRecords'
import { netImportProgress } from './netImportProgressStore'

vi.mock('./importFromNETRecords', () => ({ importFromNETRecords: vi.fn() }))
const { netStatus } = vi.hoisted(() => ({
  netStatus: {
    intl: { maintenance: false, until: null as number | null },
    jp: { maintenance: false, until: null as number | null },
  },
}))
vi.mock('./useMaimaiNetStatus', () => ({ useMaimaiNetStatus: () => netStatus }))
const { site } = vi.hoisted(() => ({ site: { region: 'intl' } }))
vi.mock('@/models/context/useAppContext', () => ({
  useAppContextDXDataVersion: () => 'circle-plus',
  useAppContext: () => ({ region: site.region }),
}))
beforeEach(() => {
  vi.clearAllMocks()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  netImportProgress.update(null)
  netStatus.intl = { maintenance: false, until: null }
  netStatus.jp = { maintenance: false, until: null }
  site.region = 'intl'
  sessionStorage.clear()
})
afterEach(cleanup)

const start = () => netImportProgress.update({ status: 'running', stage: 'auth:succeeded', progress: 0.2 })

describe('floating NET import progress', () => {
  it('starts compact, shows live progress on demand, and restores focus on Escape', async () => {
    start()
    render(<NetImportProgress />, { wrapper: NetImportSettingsProvider })
    expect(screen.queryByRole('region')).toBeNull()
    const trigger = screen.getByRole('button', { name: /Show import progress/ })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(trigger)
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe('20')
    act(() => netImportProgress.update({ status: 'running', stage: 'fetch:music:in-progress:master', progress: 0.7 }))
    expect(screen.getByText('Fetching MASTER scores')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe('70')
    fireEvent.keyDown(screen.getByRole('region'), { key: 'Escape' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull())
    expect(netImportProgress.getSnapshot()?.status).toBe('running')
  })

  it('opens the shared settings dialog from progress and returns focus to the circle', async () => {
    start()
    render(<NetImportProgress />, { wrapper: NetImportSettingsProvider })
    const trigger = screen.getByRole('button', { name: /Show import progress/ })
    fireEvent.click(trigger)
    expect(screen.queryByRole('radio')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Auto-import settings' }))
    expect(screen.getByRole('dialog', { name: 'Import from maimai NET' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Importing…' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    expect(netImportProgress.getSnapshot()?.status).toBe('running')
  })

  it.each(['success', 'error'] as const)('retains %s details until dismissed', (status) => {
    start()
    render(<NetImportProgress />, { wrapper: NetImportSettingsProvider })
    act(() => netImportProgress.finish(status, 'Result details'))
    fireEvent.click(screen.getByRole('button', { name: /Show import progress/ }))
    expect(screen.getByText('Result details')).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('opens on a result that asks for it, once, and stays compact otherwise', () => {
    start()
    render(<NetImportProgress />, { wrapper: NetImportSettingsProvider })
    const trigger = screen.getByRole('button', { name: /Show import progress/ })
    act(() => netImportProgress.finish('success', <span>Recap</span>))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    act(() => netImportProgress.finish('success', <span>Recap</span>, { reveal: true }))
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Recap')).toBeTruthy()
    // Closed by the visitor, it stays closed until another result asks
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('stays open when the click that confirmed the import is what brings its result', async () => {
    start()
    render(
      <>
        <button type="button" onClick={() => netImportProgress.finish('success', <span>Recap</span>, { reveal: true })}>
          Confirm
        </button>
        <NetImportProgress />
      </>,
      { wrapper: NetImportSettingsProvider },
    )
    // Click-away listens from the tick after it mounts
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(screen.getByRole('button', { name: /Collapse import progress/ }).getAttribute('aria-expanded')).toBe('true')
    // A later click outside closes it as usual
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    fireEvent.click(document.body)
    expect(screen.getByRole('button', { name: /Show import progress/ }).getAttribute('aria-expanded')).toBe('false')
  })

  it('renders no server markup even when a client import snapshot exists', () => {
    start()
    expect(renderToString(<NetImportProgress />)).toBe('')
  })
})
describe('global auto-import settings', () => {
  it.each([
    ['jp', 'jp'],
    ['intl', 'intl'],
    ['cn', 'intl'],
  ] as const)('signs in to the maimai NET of the site region (%s) when nothing is saved', (siteRegion, netRegion) => {
    site.region = siteRegion
    render(<NetImportSettingsButton />, { wrapper: NetImportSettingsProvider })
    fireEvent.click(screen.getByRole('button', { name: 'Import from maimai NET…' }))
    fireEvent.change(screen.getByLabelText('SEGA ID'), { target: { value: 'fixture' } })
    fireEvent.change(screen.getByLabelText('SEGA ID password'), { target: { value: 'fixture-password' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /Remember credentials/ }))
    expect(JSON.parse(localStorage.getItem('import-net-records')!).region).toBe(netRegion)
  })

  it('sets up remembered credentials and auto-import without starting an import', async () => {
    render(<NetImportSettingsButton />, { wrapper: NetImportSettingsProvider })
    const trigger = screen.getByRole('button', { name: 'Import from maimai NET…' })
    fireEvent.click(trigger)
    for (const radio of screen.getAllByRole('radio')) expect(radio.hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText('SEGA ID'), { target: { value: 'fixture' } })
    fireEvent.change(screen.getByLabelText('SEGA ID password'), { target: { value: 'fixture-password' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /Remember credentials/ }))
    fireEvent.click(screen.getByRole('radio', { name: /^Merge/ }))
    expect(JSON.parse(localStorage.getItem('import-net-records')!)).toEqual({
      region: 'intl',
      username: 'fixture',
      password: 'fixture-password',
    })
    expect(localStorage.getItem('rating-auto-import-from-net')).toBe('"merge"')
    expect(importFromNETRecords).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(trigger)
    expect((screen.getByLabelText('SEGA ID') as HTMLInputElement).value).toBe('fixture')
    expect((screen.getByRole('radio', { name: /^Merge/ }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /Remember credentials/ }))
    expect(localStorage.getItem('import-net-records')).toBeNull()
    expect(localStorage.getItem('rating-auto-import-from-net')).toBe('false')
  })

  it('keeps the dialog open when the page that opened it unmounts', () => {
    const { rerender } = render(
      <NetImportSettingsProvider>
        <NetImportSettingsButton />
      </NetImportSettingsProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Import from maimai NET…' }))
    rerender(
      <NetImportSettingsProvider>
        <p>Another page</p>
      </NetImportSettingsProvider>,
    )
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByRole('dialog', { name: 'Import from maimai NET' })).toBeTruthy()
  })

  it('reads current settings on reopen and disables auto-import with a boolean', async () => {
    localStorage.setItem(
      'import-net-records',
      JSON.stringify({ region: 'jp', username: 'fixture', password: 'fixture' }),
    )
    render(<NetImportSettingsButton />, { wrapper: NetImportSettingsProvider })
    fireEvent.click(screen.getByRole('button', { name: 'Import from maimai NET…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    localStorage.setItem('rating-auto-import-from-net', '"merge"')
    fireEvent.click(screen.getByRole('button', { name: 'Import from maimai NET…' }))
    expect((screen.getByRole('radio', { name: /^Merge/ }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: 'Disabled' }))
    expect(localStorage.getItem('rating-auto-import-from-net')).toBe('false')
  })

  it('starts a manual import with saved options and closes the dialog', async () => {
    localStorage.setItem(
      'import-net-records',
      JSON.stringify({ region: 'jp', username: 'fixture', password: 'fixture' }),
    )
    localStorage.setItem('rating-auto-import-from-net', '"merge"')
    render(<NetImportSettingsButton />, { wrapper: NetImportSettingsProvider })
    fireEvent.click(screen.getByRole('button', { name: 'Import from maimai NET…' }))
    fireEvent.click(screen.getByRole('button', { name: /Re-import now/ }))
    // the import starts once the complete catalog is there
    await waitFor(() =>
      expect(importFromNETRecords).toHaveBeenCalledWith(
        expect.objectContaining({ getById: expect.any(Function) }),
        expect.anything(),
        'merge',
        undefined,
        {
          region: 'jp',
          username: 'fixture',
          password: 'fixture',
        },
      ),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('SEGA maintenance notice', () => {
  const openSettings = () => {
    render(<NetImportSettingsButton />, { wrapper: NetImportSettingsProvider })
    fireEvent.click(screen.getByRole('button', { name: 'Import from maimai NET…' }))
  }

  it('warns before anyone types credentials while the selected region is in maintenance, until dismissed', async () => {
    netStatus.intl = { maintenance: true, until: null }
    openSettings()
    expect(screen.getByText('maimai NET (International) is under maintenance')).toBeTruthy()
    expect(screen.getByText(/Importing will work again once SEGA restores it/)).toBeTruthy()
    const notice = screen.getByRole('alert')
    fireEvent.click(within(notice).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(sessionStorage.getItem('net-maintenance-notice-dismissed:intl')).toBe('1')
  })

  it('stays quiet when the selected region is up', () => {
    netStatus.jp = { maintenance: true, until: Date.parse('2026-12-05T22:00:00Z') }
    openSettings()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it("says when importing works again, in the viewer's time, inside the server's daily window", () => {
    const previous = process.env.TZ
    process.env.TZ = 'America/Los_Angeles'
    try {
      // 2:00 JST, the end of the international window, is 9:00 AM the day before in Los Angeles
      netStatus.intl = { maintenance: true, until: Date.parse('2026-12-05T17:00:00Z') }
      openSettings()
      expect(screen.getByText('maimai NET (International) is under maintenance')).toBeTruthy()
      expect(
        screen.getByText(
          'maimai NET is in its daily maintenance. Importing will work again at 9:00 AM (your local time).',
        ),
      ).toBeTruthy()
    } finally {
      process.env.TZ = previous
    }
  })
})
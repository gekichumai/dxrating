import { DifficultyEnum, type ServerEnum, TypeEnum, VersionEnum } from '@gekichumai/dxdata'
import type { SongCatalog, VersionedSheet } from '@gekichumai/maimai-domain'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { attachFeatureFlagClient, resetFeatureFlagsForTests } from '@/lib/featureFlags'
import { SessionRecap } from '../SessionRecap'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, search, children, ...props }: { to: string; search?: Record<string, string>; children: ReactNode }) => (
    <a href={search ? `${to}?${new URLSearchParams(search).toString()}` : to} {...props}>
      {children}
    </a>
  ),
}))

const sheet = (id: string, level: number): VersionedSheet =>
  ({
    id,
    songId: `song-${id}`,
    title: `Song ${id}`,
    type: TypeEnum.DX,
    difficulty: DifficultyEnum.Master,
    internalLevelValue: level,
    serverIds: ['jp', 'intl'] as ServerEnum[],
    version: VersionEnum.BUDDiES,
    identity: { songId: `song-${id}`, type: TypeEnum.DX, difficulty: DifficultyEnum.Master },
    isRatingEligible: true,
  }) as unknown as VersionedSheet

const SHEETS = [sheet('a', 13.5), sheet('b', 14.0), sheet('c', 14.5)]
const catalog = {
  version: VersionEnum.CiRCLEPLUS,
  sheets: SHEETS,
  getById: (id: string) => SHEETS.find((item) => item.id === id) ?? null,
} as unknown as SongCatalog

const NOW = Date.parse('2026-12-02T23:00:00+09:00')
const input = {
  previousEntries: [{ sheetId: 'a', achievementRate: 99.5 }],
  nextEntries: [
    { sheetId: 'a', achievementRate: 100.5 },
    { sheetId: 'b', achievementRate: 99 },
  ],
}
const recent = [
  { play: { timestamp: '2026-12-02T22:40:00+09:00' } },
  { play: { timestamp: '2026-12-02T22:35:00+09:00' } },
]

let capture: ReturnType<typeof vi.fn>
const recapEvents = () =>
  capture.mock.calls.filter(([event]) => event === 'session_recap_viewed').map(([, properties]) => properties)

beforeEach(() => {
  capture = vi.fn()
  attachAnalyticsClient({
    capture,
    get_property: () => undefined,
    identify: vi.fn(),
    register: vi.fn(),
    reset: vi.fn(),
  } as unknown as AnalyticsClient)
})
afterEach(() => {
  cleanup()
  resetAnalyticsForTests()
  resetFeatureFlagsForTests()
  vi.unstubAllGlobals()
})

/** The page is on dxrating.net, where experiments follow their PostHog flag; `enabled` undefined: flags not loaded */
const onProductionWithDailyPuzzle = (enabled: boolean | undefined) => {
  vi.stubGlobal('location', new URL('https://dxrating.net/rating'))
  if (enabled === undefined) return
  attachFeatureFlagClient({
    isFeatureEnabled: () => enabled,
    onFeatureFlags: (loaded: () => void) => {
      loaded()
      return () => {}
    },
  } as never)
}

describe('SessionRecap', () => {
  it('shows the rating change, the new bests, the session and a next target', () => {
    render(
      <SessionRecap
        id="with-recent"
        input={{ ...input, recent }}
        source="maimai_net"
        catalog={catalog}
        trigger="manual"
        revealed
        now={NOW}
      />,
    )
    const recap = screen.getByRole('region', { name: 'Since your last import' })
    expect(within(recap).getByText('Last session')).toBeTruthy()
    expect(within(recap).getByText('2 plays')).toBeTruthy()
    expect(within(recap).getByText('New bests')).toBeTruthy()
    expect(within(recap).getByText('100.5000%')).toBeTruthy()
    expect(within(recap).getByText('+1.0000')).toBeTruthy()
    expect(within(recap).getByText('Next target')).toBeTruthy()
    expect(recapEvents()).toEqual([
      expect.objectContaining({
        source: 'maimai_net',
        trigger: 'manual',
        opened_by: 'import',
        new_best_count: 2,
        session_play_count: 2,
      }),
    ])
  })

  it('renders without recent plays and leaves the session out', () => {
    render(
      <SessionRecap
        id="without-recent"
        input={input}
        source="json"
        catalog={catalog}
        trigger="manual"
        revealed
        now={NOW}
      />,
    )
    const recap = screen.getByRole('region', { name: 'Since your last import' })
    expect(within(recap).queryByText('Last session')).toBeNull()
    expect(within(recap).getByText('New bests')).toBeTruthy()
    expect(recapEvents()).toHaveLength(1)
    expect(recapEvents()[0]).not.toHaveProperty('session_play_count')
  })

  it('reports a recap once, however often it is shown', () => {
    const props = {
      id: 'shown-twice',
      input,
      source: 'maimai_net',
      catalog,
      trigger: 'automatic',
      revealed: false,
      now: NOW,
    } as const
    const { unmount } = render(<SessionRecap {...props} />)
    unmount()
    render(<SessionRecap {...props} />)
    expect(recapEvents()).toEqual([expect.objectContaining({ trigger: 'automatic', opened_by: 'visitor' })])
  })

  it('says when an automatic import opened its panel on the recap', () => {
    render(
      <SessionRecap
        id="auto-revealed"
        input={input}
        source="maimai_net"
        catalog={catalog}
        trigger="automatic"
        revealed
        now={NOW}
      />,
    )
    expect(recapEvents()).toEqual([expect.objectContaining({ trigger: 'automatic', opened_by: 'import' })])
  })

  const renderRecap = (id: string) =>
    render(
      <SessionRecap
        id={id}
        input={input}
        source="maimai_net"
        catalog={catalog}
        trigger="automatic"
        revealed
        now={NOW}
      />,
    )
  const linkClicks = () =>
    capture.mock.calls.filter(([event]) => event === 'session_recap_link_clicked').map(([, properties]) => properties)

  it("links to today's puzzle when its flag is on, saying it came from the recap, and reports the click", () => {
    onProductionWithDailyPuzzle(true)
    renderRecap('daily-on')
    const link = screen.getByRole('link', { name: /Daily song puzzle/ })
    expect(link.getAttribute('href')).toBe('/daily?from=recap')
    fireEvent.click(link)
    expect(linkClicks()).toEqual([{ target: 'daily_puzzle' }])
  })

  it('leaves the puzzle out while its flag is off or unknown', () => {
    onProductionWithDailyPuzzle(undefined)
    renderRecap('daily-unknown')
    expect(screen.queryByRole('link', { name: /Daily song puzzle/ })).toBeNull()
    cleanup()
    onProductionWithDailyPuzzle(false)
    renderRecap('daily-off')
    expect(screen.queryByRole('link', { name: /Daily song puzzle/ })).toBeNull()
  })

  it('reports a click on the next target', () => {
    renderRecap('next-target')
    const recap = screen.getByRole('region', { name: 'Since your last import' })
    fireEvent.click(within(recap).getAllByRole('link')[0]!)
    expect(linkClicks()).toEqual([{ target: 'next_target' }])
  })
})
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { DailyChartPuzzleEntry } from './DailyChartPuzzleEntry'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, search, children, ...props }: { to: string; search?: Record<string, string>; children: ReactNode }) => (
    <a href={search ? `${to}?${new URLSearchParams(search).toString()}` : to} {...props}>
      {children}
    </a>
  ),
}))

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('DailyChartPuzzleEntry', () => {
  it('links the song puzzle to the chart puzzle, tagged as coming from /daily', () => {
    vi.stubEnv('VITE_CHART_PUZZLE_ENABLED', 'true')
    render(<DailyChartPuzzleEntry />)
    const link = screen.getByRole('link', { name: /Daily chart puzzle/ })
    expect(link.getAttribute('href')).toBe('/daily/chart?from=daily')
    expect(screen.getByText('Identify today’s maimai song from a short chart excerpt in 8 tries.')).toBeTruthy()
  })

  it('shows nothing while the chart puzzle is off', () => {
    vi.stubEnv('VITE_CHART_PUZZLE_ENABLED', 'false')
    render(<DailyChartPuzzleEntry />)
    expect(screen.queryByRole('link')).toBeNull()
  })
})
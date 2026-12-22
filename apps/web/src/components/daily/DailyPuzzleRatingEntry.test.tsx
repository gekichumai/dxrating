import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { dailyPuzzleNumberAt } from '@gekichumai/maimai-domain'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { DAILY_PUZZLE_STORAGE_KEY } from './dailyPuzzleState'
import { DailyPuzzleRatingEntry } from './DailyPuzzleRatingEntry'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, search, children, ...props }: { to: string; search?: Record<string, string>; children: ReactNode }) => (
    <a href={search ? `${to}?${new URLSearchParams(search).toString()}` : to} {...props}>
      {children}
    </a>
  ),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('DailyPuzzleRatingEntry', () => {
  it('links to today’s puzzle from /rating before analytics loads', () => {
    vi.stubGlobal('location', new URL('https://dxrating.net/rating'))
    render(<DailyPuzzleRatingEntry />)
    const link = screen.getByRole('link', { name: /Daily song puzzle/ })
    expect(link.getAttribute('href')).toBe('/daily?from=rating')
    expect(screen.getByText('A new song to guess every day')).toBeTruthy()
  })

  it('says in how many guesses today’s puzzle was solved on this device', () => {
    const today = dailyPuzzleNumberAt(Date.now())
    const solved = { songId: 'x', solved: true }
    localStorage.setItem(
      DAILY_PUZZLE_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        games: { [today]: { guesses: [{ songId: 'y', solved: false }, solved], answerSongId: 'x' } },
        streak: { current: 1, best: 1, lastSolved: today },
      }),
    )
    render(<DailyPuzzleRatingEntry />)
    expect(screen.getByText('Solved in 2/8')).toBeTruthy()
  })
})
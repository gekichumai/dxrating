import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { dailyPuzzleNumberAt } from '@gekichumai/maimai-domain'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DAILY_PUZZLE_STORAGE_KEY } from '@/components/daily/dailyPuzzleState'
import { HomeHub } from '../HomeHub'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, search, children, ...props }: { to: string; search?: Record<string, string>; children: ReactNode }) => (
    <a href={search ? `${to}?${new URLSearchParams(search).toString()}` : to} {...props}>
      {children}
    </a>
  ),
}))

vi.mock('../useHomeQuickStats', () => ({ useHomeQuickStats: () => null }))

const flag = vi.hoisted(() => ({ daily: undefined as boolean | undefined }))
vi.mock('@/lib/featureFlags', () => ({
  DAILY_PUZZLE_FLAG: 'daily-song-puzzle',
  useFeatureFlag: () => flag.daily,
}))

afterEach(() => {
  flag.daily = undefined
  localStorage.clear()
})

const recentSongs = [
  { songId: 'song-a', title: 'Song A', imageName: 'song-a', href: '/songs/song-a' },
  { songId: 'song-b', title: 'Song B', imageName: 'song-b', href: '/songs/song-b' },
]

describe('HomeHub', () => {
  it('folds the new charts below sm, by CSS, so the server render suits every width', () => {
    const html = renderToString(<HomeHub recentSongs={recentSongs} />)

    expect(html).toContain('aria-expanded="false"')
    expect(html).toMatch(/class="material-surface w-full hidden sm:block"/)
  })

  it('unfolds and folds the new charts with the heading button', () => {
    render(<HomeHub recentSongs={recentSongs} />)
    const toggle = screen.getByRole('button', { name: 'Latest charts' })
    const content = document.getElementById(toggle.getAttribute('aria-controls')!)!

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(content.className).not.toContain('hidden')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(content.className).toContain('hidden sm:block')
  })

  it('keeps the B50 card in the server render, where the daily puzzle flag is unknown', () => {
    flag.daily = undefined
    const html = renderToString(<HomeHub recentSongs={recentSongs} />)

    expect(html).toContain('href="/rating"')
    expect(html).not.toContain('href="/daily"')
  })

  it('puts the daily puzzle in the B50 card’s slot once the flag is on', () => {
    flag.daily = true
    render(<HomeHub recentSongs={recentSongs} />)
    const cards = screen.getAllByRole('listitem').map((item) => item.querySelector('a')?.getAttribute('href'))

    // The link says it came from home; the puzzle reports that with its view and drops it from the address
    expect(cards).toContain('/daily?from=home')
    expect(cards).not.toContain('/rating')
    expect(screen.getByRole('link', { name: /Daily song puzzle/ })).toBeTruthy()
    expect(screen.getByText('A new song to guess every day')).toBeTruthy()
  })

  it('keeps the B50 card while the flag is off', () => {
    flag.daily = false
    render(<HomeHub recentSongs={recentSongs} />)

    expect(screen.getByRole('link', { name: /My B50/ }).getAttribute('href')).toBe('/rating')
    expect(screen.queryByRole('link', { name: /Daily song puzzle/ })).toBeNull()
  })

  it('says in how many guesses today’s puzzle was solved on this device', () => {
    flag.daily = true
    const today = dailyPuzzleNumberAt(Date.now())
    const guesses = [{ solved: false }, { solved: false }, { solved: true }]
    localStorage.setItem(
      DAILY_PUZZLE_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        games: { [today]: { guesses, answerSongId: 'dsng_a' } },
        streak: { current: 1, best: 1, lastSolved: today },
      }),
    )
    render(<HomeHub recentSongs={recentSongs} />)

    expect(screen.getByText('Solved in 3/8')).toBeTruthy()
  })
})
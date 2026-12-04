import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachAnalyticsClient, resetAnalyticsForTests } from '@/lib/analytics'
import { DailyPuzzleHintPanel } from './DailyPuzzleHintPanel'

const guess = (index: number, overrides: Partial<DailyGuessFeedbackDto> = {}): DailyGuessFeedbackDto => ({
  songId: `dsng_aaaaaaaaa${index}`,
  solved: false,
  genre: { value: 'maimai', verdict: 'match' },
  version: { value: 'Splash PLUS', verdict: 'near', direction: 'higher' },
  bpm: { value: 190, verdict: 'near', direction: 'lower' },
  level: { value: '13', internalLevel: 13.3, verdict: 'near', direction: 'higher' },
  artist: { value: 'Demo artist', verdict: 'miss' },
  ...overrides,
})

const guesses = (count: number) => Array.from({ length: count }, (_, index) => guess(index))

describe('DailyPuzzleHintPanel', () => {
  it('stays away for the first two guesses', () => {
    render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(2)} />)
    expect(screen.queryByTestId('daily-hint-panel')).toBeNull()
  })

  it('offers itself folded from the third guess, and unfolds to links built from the verdicts', () => {
    render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(3)} />)
    const toggle = screen.getByRole('button', { name: 'Stuck? Look it up' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    // Folded by a class: the `hidden` attribute loses to the content's own display class
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)!.className).toBe('hidden')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'))
    expect(hrefs).toEqual([
      '/?genre=maimai',
      '/versions/universe',
      '/versions/universe-plus',
      '/constants/13p',
      '/constants/13',
      '/?genre=maimai&constant=13.4-13.8&difficulties=master',
    ])
    expect(screen.getByText('175–189')).toBeTruthy()
  })

  it('opens by itself from the sixth guess', () => {
    render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(6)} />)
    expect(screen.getByRole('button', { name: 'Stuck? Look it up' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('opens by itself once: a player who folds it keeps it folded on later guesses', () => {
    const { rerender } = render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(5)} />)
    const toggle = () => screen.getByRole('button', { name: 'Stuck? Look it up' })
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    rerender(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(6)} />)
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    rerender(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(7)} />)
    rerender(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(8)} />)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
  })

  it('writes a level range that reaches 15.0 or 1.0 as open at that end', () => {
    const high = { value: '14+', internalLevel: 14.8, verdict: 'near', direction: 'higher' } as const
    const { unmount } = render(
      <DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(6).map((entry) => ({ ...entry, level: high }))} />,
    )
    expect(screen.getByText('14.9 or more')).toBeTruthy()
    unmount()
    const low = { value: '2', internalLevel: 2, verdict: 'miss', direction: 'lower' } as const
    render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(6).map((entry) => ({ ...entry, level: low }))} />)
    expect(screen.getByText('1.4 or less')).toBeTruthy()
  })

  describe('analytics', () => {
    afterEach(() => resetAnalyticsForTests())

    it('reports opening by itself once per puzzle, not again on a remount', () => {
      // PostHog is the boundary: a fake client records what the panel sends
      // Drop what earlier tests queued before a client loaded
      resetAnalyticsForTests()
      const capture = vi.fn()
      attachAnalyticsClient({ capture, get_property: vi.fn(), identify: vi.fn(), register: vi.fn(), reset: vi.fn() })
      const autoShown = () =>
        capture.mock.calls.filter(
          ([event, properties]) => event === 'daily_puzzle_hint_shown' && properties.trigger === 'auto',
        )
      render(<DailyPuzzleHintPanel puzzleNumber={9} guesses={guesses(6)} />)
      cleanup()
      render(<DailyPuzzleHintPanel puzzleNumber={9} guesses={guesses(7)} />)
      expect(autoShown()).toHaveLength(1)
      cleanup()
      render(<DailyPuzzleHintPanel puzzleNumber={10} guesses={guesses(6)} />)
      expect(autoShown()).toHaveLength(2)
    })
  })
})
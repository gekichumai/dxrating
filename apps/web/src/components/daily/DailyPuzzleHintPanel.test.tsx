import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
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
  // Each test starts as a device that has not seen the panel yet
  beforeEach(() => window.localStorage.clear())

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
      '/?genre=maimai&filters=default',
      '/versions/universe',
      '/versions/universe-plus',
      '/constants/13p',
      '/constants/13',
      '/?genre=maimai&constant=13.4-13.8&difficulties=master',
    ])
    expect(screen.getByText('175–189')).toBeTruthy()
  })

  it('links the artist search with the default filters, whatever this tab filtered the list to before', () => {
    const matched = guesses(3).map((entry) => ({
      ...entry,
      artist: { value: 'Demo artist', verdict: 'match' as const },
    }))
    render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={matched} />)
    fireEvent.click(screen.getByRole('button', { name: 'Stuck? Look it up' }))
    const artistLink = screen.getByRole('link', { name: 'Songs by this artist' })
    expect(artistLink.getAttribute('href')).toBe('/?q=Demo%20artist&filters=default')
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

  it('keeps a fold across a reload: it does not open by itself again for the same puzzle', () => {
    render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(6)} />)
    const toggle = () => screen.getByRole('button', { name: 'Stuck? Look it up' })
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    // A reload: a fresh mount that only has what storage kept
    cleanup()
    render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(7)} />)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    // The next puzzle opens by itself again
    cleanup()
    render(<DailyPuzzleHintPanel puzzleNumber={5} guesses={guesses(6)} />)
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
  })

  it('keeps a panel the player opened by hand open across a reload', () => {
    render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(4)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Stuck? Look it up' }))
    cleanup()
    render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(4)} />)
    expect(screen.getByRole('button', { name: 'Stuck? Look it up' }).getAttribute('aria-expanded')).toBe('true')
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
    const capture = vi.fn()
    const shown = (trigger: 'auto' | 'toggle') =>
      capture.mock.calls.filter(
        ([event, properties]) => event === 'daily_puzzle_hint_shown' && properties.trigger === trigger,
      )
    const autoShown = () => shown('auto')

    beforeEach(() => {
      // PostHog is the boundary: a fake client records what the panel sends
      // Drop what earlier tests queued before a client loaded
      resetAnalyticsForTests()
      capture.mockReset()
      attachAnalyticsClient({ capture, get_property: vi.fn(), identify: vi.fn(), register: vi.fn(), reset: vi.fn() })
    })
    afterEach(() => resetAnalyticsForTests())

    it('reports opening by itself once per puzzle, not again on a remount', () => {
      render(<DailyPuzzleHintPanel puzzleNumber={9} guesses={guesses(6)} />)
      cleanup()
      render(<DailyPuzzleHintPanel puzzleNumber={9} guesses={guesses(7)} />)
      expect(autoShown()).toHaveLength(1)
      cleanup()
      render(<DailyPuzzleHintPanel puzzleNumber={10} guesses={guesses(6)} />)
      expect(autoShown()).toHaveLength(2)
    })

    it('does not report opening by itself when the player already opened it by hand', () => {
      const toggle = () => screen.getByRole('button', { name: 'Stuck? Look it up' })
      const { rerender } = render(<DailyPuzzleHintPanel puzzleNumber={11} guesses={guesses(3)} />)
      fireEvent.click(toggle())
      rerender(<DailyPuzzleHintPanel puzzleNumber={11} guesses={guesses(5)} />)
      rerender(<DailyPuzzleHintPanel puzzleNumber={11} guesses={guesses(6)} />)
      expect(toggle().getAttribute('aria-expanded')).toBe('true')
      expect(shown('toggle')).toHaveLength(1)
      expect(autoShown()).toHaveLength(0)
      // Nor after a reload past the threshold: the panel already counted as having opened
      cleanup()
      render(<DailyPuzzleHintPanel puzzleNumber={11} guesses={guesses(7)} />)
      expect(autoShown()).toHaveLength(0)
    })

    it('reports opening by itself when the player opened it by hand and folded it again before the sixth guess', () => {
      const toggle = () => screen.getByRole('button', { name: 'Stuck? Look it up' })
      const { rerender } = render(<DailyPuzzleHintPanel puzzleNumber={12} guesses={guesses(4)} />)
      fireEvent.click(toggle())
      fireEvent.click(toggle())
      rerender(<DailyPuzzleHintPanel puzzleNumber={12} guesses={guesses(6)} />)
      expect(toggle().getAttribute('aria-expanded')).toBe('true')
      expect(autoShown()).toHaveLength(1)
      expect(autoShown()[0]![1]).toMatchObject({ puzzle_number: 12, guess_count: 6, trigger: 'auto' })
    })

    it('reports opening by itself on a reload at the sixth guess when it had not opened yet', () => {
      render(<DailyPuzzleHintPanel puzzleNumber={13} guesses={guesses(6)} />)
      expect(autoShown()).toHaveLength(1)
    })
  })
})
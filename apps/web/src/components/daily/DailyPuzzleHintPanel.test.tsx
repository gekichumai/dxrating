import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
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
      '/?genre=maimai&versions=universe%2Cuniverse-plus&constant=13.4-13.8&difficulties=master',
    ])
    expect(screen.getByText('175–189')).toBeTruthy()
  })

  it('opens by itself from the sixth guess', () => {
    render(<DailyPuzzleHintPanel puzzleNumber={4} guesses={guesses(6)} />)
    expect(screen.getByRole('button', { name: 'Stuck? Look it up' }).getAttribute('aria-expanded')).toBe('true')
  })
})
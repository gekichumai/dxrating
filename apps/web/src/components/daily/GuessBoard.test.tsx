import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vite-plus/test'
import { GuessBoard } from './DailyPuzzlePage'

const guess: DailyGuessFeedbackDto = {
  songId: 'dsng_aaaaaaaaaa',
  solved: false,
  genre: { value: 'maimai', verdict: 'match' },
  version: { value: 'FiNALE', verdict: 'miss', direction: 'higher' },
  bpm: { value: 190, verdict: 'near', direction: 'lower' },
  level: { value: '13', internalLevel: 13.3, verdict: 'near', direction: 'higher' },
  artist: { value: 'Demo artist', verdict: 'miss' },
}

describe('GuessBoard', () => {
  it('shows the MASTER internal level as a number, not the level label', () => {
    render(<GuessBoard guesses={[guess]} />)
    expect(screen.getByText('13.3')).toBeTruthy()
    expect(screen.queryByText('13')).toBeNull()
  })

  it('says which way the answer lies in words for each ordered clue', () => {
    const { container } = render(<GuessBoard guesses={[guess]} />)
    const chips = [...container.querySelectorAll('[data-direction]')].map((chip) => chip.textContent)
    expect(chips).toEqual(['Newer', 'Slower', 'Higher'])
    expect(container.textContent).toContain('the answer is newer')
  })

  it('explains a yellow cell on a tap, and only yellow cells', async () => {
    render(<GuessBoard guesses={[guess]} />)
    const near = screen.getAllByRole('button')
    expect(near.map((cell) => cell.dataset.verdict)).toEqual(['near', 'near'])

    await act(async () => fireEvent.click(near[1]!))
    expect((await screen.findByRole('tooltip')).textContent).toBe(
      'Close: the answer’s MASTER internal level is 0.1–0.5 higher.',
    )
  })
})
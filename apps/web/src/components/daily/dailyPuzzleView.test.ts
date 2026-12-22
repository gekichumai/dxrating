import { beforeEach, describe, expect, it } from 'vite-plus/test'
import { claimDailyPuzzleView, resetDailyPuzzleViewsForTests } from './dailyPuzzleView'

/** A sessionStorage that refuses every call, as a blocked one does */
const throwingStorage = (): Storage =>
  new Proxy({} as Storage, {
    get: () => () => {
      throw new DOMException('blocked', 'SecurityError')
    },
  })

describe('claimDailyPuzzleView', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    resetDailyPuzzleViewsForTests()
  })

  it('claims each puzzle once per tab session', () => {
    expect(claimDailyPuzzleView(12)).toBe(true)
    expect(claimDailyPuzzleView(12)).toBe(false)
    expect(claimDailyPuzzleView(13)).toBe(true)
  })

  it('keeps the claim in sessionStorage, so a reload of the page in the same tab claims nothing', () => {
    expect(claimDailyPuzzleView(12)).toBe(true)
    // A reload starts the module again; the tab's sessionStorage stays
    resetDailyPuzzleViewsForTests()
    expect(claimDailyPuzzleView(12)).toBe(false)
  })

  it('falls back to this page’s memory where sessionStorage throws or is missing', () => {
    expect(claimDailyPuzzleView(12, throwingStorage())).toBe(true)
    expect(claimDailyPuzzleView(12, throwingStorage())).toBe(false)
    expect(claimDailyPuzzleView(12, null)).toBe(false)
    expect(claimDailyPuzzleView(13, null)).toBe(true)
  })
})
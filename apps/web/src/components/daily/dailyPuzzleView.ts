import { browserStorage } from '@/utils/persisted'

/**
 * `daily_puzzle_viewed` goes out once per puzzle per tab (gekichumai/meta#99). The page unmounts whenever the player
 * follows a link inside the app (a hint chip, the tab bar), and Back mounts it again on an address that has already
 * lost its `?from=`; reporting that mount would count a second view, and as `direct`. The first view of a puzzle in
 * a tab is the one reported, with the entry it came through.
 */
const SESSION_KEY_PREFIX = 'dxrating-daily-puzzle-viewed:'

/** The puzzles this page has reported where the tab's sessionStorage is unavailable (blocked, or full) */
const viewedInMemory = new Set<number>()

/** Whether this is the tab's first view of puzzle `number`; it then counts as viewed for the rest of the tab session */
export const claimDailyPuzzleView = (number: number, storage: Storage | null = browserStorage('session')): boolean => {
  try {
    if (!storage) throw new Error('sessionStorage is unavailable')
    const key = SESSION_KEY_PREFIX + number
    if (storage.getItem(key) !== null) return false
    storage.setItem(key, '1')
    return true
  } catch {
    if (viewedInMemory.has(number)) return false
    viewedInMemory.add(number)
    return true
  }
}

/** Test-only: forget the puzzles reported without sessionStorage */
export const resetDailyPuzzleViewsForTests = () => {
  viewedInMemory.clear()
}
import { beforeEach, vi } from 'vite-plus/test'
import { resetTurnstileDouble } from './turnstile'

// Every test renders the shared Turnstile double (./turnstile.tsx): it passes its check as it mounts, unless the test
// calls holdTurnstileCheck()
vi.mock('@marsidev/react-turnstile', () => import('./turnstile'))

beforeEach(() => {
  resetTurnstileDouble()
})
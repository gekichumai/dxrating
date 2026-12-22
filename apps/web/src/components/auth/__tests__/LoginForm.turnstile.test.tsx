import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { holdTurnstileCheck, passTurnstileCheck, turnstileWidget } from '@/test-utils/turnstile'

// The site key is read when LoginForm's module loads, so stub it before importing the form
vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-site-key')

const { emailSignIn, page } = vi.hoisted(() => ({
  emailSignIn: vi.fn(),
  page: { theme: 'light' as 'light' | 'dark' },
}))

// A controllable matchMedia: `narrow` decides whether max-width queries match, and flipping it notifies listeners the
// way a real viewport resize across the breakpoint would
const viewport = { narrow: false, listeners: new Set<() => void>() }
function setNarrow(narrow: boolean) {
  viewport.narrow = narrow
  for (const listener of viewport.listeners) listener()
}
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  writable: true,
  value: (query: string) => ({
    get matches() {
      return query.includes('max-width') && viewport.narrow
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: () => void) => viewport.listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => viewport.listeners.delete(listener),
    addListener: (listener: () => void) => viewport.listeners.add(listener),
    removeListener: (listener: () => void) => viewport.listeners.delete(listener),
    dispatchEvent: () => false,
  }),
})

vi.mock('@/lib/auth-client', () => ({
  authClient: {
    getLastUsedLoginMethod: () => null,
    signIn: { email: emailSignIn, passkey: vi.fn(), social: vi.fn() },
    signUp: { email: vi.fn() },
    passkey: { addPasskey: vi.fn() },
  },
}))
// The page theme (useResolvedTheme has its own tests); this file is about the token lifecycle
vi.mock('@/utils/useResolvedTheme', () => ({ useResolvedTheme: () => page.theme }))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))
vi.mock('web-haptics/react', () => ({ useWebHaptics: () => ({ trigger: vi.fn() }) }))

describe('LoginForm Turnstile across a widget replacement', () => {
  // The first import of LoginForm transforms its whole module graph, which takes seconds when the full suite runs in
  // parallel; do it once here instead of inside the 5s per-test timeout
  beforeAll(async () => {
    await import('../LoginForm')
  }, 60_000)
  // The real wrapper removes and re-renders the widget when options.theme or options.size changes; the shared double
  // (test-utils/turnstile.tsx) records what it was given, and here each widget passes only when the test says so
  beforeEach(() => {
    holdTurnstileCheck()
  })
  afterEach(() => {
    page.theme = 'light'
    viewport.narrow = false
    viewport.listeners.clear()
    vi.clearAllMocks()
  })

  it('drops the old widget token when the theme recreates the widget and submits the replacement token', async () => {
    emailSignIn.mockResolvedValue({ error: null })
    const { LoginForm } = await import('../LoginForm')
    const { rerender } = render(<LoginForm />)

    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'demo@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue with email' }))
    fireEvent.change(await screen.findByLabelText(/^Password/), { target: { value: 'demo-password' } })
    const submit = () => document.querySelector<HTMLButtonElement>('form button[type="submit"]') as HTMLButtonElement

    expect(turnstileWidget()?.options?.theme).toBe('light')
    passTurnstileCheck('light-token')

    // The theme changes: the widget is recreated dark and the light widget's token must not be submitted
    page.theme = 'dark'
    rerender(<LoginForm />)
    expect(turnstileWidget()?.options?.theme).toBe('dark')
    // Submit stays enabled (validation happens on submit), but without a token from the new widget nothing is sent
    fireEvent.click(submit())
    await screen.findByText(/security check/i)
    expect(emailSignIn).not.toHaveBeenCalled()

    passTurnstileCheck('dark-token')
    fireEvent.click(submit())

    await waitFor(() => expect(emailSignIn).toHaveBeenCalledTimes(1))
    expect(emailSignIn.mock.calls[0][0].fetchOptions).toEqual({ headers: { 'x-captcha-response': 'dark-token' } })
  })

  it('drops the old widget token when the viewport crosses the compact breakpoint and submits the replacement token', async () => {
    emailSignIn.mockResolvedValue({ error: null })
    const { LoginForm } = await import('../LoginForm')
    render(<LoginForm />)

    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'demo@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue with email' }))
    fireEvent.change(await screen.findByLabelText(/^Password/), { target: { value: 'demo-password' } })
    const submit = () => document.querySelector<HTMLButtonElement>('form button[type="submit"]') as HTMLButtonElement

    expect(turnstileWidget()?.options?.size).toBe('flexible')
    passTurnstileCheck('flexible-token')

    // The viewport narrows: the widget is recreated compact and the flexible widget's token must not be submitted
    act(() => setNarrow(true))
    expect(turnstileWidget()?.options?.size).toBe('compact')
    fireEvent.click(submit())
    await screen.findByText(/security check/i)
    expect(emailSignIn).not.toHaveBeenCalled()

    passTurnstileCheck('compact-token')
    fireEvent.click(submit())

    await waitFor(() => expect(emailSignIn).toHaveBeenCalledTimes(1))
    expect(emailSignIn.mock.calls[0][0].fetchOptions).toEqual({ headers: { 'x-captcha-response': 'compact-token' } })
  })
})
describe('LoginForm Turnstile after a failed sign-in', () => {
  beforeAll(async () => {
    await import('../LoginForm')
  }, 60_000)
  afterEach(() => {
    vi.clearAllMocks()
  })

  // The form resets the widget after every attempt; the widget then checks again and the retry sends the new token
  it('sends a token again on the retry after a failed sign-in', async () => {
    emailSignIn
      .mockResolvedValueOnce({ error: { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid', status: 401 } })
      .mockResolvedValueOnce({ error: null })
    const { LoginForm } = await import('../LoginForm')
    render(<LoginForm />)

    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'demo@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue with email' }))
    fireEvent.change(await screen.findByLabelText(/^Password/), { target: { value: 'demo-password' } })
    const submit = () => document.querySelector<HTMLButtonElement>('form button[type="submit"]') as HTMLButtonElement

    fireEvent.click(submit())
    await waitFor(() => expect(emailSignIn).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(submit().disabled).toBe(false))

    fireEvent.click(submit())
    await waitFor(() => expect(emailSignIn).toHaveBeenCalledTimes(2))
    expect(emailSignIn.mock.calls[1][0].fetchOptions).toEqual({ headers: { 'x-captcha-response': 'test-token' } })
    expect(screen.queryByText(/security check/i)).toBeNull()
  })
})
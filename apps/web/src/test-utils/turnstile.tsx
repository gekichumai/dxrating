import type { TurnstileInstance } from '@marsidev/react-turnstile'
import { act, type Ref, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'

/**
 * The one Cloudflare Turnstile double for web tests. `setup-turnstile.ts` puts it in place of `@marsidev/react-turnstile`
 * for every test file, so a test never declares its own (test-boundaries/shared-test-double).
 *
 * A widget passes its check in the same commit that mounts it (a layout effect, not an effect): a test can interact as
 * soon as the widget is in the document. A double that passed in an effect let tests click before the check had passed
 * when the machine was busy (gekichumai/dxrating#693). Like the real widget, `reset()` through the ref runs the check
 * again, and it passes in the commit after the reset, so a form that resets the widget and clears its token in one
 * handler gets a new token. A test of the waiting state calls `holdTurnstileCheck()` and then `passTurnstileCheck(token)`
 * when it wants the check to pass; after a reset, a held widget waits for `passTurnstileCheck` again.
 */

interface TurnstileDoubleProps {
  ref?: Ref<Pick<TurnstileInstance, 'reset'> | undefined>
  siteKey?: string
  onSuccess?: (token: string) => void
  onExpire?: () => void
  options?: { theme?: string; size?: string }
}

const state = {
  passOnMount: true,
  /** The props of the widget rendered last */
  widget: undefined as TurnstileDoubleProps | undefined,
}

export const TURNSTILE_TEST_TOKEN = 'test-token'

/** The props the form rendered the widget with last, such as its theme and size */
export function turnstileWidget(): TurnstileDoubleProps | undefined {
  return state.widget
}

/** Widgets mounted from now on, in this test, wait for `passTurnstileCheck` instead of passing as they mount */
export function holdTurnstileCheck() {
  state.passOnMount = false
}

/** The current widget passes its check with this token */
export function passTurnstileCheck(token = TURNSTILE_TEST_TOKEN) {
  act(() => state.widget?.onSuccess?.(token))
}

/** Called before each test by setup-turnstile.ts */
export function resetTurnstileDouble() {
  state.passOnMount = true
  state.widget = undefined
}

export function Turnstile(props: TurnstileDoubleProps) {
  state.widget = props
  const passes = state.passOnMount
  const { onSuccess, ref } = props
  // Check 0 runs as the widget mounts, and each reset() starts the next one. Each check passes once: a re-render of the
  // same widget does not check again
  const [check, setCheck] = useState(0)
  const passedCheck = useRef(-1)
  useImperativeHandle(ref, () => ({ reset: () => setCheck((n) => n + 1) }), [])
  useLayoutEffect(() => {
    if (!passes || passedCheck.current === check) return
    passedCheck.current = check
    onSuccess?.(TURNSTILE_TEST_TOKEN)
  }, [passes, check, onSuccess])
  return <div data-testid="turnstile" data-theme={props.options?.theme} data-size={props.options?.size} />
}
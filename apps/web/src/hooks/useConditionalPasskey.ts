import { WebAuthnAbortService } from '@simplewebauthn/browser'
import { useEffectOnce as useMountEffect, useLatest } from 'react-use'
import { authClient } from '../lib/auth-client'

/**
 * Offers the visitor's passkeys in the browser's autofill (conditional mediation) while the calling component is
 * mounted, and signs in with the one they pick; `onSignedIn` then runs. Browsers without conditional mediation are left
 * alone.
 *
 * The only place that starts a passkey autofill request (lint: dxrating/webauthn-request-owner). Unmounting cancels the
 * request, not only its result: a request left pending stays in the browser, and on the next form submission Chrome
 * (or a password manager) raised it as the full "Use a saved passkey" dialog over the sign-up's own result
 * (gekichumai/dxrating#690). Every ceremony goes through simplewebauthn, so cancelling its ceremony aborts the
 * request, or does nothing when none is pending.
 */
export function useConditionalPasskey(onSignedIn: () => void) {
  const latest = useLatest(onSignedIn)
  useMountEffect(() => {
    let active = true

    const signInWithConditionalPasskey = async () => {
      if (
        typeof PublicKeyCredential === 'undefined' ||
        typeof PublicKeyCredential.isConditionalMediationAvailable !== 'function'
      ) {
        return
      }

      const available = await PublicKeyCredential.isConditionalMediationAvailable()
      if (!active || !available) return

      const { error } = await authClient.signIn.passkey({ autoFill: true })
      if (!active || error) return
      latest.current()
    }

    signInWithConditionalPasskey().catch(() => {})
    return () => {
      active = false
      WebAuthnAbortService.cancelCeremony()
    }
  })
}
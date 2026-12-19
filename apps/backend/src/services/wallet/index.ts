import type { WalletPlayerCardInput } from '@gekichumai/api-contract'
import { Clock, Context, Data, Effect, Layer } from 'effect'
import { AppConfig } from '../../config'
import { reportBackgroundFailure } from '../../lib/functions/sentry'
import { readSigningIdentity, WalletCertificateError, type WalletPassSettings } from './certificate'
import { buildPlayerCard } from './player-card'

/**
 * The Apple Wallet player card (gekichumai/meta#134): signs a pass from what the app sends and keeps nothing. The card
 * is available only while a working certificate is configured (`config.walletPass`), and the app shows the feature only
 * then, so the certificate is also the feature's switch.
 */

/** No certificate is configured, or the configured one can't sign now */
export class WalletUnavailable extends Data.TaggedError('WalletUnavailable')<{}> {}

export class WalletSigningError extends Data.TaggedError('WalletSigningError')<{ readonly cause: unknown }> {}

export class WalletCards extends Context.Service<
  WalletCards,
  {
    readonly available: Effect.Effect<boolean>
    readonly signPlayerCard: (
      card: WalletPlayerCardInput,
    ) => Effect.Effect<Uint8Array, WalletUnavailable | WalletSigningError>
  }
>()('dxrating/WalletCards') {}

/** A certificate this close to its end is reported, so it is renewed before the card disappears from the app */
export const RENEWAL_NOTICE_MS = 30 * 24 * 60 * 60 * 1000

export function makeWalletCards(
  settings: WalletPassSettings | undefined,
  report: (error: Error) => void = (error) => reportBackgroundFailure(error, { tags: { component: 'wallet' } }),
): Context.Service.Shape<typeof WalletCards> {
  let resolved: ReturnType<typeof readSigningIdentity> | null | undefined
  const reported = new Set<string>()
  const reportOnce = (error: Error) => {
    if (reported.has(error.message)) return
    reported.add(error.message)
    report(error)
  }

  const identityAt = (now: number) => {
    if (!settings) return null
    if (resolved === undefined) {
      try {
        resolved = readSigningIdentity(settings)
      } catch (error) {
        resolved = null
        reportOnce(
          error instanceof WalletCertificateError
            ? error
            : new WalletCertificateError('The pass certificate cannot be read'),
        )
      }
    }
    if (!resolved) return null
    const expires = resolved.notAfter.getTime()
    if (now >= expires || now < resolved.notBefore.getTime()) {
      reportOnce(new WalletCertificateError('The pass certificate is expired or not valid yet: the card is off'))
      return null
    }
    if (expires - now < RENEWAL_NOTICE_MS) {
      reportOnce(
        new WalletCertificateError(`Renew the pass certificate: it expires on ${resolved.notAfter.toISOString()}`),
      )
    }
    return resolved
  }

  return {
    available: Effect.map(Clock.currentTimeMillis, (now) => identityAt(now) !== null),
    signPlayerCard: Effect.fn('WalletCards.signPlayerCard')(function* (card) {
      const now = yield* Clock.currentTimeMillis
      const identity = identityAt(now)
      if (!identity) return yield* new WalletUnavailable()
      return yield* Effect.tryPromise({
        try: () => buildPlayerCard(card, identity, new Date(now)),
        catch: (cause) => new WalletSigningError({ cause }),
      })
    }),
  }
}

export const WalletCardsLive = Layer.effect(
  WalletCards,
  Effect.map(AppConfig, (config) => makeWalletCards(config.walletPass)),
)
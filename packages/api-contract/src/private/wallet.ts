import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'
import { credentials } from '../credentials.ts'
import { PgInteger, PgText } from './storable.ts'

const oc = contractBuilder.errors({})

/** Every Wallet route carries these tags; `internal` keeps it out of the public OpenAPI document */
export const PRIVATE_WALLET_TAGS = ['internal', 'wallet']

/**
 * The Apple Wallet player card (gekichumai/meta#134). The iOS app sends what the card shows and gets a signed pass
 * back. The routes need no session, and the server keeps nothing: the card's content exists only in the request and in
 * the pass it answers.
 */

/** The dan courses' game IDs: 0 to 10, 12 to 22 and 23. There is no 11. */
export const WALLET_DAN_IDS = [...Array(24).keys()].filter((id) => id !== 11)

/** The class game IDs, B5 (0) to LEGEND (25) */
export const WALLET_CLASS_ID_MAX = 25

export const WalletPlayerCardStatusSchema = z.object({
  /** Whether this server can sign a card now. The app shows the feature only when it is true. */
  available: z.boolean(),
})
export type WalletPlayerCardStatus = z.infer<typeof WalletPlayerCardStatusSchema>

export const WalletPlayerCardInputSchema = z
  .object({
    /** A random UUID the app made for this card. It is the pass's serial number, so a new pass replaces the old one. */
    cardId: PgText.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    region: z.enum(['jp', 'intl', 'cn']),
    playerName: PgText.trim().min(1).max(32),
    rating: PgInteger.min(0).max(99_999),
    /** Digits only, shown on the back of the card. Sent only when the player asked for it. */
    friendCode: PgText.regex(/^\d{8,20}$/).optional(),
    danId: PgInteger.refine((id) => WALLET_DAN_IDS.includes(id), 'unknown dan').optional(),
    classId: PgInteger.min(0).max(WALLET_CLASS_ID_MAX).optional(),
  })
  .strict()
export type WalletPlayerCardInput = z.infer<typeof WalletPlayerCardInputSchema>

export const WalletPlayerCardOutputSchema = z.object({
  /** The signed `.pkpass` archive, base64 */
  pass: PgText,
})
export type WalletPlayerCardOutput = z.infer<typeof WalletPlayerCardOutputSchema>

export const walletContract = {
  playerCardStatus: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/wallet/player-card',
        summary: 'Whether the Apple Wallet player card is available',
        tags: PRIVATE_WALLET_TAGS,
        spec: (spec) => ({ ...spec, security: [] }),
      }),
    )
    .output(WalletPlayerCardStatusSchema),
  signPlayerCard: oc
    .meta(
      openapi({
        method: 'POST',
        path: '/wallet/player-card',
        summary: 'Sign an Apple Wallet player card',
        tags: PRIVATE_WALLET_TAGS,
        spec: (spec) => ({ ...spec, security: [] }),
      }),
      // No credential, but a player name with a friend code: this keeps the request data out of logs and telemetry
      credentials('secret'),
    )
    .input(WalletPlayerCardInputSchema)
    .output(WalletPlayerCardOutputSchema),
}
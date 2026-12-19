import type { WalletPlayerCardInput } from '@gekichumai/api-contract'
import { strToU8 } from 'fflate'
import { packPass, type PassFiles } from './archive'
import { CARD_BACKGROUND, cardImages } from './artwork'
import type { PassSigningIdentity } from './certificate'
import { cardStringFiles, type CardText } from './strings'

/** Dan names by the game's ID (`baseDaniId` of its courses, which has no 11). Shown as they are in every language. */
const DAN_NAMES: Readonly<Record<number, string>> = {
  0: '初心者',
  ...Object.fromEntries([...'一二三四五六七八九十'].map((n, i) => [i + 1, i === 0 ? '初段' : `${n}段`])),
  ...Object.fromEntries([...'一二三四五六七八九十'].map((n, i) => [i + 12, i === 0 ? '真初段' : `真${n}段`])),
  22: '真皆伝',
  23: '裏皆伝',
}

export const danName = (id: number): string | undefined => DAN_NAMES[id]

/** Class names by the game's ID: B5 to B1, then A, S, SS and SSS the same way, then LEGEND */
export const className = (id: number): string | undefined => {
  if (id === 25) return 'LEGEND'
  const letter = ['B', 'A', 'S', 'SS', 'SSS'][Math.floor(id / 5)]
  return letter && `${letter}${5 - (id % 5)}`
}

const SERVERS = { jp: 'Japan', intl: 'International', cn: 'China' } as const satisfies Record<
  WalletPlayerCardInput['region'],
  CardText
>

/** `1234567890123` → `1234 5678 9012 3`, easier to read out */
const groupDigits = (digits: string) => digits.replace(/\d{4}(?=\d)/g, '$& ')

const APP_STORE_ID = 6797069834

interface Field {
  readonly key: string
  readonly label: CardText
  readonly value: string | number
  readonly [option: string]: unknown
}

const field = (key: string, label: CardText, value: string | number, options: Record<string, unknown> = {}): Field => ({
  key,
  label,
  value,
  ...options,
})

/**
 * The card's `pass.json`, a store card: https://developer.apple.com/documentation/walletpasses/pass
 *
 * It names no web service (`webServiceURL`), so Wallet never contacts DXRating and the server keeps nothing. The app
 * replaces the pass with a new one after the Rating changes, and a later version of the card may add a web service
 * that way too. No field has a `changeMessage`, so an update shows no notification.
 */
export function playerCardJson(
  card: WalletPlayerCardInput,
  identity: Pick<PassSigningIdentity, 'passTypeIdentifier' | 'teamIdentifier'>,
  updatedAt: Date,
) {
  const dan = card.danId === undefined ? undefined : danName(card.danId)
  const rank = card.classId === undefined ? undefined : className(card.classId)
  const description: CardText = 'DXRating player card'
  const about: CardText =
    'Made in the DXRating app from the scores and details you entered or imported. It is not an official card, and it updates when your Rating changes in the app.'
  return {
    formatVersion: 1,
    passTypeIdentifier: identity.passTypeIdentifier,
    teamIdentifier: identity.teamIdentifier,
    serialNumber: card.cardId,
    organizationName: 'DXRating',
    description,
    sharingProhibited: true,
    associatedStoreIdentifiers: [APP_STORE_ID],
    // Read by the app: a reinstalled app finds the server of a card it no longer remembers
    userInfo: { region: card.region },
    foregroundColor: 'rgb(255, 255, 255)',
    labelColor: 'rgb(196, 203, 220)',
    backgroundColor: CARD_BACKGROUND,
    storeCard: {
      headerFields: [field('server', 'Server', SERVERS[card.region] satisfies CardText)],
      primaryFields: [field('rating', 'Rating', card.rating, { numberStyle: 'PKNumberStyleDecimal' })],
      secondaryFields: [
        field('name', 'Player name', card.playerName),
        ...(dan ? [field('dan', 'Dan', dan)] : []),
        ...(rank ? [field('class', 'Class', rank)] : []),
      ],
      backFields: [
        field('updated', 'Updated', updatedAt.toISOString().replace(/\.\d+Z$/, 'Z'), {
          dateStyle: 'PKDateStyleMedium',
          timeStyle: 'PKDateStyleShort',
        }),
        ...(card.friendCode ? [field('friend-code', 'Friend code', groupDigits(card.friendCode))] : []),
        field('about', 'About this card', about),
      ],
    },
    ...(card.friendCode
      ? {
          barcodes: [
            {
              format: 'PKBarcodeFormatQR',
              message: card.friendCode,
              messageEncoding: 'iso-8859-1',
              altText: groupDigits(card.friendCode),
            },
          ],
        }
      : {}),
  }
}

/** The signed `.pkpass` of a player card */
export async function buildPlayerCard(
  card: WalletPlayerCardInput,
  identity: PassSigningIdentity,
  updatedAt: Date,
): Promise<Uint8Array> {
  const files: PassFiles = {
    'pass.json': strToU8(JSON.stringify(playerCardJson(card, identity, updatedAt))),
    ...Object.fromEntries(Object.entries(cardStringFiles()).map(([path, text]) => [path, strToU8(text)])),
    ...(await cardImages(card.rating)),
  }
  return packPass(files, identity, updatedAt)
}
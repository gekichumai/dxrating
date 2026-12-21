import type { WalletPlayerCardInput } from '@gekichumai/api-contract'
import { strToU8 } from 'fflate'
import { packPass, type PassFiles } from './archive'
import { CARD_BACKGROUND, cardImages } from './artwork'
import type { PassSigningIdentity } from './certificate'
import { cardStringFiles, type CardText, encodePassStrings, verbatim } from './strings'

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

/**
 * What the QR code opens: the app's Rating tab, or the web page without the app. It holds nothing about the player,
 * because a QR code stays readable in every photo and screenshot of the card.
 */
const CARD_LINK = 'https://dxrating.net/rating'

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
  const description: CardText = 'Unofficial DXRating summary'
  const about: CardText =
    'An unofficial summary of the scores and details you entered or imported in the DXRating app, as of the date shown. It can’t be used to pay, enter an arcade or prove who you are. It updates when your Rating changes in the app.'
  // ISO 8601 without milliseconds, which Wallet doesn't read
  const updated = updatedAt.toISOString().replace(/\.\d+Z$/, 'Z')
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
      headerFields: [
        field('server', 'Server', SERVERS[card.region] satisfies CardText),
        field('updated', 'Updated', updated, { dateStyle: 'PKDateStyleShort' }),
      ],
      primaryFields: [field('rating', 'Rating', card.rating, { numberStyle: 'PKNumberStyleDecimal' })],
      secondaryFields: [
        field('name', 'Player name', verbatim(card.playerName)),
        ...(dan ? [field('dan', 'Dan', dan)] : []),
        ...(rank ? [field('class', 'Class', rank)] : []),
      ],
      backFields: [
        // Behind the pass's details button only, and only if the player asked for it. Not a phone number to call.
        ...(card.friendCode ? [field('friend-code', 'Friend code', card.friendCode, { dataDetectorTypes: [] })] : []),
        field('updated-at', 'Updated', updated, { dateStyle: 'PKDateStyleMedium', timeStyle: 'PKDateStyleShort' }),
        field('about', 'About this card', about),
      ],
    },
    barcodes: [
      {
        format: 'PKBarcodeFormatQR',
        message: CARD_LINK,
        messageEncoding: 'iso-8859-1',
        altText: CARD_LINK.replace('https://', ''),
      },
    ],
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
    ...Object.fromEntries(Object.entries(cardStringFiles()).map(([path, text]) => [path, encodePassStrings(text)])),
    ...(await cardImages(card.rating)),
  }
  return packPass(files, identity, updatedAt)
}
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import * as path from 'node:path'
import {
  SUPPORTED_LOCALES,
  WALLET_CLASS_ID_MAX,
  WALLET_DAN_IDS,
  type WalletPlayerCardInput,
} from '@gekichumai/api-contract'
import { ORPCError } from '@orpc/server'
import { Effect } from 'effect'
import { strFromU8, unzipSync } from 'fflate'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import {
  createTestPassCertificates,
  inTemporaryDirectory,
  openssl,
  TEST_PASS_TYPE_ID,
  TEST_TEAM_ID,
  type TestPassCertificates,
} from '../../test/wallet-certificates'
import { classifyFailure } from '../../lib/functions/sentry'
import { ratingBand } from './artwork'
import { readSigningIdentity } from './certificate'
import { WalletUnavailable } from './errors'
import { makeWalletCards } from './index'
import { buildPlayerCard, className, danName, playerCardJson } from './player-card'
import { CARD_STRINGS, cardStringFiles, encodePassStrings } from './strings'

const card: WalletPlayerCardInput = {
  cardId: '6f9619ff-8b86-4011-b42d-00cf4fc964ff',
  region: 'jp',
  playerName: 'ＤＸＲａｔｉｎｇ"',
  rating: 15981,
  friendCode: '1234567890123',
  danId: 22,
  classId: 24,
}
const identifiers = { passTypeIdentifier: TEST_PASS_TYPE_ID, teamIdentifier: TEST_TEAM_ID }

let certificates: TestPassCertificates
beforeAll(() => {
  certificates = createTestPassCertificates()
})

describe('signed player card', () => {
  const build = async (at = new Date()) => unzipSync(await buildPlayerCard(card, readSigningIdentity(certificates), at))

  it('lists every file in the manifest by its SHA-1 digest', async () => {
    const files = await build()
    const { 'manifest.json': manifest, signature, ...content } = files
    expect(signature).toBeDefined()
    expect(JSON.parse(strFromU8(manifest!))).toEqual(
      Object.fromEntries(
        Object.entries(content).map(([name, data]) => [name, createHash('sha1').update(data).digest('hex')]),
      ),
    )
    expect(Object.keys(content)).toEqual(
      expect.arrayContaining(['pass.json', 'icon.png', 'icon@2x.png', 'logo@3x.png', 'strip@3x.png']),
    )
  })

  it('signs the manifest so that openssl verifies it up to the root, and refuses a changed one', async () => {
    const files = await build()
    inTemporaryDirectory((directory) => {
      const write = (name: string, data: Uint8Array | string) => writeFileSync(path.join(directory, name), data)
      write('signature', files.signature!)
      write('manifest.json', files['manifest.json']!)
      write('changed.json', `${strFromU8(files['manifest.json']!)} `)
      write('root.pem', certificates.rootPem)
      const verify = (content: string) =>
        openssl(
          directory,
          ...['smime', '-verify', '-binary', '-inform', 'DER', '-in', 'signature', '-content', content],
          ...['-CAfile', 'root.pem', '-purpose', 'any'],
        )
      expect(verify('manifest.json').toString()).toBe(strFromU8(files['manifest.json']!))
      expect(() => verify('changed.json')).toThrow()

      const structure = openssl(directory, 'asn1parse', '-inform', 'DER', '-in', 'signature').toString()
      expect(structure).toContain('signingTime')
      expect(structure).toContain('messageDigest')
    })
  })

  it('renders images at the sizes Wallet expects', async () => {
    const files = await build()
    const size = async (name: string) => {
      const { width, height } = await sharp(files[name]).metadata()
      return [width, height]
    }
    expect(await size('icon.png')).toEqual([38, 38])
    expect(await size('icon@3x.png')).toEqual([114, 114])
    expect(await size('logo@2x.png')).toEqual([200, 80])
    expect(await size('strip@2x.png')).toEqual([750, 288])
    expect(await size('strip@3x.png')).toEqual([1125, 432])
  })
})

describe('pass.json', () => {
  it('shows the card, dated, with a link that says nothing about the player', () => {
    const json = playerCardJson(card, identifiers, new Date('2026-12-19T03:04:05.678Z'))
    expect(json).toMatchObject({
      formatVersion: 1,
      ...identifiers,
      serialNumber: card.cardId,
      userInfo: { region: 'jp' },
      barcodes: [
        { format: 'PKBarcodeFormatQR', message: 'https://dxrating.net/rating', altText: 'dxrating.net/rating' },
      ],
    })
    const { storeCard } = json
    expect(storeCard.headerFields.map(({ value }) => value)).toEqual(['Japan', '2026-12-19T03:04:05Z'])
    expect(storeCard.primaryFields[0]?.value).toBe(15981)
    expect(storeCard.secondaryFields.map(({ value }) => value)).toEqual([card.playerName, '真皆伝', 'SSS1'])
  })

  it('keeps the friend code on the back, as text that is no phone number', () => {
    const { storeCard, ...rest } = playerCardJson(card, identifiers, new Date())
    const { backFields, ...front } = storeCard
    expect(backFields[0]).toMatchObject({ key: 'friend-code', value: card.friendCode, dataDetectorTypes: [] })
    expect(JSON.stringify([rest, front])).not.toContain(card.friendCode)
  })

  it('never lets Wallet translate a player name', () => {
    const named = (playerName: string) =>
      playerCardJson({ ...card, playerName }, identifiers, new Date()).storeCard.secondaryFields[0]?.value
    expect(named('Class')).toBe('Class\u2060')
    expect(named('ＣＬＡＳＳ')).toBe('ＣＬＡＳＳ')
  })

  it('leaves out what the player did not give', () => {
    const { friendCode: _code, danId: _dan, classId: _class, ...least } = card
    const json = playerCardJson(least, identifiers, new Date())
    expect(json.storeCard.secondaryFields.map(({ key }) => key)).toEqual(['name'])
    expect(json.storeCard.backFields.map(({ key }) => key)).toEqual(['updated-at', 'about'])
  })

  it('never gives Wallet a server to contact, nor a notification to show', () => {
    const json = JSON.stringify(playerCardJson(card, identifiers, new Date()))
    expect(json).not.toContain('webServiceURL')
    expect(json).not.toContain('authenticationToken')
    expect(json).not.toContain('changeMessage')
  })

  it('names every dan and class the contract accepts', () => {
    expect(WALLET_DAN_IDS.map(danName)).not.toContain(undefined)
    expect([0, 1, 10, 12, 13, 21, 22, 23].map(danName)).toEqual([
      ...['初心者', '初段', '十段', '真初段', '真二段', '真十段', '真皆伝', '裏皆伝'],
    ])
    expect(danName(11)).toBeUndefined()
    const classes = Array.from({ length: WALLET_CLASS_ID_MAX + 1 }, (_, id) => className(id))
    expect(classes.slice(0, 6)).toEqual(['B5', 'B4', 'B3', 'B2', 'B1', 'A5'])
    expect(classes.slice(19)).toEqual(['SS1', 'SSS5', 'SSS4', 'SSS3', 'SSS2', 'SSS1', 'LEGEND'])
  })
})

describe('languages', () => {
  it('writes every word in every language as a strings file', () => {
    const files = cardStringFiles()
    expect(Object.keys(files)).toEqual(SUPPORTED_LOCALES.map((locale) => `${locale}.lproj/pass.strings`))
    for (const text of Object.values(files)) {
      const lines = text.trimEnd().split('\n')
      expect(lines).toHaveLength(Object.keys(CARD_STRINGS).length)
      for (const line of lines) expect(line).toMatch(/^"(?:[^"\\]|\\.)+" = "(?:[^"\\]|\\.)+";$/)
      const bytes = encodePassStrings(text)
      expect([bytes[0], bytes[1]]).toEqual([0xff, 0xfe])
      expect(Buffer.from(bytes.subarray(2)).toString('utf16le')).toBe(text)
    }
  })
  it('packs every pass.strings file in the archive as UTF-16LE with a BOM', async () => {
    const zip = await buildPlayerCard(card, readSigningIdentity(certificates), new Date())
    const entries = unzipSync(zip)
    for (const [path, text] of Object.entries(cardStringFiles())) {
      const bytes = entries[path]
      expect(bytes).toBeDefined()
      expect([bytes![0], bytes![1]]).toEqual([0xff, 0xfe])
      expect(Buffer.from(bytes!.subarray(2)).toString('utf16le')).toBe(text)
    }
  })
})

describe('rating bands', () => {
  it.each([
    [0, 'white'],
    [999, 'white'],
    [1000, 'blue'],
    [13999, 'silver'],
    [14499, 'gold'],
    [14500, 'platinum'],
    [14999, 'platinum'],
    [15000, 'rainbow'],
  ])('%i is %s', (rating, name) => {
    expect(ratingBand(rating).name).toBe(name)
  })
})

describe('signing certificate', () => {
  const availability = (settings: Parameters<typeof makeWalletCards>[0]) => {
    const report = vi.fn<(error: Error) => void>()
    const cards = makeWalletCards(settings, report)
    return { report, cards, available: () => Effect.runPromise(cards.available) }
  }
  const base64 = (text: string) => Buffer.from(text).toString('base64')

  it('reads the pass and team identifiers from the certificate', () => {
    expect(readSigningIdentity(certificates)).toMatchObject(identifiers)
  })

  it('is off without a certificate, and that is no error', async () => {
    const { report, cards, available } = availability(undefined)
    expect(await available()).toBe(false)
    await expect(Effect.runPromise(cards.signPlayerCard(card))).rejects.toMatchObject({ _tag: 'WalletUnavailable' })
    // Anyone can ask for a card, so the answer to each request is not an event of its own
    const answer = new ORPCError('SERVICE_UNAVAILABLE', { cause: new WalletUnavailable() })
    expect(classifyFailure(answer)).toEqual({ report: false })
    expect(report).not.toHaveBeenCalled()
  })

  it('signs with a working one', async () => {
    const { report, cards, available } = availability(certificates)
    expect(await available()).toBe(true)
    expect(Object.keys(unzipSync(await Effect.runPromise(cards.signPlayerCard(card))))).toContain('signature')
    expect(report).not.toHaveBeenCalled()
  })

  it.each([
    ['a file that is not a certificate', () => ({ ...certificates, certificateBase64: base64('nonsense') })],
    ['a file that is not a key', () => ({ ...certificates, privateKeyBase64: base64('nonsense') })],
    [
      "another certificate's key",
      () => ({ ...certificates, privateKeyBase64: createTestPassCertificates().privateKeyBase64 }),
    ],
    ['an unknown issuer', () => ({ ...certificates, certificateBase64: certificates.leafOnlyBase64 })],
    ['a certificate that is not for passes', () => createTestPassCertificates({ userId: 'net.dxrating.ios' })],
  ])('stays off with %s, reports it once and never quotes the secret', async (_, settings) => {
    const values = settings()
    const { report, available } = availability(values)
    expect(await available()).toBe(false)
    expect(await available()).toBe(false)
    expect(report).toHaveBeenCalledTimes(1)
    const error = report.mock.calls[0]![0]
    expect(error.message).not.toContain('nonsense')
    expect(error.message).not.toContain('PRIVATE KEY-')
  })

  it('reports a certificate that ends within a month, and still signs', async () => {
    const { report, available } = availability(createTestPassCertificates({ days: 10 }))
    expect(await available()).toBe(true)
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0]![0].message).toMatch(/^Renew the pass certificate/)
  })

  it('turns off when the certificate ends', async () => {
    const { report, cards } = availability(certificates)
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 366 * 24 * 60 * 60 * 1000)
    try {
      expect(await Effect.runPromise(cards.available)).toBe(false)
    } finally {
      now.mockRestore()
    }
    expect(report).toHaveBeenCalledTimes(1)
  })
})
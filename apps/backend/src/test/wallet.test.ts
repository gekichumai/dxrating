import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'

// config.ts reads the environment once, at import
const certificates = await vi.hoisted(async () => {
  const { createTestPassCertificates } = await import('./wallet-certificates')
  const created = createTestPassCertificates()
  process.env.WALLET_PASS_CERTIFICATE_B64 = created.certificateBase64
  process.env.WALLET_PASS_PRIVATE_KEY_B64 = created.privateKeyBase64
  return created
})

import { strFromU8, unzipSync } from 'fflate'
import { isCredentialPath } from '../lib/credential-hygiene'
import { getBaseUrl, setupTestServer, teardownTestServer } from './setup'
import { TEST_PASS_TYPE_ID } from './wallet-certificates'

const card = {
  cardId: '6f9619ff-8b86-4011-b42d-00cf4fc964ff',
  region: 'intl',
  playerName: 'DXRating',
  rating: 14320,
  friendCode: '1234567890123',
}
const url = () => `${getBaseUrl()}/api/v1/wallet/player-card`
const sign = (body: object, address: string) =>
  fetch(url(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': address },
    body: JSON.stringify(body),
  })

describe('Wallet player card routes', () => {
  beforeAll(async () => {
    await setupTestServer()
  })
  afterAll(async () => {
    await teardownTestServer()
  })

  it('says that the card is available once a certificate is configured, without a session', async () => {
    expect(certificates.privateKeyBase64).not.toBe('')
    const response = await fetch(url())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ available: true })
  })

  it('answers a signed pass', async () => {
    const response = await sign(card, '203.0.113.10')
    expect(response.status).toBe(200)
    const { pass } = (await response.json()) as { pass: string }
    const files = unzipSync(Buffer.from(pass, 'base64'))
    expect(JSON.parse(strFromU8(files['pass.json']!))).toMatchObject({
      passTypeIdentifier: TEST_PASS_TYPE_ID,
      serialNumber: card.cardId,
    })
  })

  it('refuses a card that is not made of game values', async () => {
    expect((await sign({ ...card, danId: 11 }, '203.0.113.11')).status).toBe(400)
    expect((await sign({ ...card, note: 'x' }, '203.0.113.11')).status).toBe(400)
  })

  it('limits how many cards one address signs', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 31; i++) statuses.push((await sign(card, '203.0.113.12')).status)
    expect(statuses.filter((status) => status === 200)).toHaveLength(30)
    const limited = await sign(card, '203.0.113.12')
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect((await sign(card, '203.0.113.13')).status).toBe(200)
  })

  it('is a credential path, whose request data logs and telemetry leave out', () => {
    expect(isCredentialPath('/api/v1/wallet/player-card')).toBe(true)
  })

  it('stays out of the public OpenAPI document', async () => {
    const spec = (await (await fetch(`${getBaseUrl()}/spec.json`)).json()) as { paths: object }
    expect(Object.keys(spec.paths).filter((path) => path.includes('wallet'))).toEqual([])
  })
})
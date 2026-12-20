import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import { z } from 'zod'
import type { ChartPuzzlePool } from './types'

const MAGIC = Buffer.from('DXCP', 'ascii')
const FORMAT_VERSION = 1
const IV_BYTES = 12
const AUTH_TAG_BYTES = 16
const KEY_BYTES = 32
const HEADER_BYTES = MAGIC.length + 1 + IV_BYTES

const PlaceSchema = z.discriminatedUnion('on', [
  z.object({ on: z.literal('button'), key: z.number().int().min(0).max(7) }),
  z.object({
    on: z.literal('touch'),
    area: z.enum(['A', 'B', 'C', 'D', 'E']),
    index: z.number().int().min(0).max(7),
  }),
])

const CompactNoteSchema = z.object({
  t: z.number().int().min(0),
  e: z.number().int().min(0),
  k: z.enum(['tap', 'hold', 'star', 'touch_tap', 'touch_hold']),
  p: PlaceSchema,
  b: z.literal(true).optional(),
  x: z.literal(true).optional(),
  ci: z.literal(true).optional(),
})

const CompactSlideLegSchema = z.object({
  t: z.number().int().min(0),
  w: z.number().int().min(0),
  e: z.number().int().min(0),
  s: z.string().min(1),
  sk: z.number().int().min(0).max(7),
  ek: z.number().int().min(0).max(7),
})

const CompactSlideSchema = z.object({
  b: z.literal(true).optional(),
  l: z.array(CompactSlideLegSchema).min(1),
})

const ExcerptSchema = z
  .object({
    resolution: z.number().int().positive(),
    bars: z
      .tuple([z.literal(0), z.number().int(), z.number().int(), z.number().int(), z.number().int()])
      .refine(
        ([b0, b1, b2, b3, b4]) => b0 < b1 && b1 < b2 && b2 < b3 && b3 < b4,
        'Bar ticks must be strictly increasing',
      ),
    notes: z.array(CompactNoteSchema),
    slides: z.array(CompactSlideSchema),
  })
  .refine((excerpt) => {
    const wideSpan = excerpt.bars[4]
    const notesValid = excerpt.notes.every(
      (n) =>
        n.t >= 0 &&
        n.t <= n.e &&
        n.e <= wideSpan &&
        (!n.ci || (n.t === 0 && n.e > 0 && (n.k === 'hold' || n.k === 'touch_hold'))),
    )
    const slidesValid = excerpt.slides.every((s) =>
      s.l.every((l) => l.t >= 0 && l.w >= 0 && l.t + l.w <= l.e && l.e <= wideSpan),
    )
    return notesValid && slidesValid
  }, 'All excerpt notes and slide legs must stay within [0, bars[4]]')

const SongEntrySchema = z.object({
  type: z.enum(['std', 'dx']),
  difficulty: z.literal('master'),
  level: z.string().min(1),
  internalLevel: z.number(),
  excerpts: z.array(ExcerptSchema).min(1).max(3),
})

export const ChartPuzzlePoolSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().min(1),
  songs: z.record(z.string(), SongEntrySchema),
})

/**
 * Parses a 32-byte AES-256-GCM key from either a 64-char hex string or a strict canonical 32-byte base64 string.
 */
export function parsePoolKey(raw: string): Buffer {
  const trimmed = raw.trim()
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex')
  }
  if (/^[A-Za-z0-9+/]{43}=?$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed, 'base64')
    if (decoded.length === KEY_BYTES && decoded.toString('base64').replace(/=+$/, '') === trimmed.replace(/=+$/, '')) {
      return decoded
    }
  }
  throw new Error(`Chart puzzle pool key must decode to ${KEY_BYTES} bytes (64 hex chars or 32-byte base64)`)
}

/**
 * Compresses and encrypts an excerpt pool with AES-256-GCM.
 * Binary wire format: `['DXCP' (4B) || version=1 (1B) || iv (12B) || ciphertext || authTag (16B)]`.
 * The 5-byte `magic || version` header is authenticated as GCM AAD.
 */
export function encryptChartPuzzlePool(pool: ChartPuzzlePool, key: Buffer, iv: Buffer = randomBytes(IV_BYTES)): Buffer {
  if (key.length !== KEY_BYTES) {
    throw new Error(`Expected ${KEY_BYTES}-byte encryption key, received ${key.length}`)
  }
  if (iv.length !== IV_BYTES) {
    throw new Error(`Expected ${IV_BYTES}-byte IV, received ${iv.length}`)
  }
  const validated = ChartPuzzlePoolSchema.parse(pool)
  const compressed = gzipSync(Buffer.from(JSON.stringify(validated), 'utf8'), { level: 9 })
  const header = Buffer.concat([MAGIC, Buffer.from([FORMAT_VERSION])])
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: AUTH_TAG_BYTES })
  cipher.setAAD(header)
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()])
  const authTag = cipher.getAuthTag()
  return Buffer.concat([header, iv, encrypted, authTag])
}

/**
 * Decrypts, decompresses, and validates an encrypted excerpt pool blob.
 */
export function decryptChartPuzzlePool(blob: Buffer, key: Buffer): ChartPuzzlePool {
  if (key.length !== KEY_BYTES) {
    throw new Error(`Expected ${KEY_BYTES}-byte decryption key, received ${key.length}`)
  }
  if (blob.length < HEADER_BYTES + AUTH_TAG_BYTES) {
    throw new Error('Encrypted chart puzzle pool is truncated')
  }
  if (!blob.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Invalid chart puzzle pool header')
  }
  const version = blob[MAGIC.length]
  if (version !== FORMAT_VERSION) {
    throw new Error(`Unsupported chart puzzle pool format version: ${version}`)
  }
  const header = blob.subarray(0, MAGIC.length + 1)
  const iv = blob.subarray(MAGIC.length + 1, HEADER_BYTES)
  const authTag = blob.subarray(blob.length - AUTH_TAG_BYTES)
  const ciphertext = blob.subarray(HEADER_BYTES, blob.length - AUTH_TAG_BYTES)

  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: AUTH_TAG_BYTES })
  decipher.setAAD(header)
  decipher.setAuthTag(authTag)
  const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  const json = gunzipSync(compressed).toString('utf8')
  return ChartPuzzlePoolSchema.parse(JSON.parse(json))
}

/** Short deterministic content hash for cache keys (never exposes song or chart content) */
export function computePoolHash(pool: ChartPuzzlePool): string {
  return createHash('sha256').update(JSON.stringify(pool)).digest('hex').slice(0, 16)
}
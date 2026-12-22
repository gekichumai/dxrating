import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Effect } from 'effect'
import { Response } from 'undici'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { withMaimaiNETClient } from '../lib/functions/client'
import { MaimaiFetchRecordsInputSchema, MaimaiFetchRecordsOutputSchema } from '../contract'
import { attachPlaylogDetailsEffect } from '../services/functions/fetch-net-records/playlog-details'

// gekichumai/meta#90 end to end through the NET client, on pages with the real markup (`__fixtures__/pages/`, each
// naming its source; gekichumai/dxrating-ios#245): the recent page's detail forms, one detail request per new play, and
// the contract that carries the tables. No real maimai NET account is involved.

const { request } = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('undici', async (original) => ({
  ...(await original<typeof import('undici')>()),
  fetch: request,
  Agent: class {
    destroy = () => Promise.resolve()
  },
}))

const fixture = (name: string) => readFileSync(join(__dirname, '../lib/functions/__fixtures__/pages', name), 'utf8')
const recorded = (name: string) => readFileSync(join(__dirname, '../lib/functions/__fixtures__', name), 'utf8')

beforeEach(() => {
  request.mockReset()
})

describe.each([
  ['jp', 'https://maimaidx.jp'],
  ['intl', 'https://maimaidx-eng.com'],
] as const)('%s playlog details', (region, base) => {
  it('fetches the detail page of each new play by its idx and attaches the table', async () => {
    request.mockImplementation(async (url: string) => {
      if (url === `${base}/maimai-mobile/record`) return new Response(fixture('record-recent-intl.html'))
      if (url.startsWith(`${base}/maimai-mobile/record/playlogDetail/`)) {
        return new Response(fixture('playlog-detail-intl-dx.html'))
      }
      return new Response('', { status: 404 })
    })
    const outcome = await Effect.runPromise(
      withMaimaiNETClient(region, (client) =>
        client
          .fetchRecentPlaysEffect()
          .pipe(
            Effect.flatMap((plays) =>
              attachPlaylogDetailsEffect(client, plays, { after: new Date('2026-10-24T13:35:00+09:00') }),
            ),
          ),
      ),
    )
    const detailURLs = request.mock.calls.map(([url]) => url as string).filter((url) => url.includes('playlogDetail'))
    // only the 13:38 play is new; its idx is URL-encoded
    expect(detailURLs).toEqual([`${base}/maimai-mobile/record/playlogDetail/?idx=49%2C1793191080`])
    expect(outcome).toMatchObject({ wanted: 1, requested: 1, attached: 1, unreadable: 0, noNotes: 0 })
    expect(outcome.records).toHaveLength(3)
    expect(outcome.records[0]?.playlogDetail).toMatchObject({
      judgements: { tap: { criticalPerfect: 301, perfect: 140, great: 22, good: 3, miss: 4 } },
      fast: 31,
      late: 18,
      maxCombo: { achieved: 203, total: 684 },
    })
    expect(outcome.records.slice(1).map((record) => record.playlogDetail)).toEqual([undefined, undefined])
  })

  it('returns the records without tables when a detail page redirects to the error page', async () => {
    request.mockImplementation(async (url: string) => {
      if (url === `${base}/maimai-mobile/record`) return new Response(fixture('record-recent-intl.html'))
      if (url.includes('playlogDetail')) {
        return new Response(null, { status: 302, headers: { location: `${base}/maimai-mobile/error/` } })
      }
      return new Response(recorded('intl-error-page.html'))
    })
    const outcome = await Effect.runPromise(
      withMaimaiNETClient(region, (client) =>
        client.fetchRecentPlaysEffect().pipe(Effect.flatMap((plays) => attachPlaylogDetailsEffect(client, plays, {}))),
      ),
    )
    expect(outcome.stoppedBy).toBe('failure')
    expect(outcome.requested).toBe(1)
    expect(outcome.records.map((record) => record.playlogDetail)).toEqual([undefined, undefined, undefined])
    expect(outcome.records.map((record) => record.sheet.songId)).toEqual([
      '蒼穹舞楽',
      '蜘蛛の糸',
      '[騒]ありきたりな恋の歌',
    ])
  })

  it('reads the same records as before through fetchRecentRecordsEffect', async () => {
    request.mockImplementation(async () => new Response(fixture('record-recent-intl.html')))
    const records = await Effect.runPromise(withMaimaiNETClient(region, (client) => client.fetchRecentRecordsEffect()))
    expect(records.map((record) => record.play.track)).toEqual([3, 2, 3])
    expect(records.every((record) => !('playlogDetail' in record))).toBe(true)
  })
})

describe('fetch records contract', () => {
  const input = MaimaiFetchRecordsInputSchema
  const output = MaimaiFetchRecordsOutputSchema
  const validate = (schema: { safeParse: (value: unknown) => { success: boolean; data?: unknown } }, value: unknown) =>
    schema.safeParse(value)

  it('accepts requests with and without playlogDetails', async () => {
    const credentials = { id: 'synthetic', password: 'synthetic', region: 'jp' }
    expect(validate(input, credentials)).toMatchObject({ success: true })
    expect(validate(input, { ...credentials, playlogDetails: {} })).toMatchObject({ success: true })
    expect(validate(input, { ...credentials, playlogDetails: { after: '2026-11-20T03:40:00Z' } })).toMatchObject({
      success: true,
    })
    expect(validate(input, { ...credentials, playlogDetails: { after: null } })).toMatchObject({ success: true })
    expect(validate(input, { ...credentials, playlogDetails: { after: 'yesterday' } })).toMatchObject({
      success: false,
    })
  })

  it('keeps playlogDetail on a recent record, and leaves records without one unchanged', async () => {
    const base = {
      sheet: { songId: 'Synthetic Song', type: 'dx', difficulty: 'master' },
      achievement: { rate: 1001234, dxScore: { achieved: 2162, total: 2214 }, flags: [] },
      play: { track: 2, timestamp: '2026-11-20T12:41:00+09:00' },
    }
    const playlogDetail = {
      judgements: {
        tap: { criticalPerfect: 500, perfect: 20, great: 6, good: 1, miss: 1 },
        hold: { criticalPerfect: 60, perfect: 2, great: 1, good: 0, miss: 0 },
        slide: { criticalPerfect: 70, perfect: 0, great: 2, good: 0, miss: 0 },
        touch: null,
        break: { criticalPerfect: 40, perfect: 3, great: 1, good: 0, miss: 0 },
      },
      fast: 12,
      late: 7,
      maxCombo: { achieved: 512, total: 738 },
      maxSync: null,
    }
    const result = validate(output, { recentRecords: [{ ...base, playlogDetail }, base], musicRecords: [] })
    expect(result).toEqual({
      success: true,
      data: { recentRecords: [{ ...base, playlogDetail }, base], musicRecords: [] },
    })
  })
})
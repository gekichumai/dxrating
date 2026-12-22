import { randomUUID } from 'node:crypto'
import { CLOUD_SAVE_EXPECTED_USER_HEADER, type PlaylogDetailDTO } from '@gekichumai/api-contract'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

vi.hoisted(() => {
  process.env.CLOUD_SAVE_MODE = 'allowlist'
  process.env.SERVER_IMPORTS = 'on'
})

const upstream = vi.hoisted(() => ({
  net: undefined as undefined | ((url: string, init?: RequestInit) => Promise<Response>),
}))

vi.mock('undici', async (original) => {
  const actual = await original<typeof import('undici')>()
  return {
    ...actual,
    fetch: (input: string | URL, init?: RequestInit) =>
      upstream.net ? upstream.net(String(input), init) : Promise.reject(new Error('Unexpected maimai NET request')),
  }
})

import { URLS } from '../lib/functions/URLS'
import { api, publishSnapshotCatalog, session, testPool } from './cloud-save-helpers'
import { CHARTS, createFakeNet, netRecord, postNetImport } from './server-import-fixtures'
import { authenticatedFetch, cleanDatabase, getBaseUrl, setupTestServer, teardownTestServer } from './setup'

const SEGA_ID = 'playlog-sega-id'
const PASSWORD = 'playlog-password-1'
const FRIEND_CODE = '9012345678902'

let pool: pg.Pool
let userCounter = 0

const row = (criticalPerfect: number, perfect = 0, great = 0, good = 0, miss = 0) => ({
  criticalPerfect,
  perfect,
  great,
  good,
  miss,
})

// Exact note counts for CHARTS.kiminoDxMaster (dsht_e5nsvt8k2a): tap=233, hold=18, slide=78, touch=29, break=14 (total=372)
const validDxDetail = (): PlaylogDetailDTO => ({
  judgements: {
    tap: row(200, 25, 6, 1, 1), // 233
    hold: row(16, 2), // 18
    slide: row(75, 2, 1), // 78
    touch: row(28, 1), // 29
    break: row(12, 2), // 14
  },
  fast: 19,
  late: 11,
  maxCombo: { achieved: 280, total: 372 },
  maxSync: null,
})

// Exact note counts for CHARTS.kiminoStdMaster (dsht_36ncrs5g4j): tap=187, hold=17, slide=61, touch=null, break=10 (total=275)
const validStdDetail = (): PlaylogDetailDTO => ({
  judgements: {
    tap: row(170, 15, 2), // 187
    hold: row(15, 2), // 17
    slide: row(60, 1), // 61
    touch: null,
    break: row(9, 1), // 10
  },
  fast: 8,
  late: 4,
  maxCombo: { achieved: 250, total: 275 },
  maxSync: null,
})

interface FakeRecentEntry {
  title: string
  type: 'dx' | 'std'
  difficulty: 'basic' | 'advanced' | 'expert' | 'master' | 'remaster'
  rateText: string
  dxScoreText: string
  track: number
  playedAtText: string
  idx?: string
  flags?: string[]
  detailHtml?: string
}

function recentPageHtml(entries: FakeRecentEntry[]): string {
  const blocks = entries.map((entry) => {
    const flagsHtml = (entry.flags ?? [])
      .map((flag) => `<img src="https://maimaidx.jp/maimai-mobile/img/playlog/${flag}.png" class="h_35 m_5 f_l" />`)
      .join('')
    const formHtml = entry.idx
      ? `<form action="https://maimaidx.jp/maimai-mobile/record/playlogDetail/" method="get"><input type="hidden" name="idx" value="${entry.idx}" /></form>`
      : ''
    return `<div class="p_10 t_l f_0 v_b">
      <div class="playlog_top_container p_r">
        <img src="https://maimaidx.jp/maimai-mobile/img/diff_${entry.difficulty}.png" class="playlog_diff v_b" />
        <div class="sub_title t_c f_r f_11"><span class="red f_b v_b">TRACK 0${entry.track}</span>　<span class="v_b">${entry.playedAtText}</span></div>
      </div>
      <div>
        <div class="basic_block break">${entry.title}</div>
        <img src="https://maimaidx.jp/maimai-mobile/img/music_${entry.type === 'dx' ? 'dx' : 'standard'}.png" class="playlog_music_kind_icon" />
        <div class="playlog_achievement_txt">${entry.rateText}</div>
        <div class="playlog_result_innerblock">
          <div class="playlog_score_block">${entry.dxScoreText}</div>
          ${flagsHtml}
        </div>
        ${formHtml}
      </div>
    </div>`
  })
  return `<html><body><div class="wrapper main_wrapper t_c">${blocks.join('\n')}</div></body></html>`
}

function detailPageHtml(detail: PlaylogDetailDTO): string {
  const renderRow = (kind: string, r: PlaylogDetailDTO['judgements']['tap'] | null) =>
    r
      ? `<tr><th><img src="${kind}.png" /></th><td>${r.criticalPerfect}</td><td>${r.perfect}</td><td>${r.great}</td><td>${r.good}</td><td>${r.miss}</td></tr>`
      : `<tr><th><img src="${kind}.png" /></th><td>　</td><td></td><td></td><td></td><td></td></tr>`
  return `<html><body>
    <table class="playlog_notes_detail">
      <tr><th></th><td><img src="criticalperfect.png" /></td><td><img src="perfect.png" /></td><td><img src="great.png" /></td><td><img src="good.png" /></td><td><img src="miss.png" /></td></tr>
      ${renderRow('tap', detail.judgements.tap)}
      ${renderRow('hold', detail.judgements.hold)}
      ${renderRow('slide', detail.judgements.slide)}
      ${renderRow('touch', detail.judgements.touch)}
      ${renderRow('break', detail.judgements.break)}
    </table>
    <div class="playlog_fl_block">
      <div><img src="fast.png" /> ${detail.fast ?? '―'}</div>
      <div><img src="late.png" /> ${detail.late ?? '―'}</div>
    </div>
    ${
      detail.maxCombo
        ? `<div class="playlog_score_block"><img src="maxcombo.png" /> ${detail.maxCombo.achieved}/${detail.maxCombo.total}</div>`
        : ''
    }
    ${
      detail.maxSync
        ? `<div class="playlog_score_block"><img src="maxsync.png" /> ${detail.maxSync.achieved}/${detail.maxSync.total}</div>`
        : ''
    }
  </body></html>`
}

async function createAuthedSave(options: { cloudSave?: boolean; serverImports?: boolean } = {}) {
  const user = await session(pool, `playlogs-${++userCounter}-${randomUUID().slice(0, 8)}@example.com`, {
    cloudSave: options.cloudSave ?? true,
  })
  if (options.serverImports === false) {
    await pool.query(
      `INSERT INTO feature_flag_overrides (flag, user_id, enabled, source) VALUES ('server_imports', $1, false, 'admin')`,
      [user.userId],
    )
  }
  let saveId = ''
  if (options.cloudSave !== false) {
    const res = await api(user.cookie, 'POST', '/saves', { name: 'Playlog Save', region: 'jp' })
    expect(res.status).toBe(200)
    saveId = res.body.id
  }
  return { ...user, saveId }
}

beforeAll(async () => {
  await setupTestServer()
  pool = testPool()
  await publishSnapshotCatalog(pool)
})

afterAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS dxdata CASCADE')
  await pool.end()
  await teardownTestServer()
})

beforeEach(async () => {
  await cleanDatabase()
  upstream.net = undefined
})

describe('cloud save playlogs (meta#121)', () => {
  it('enforces session, feature flag, expected-user binding, and save ownership', async () => {
    const off = await createAuthedSave({ cloudSave: false })
    expect((await api(null, 'POST', '/saves/dsav_x/playlogs', { playlogs: [] })).status).toBe(401)
    expect((await api(null, 'GET', '/saves/dsav_x/playlogs/changes?since=0')).status).toBe(401)
    expect((await api(off.cookie, 'POST', '/saves/dsav_x/playlogs', { playlogs: [] })).status).toBe(404)
    expect((await api(off.cookie, 'GET', '/saves/dsav_x/playlogs/changes?since=0')).status).toBe(404)

    const owner = await createAuthedSave()
    const other = await createAuthedSave()
    const payload = {
      playlogs: [
        {
          sheetId: CHARTS.kiminoDxMaster.sheetId,
          playedAt: '2026-11-01T12:00:00+09:00',
          achievement: 1005000,
          entryMethod: 'import',
        },
      ],
    }

    const noHeader = await api(owner.cookie, 'POST', `/saves/${owner.saveId}/playlogs`, payload, {
      [CLOUD_SAVE_EXPECTED_USER_HEADER]: '',
    })
    expect(noHeader.status).toBe(400)

    const mismatch = await api(owner.cookie, 'POST', `/saves/${owner.saveId}/playlogs`, payload, {
      [CLOUD_SAVE_EXPECTED_USER_HEADER]: other.userId,
    })
    expect(mismatch.status).toBe(409)

    const wrongSave = await api(other.cookie, 'POST', `/saves/${owner.saveId}/playlogs`, payload)
    expect(wrongSave.status).toBe(404)
    const wrongRead = await api(other.cookie, 'GET', `/saves/${owner.saveId}/playlogs/changes?since=0`)
    expect(wrongRead.status).toBe(404)
  })

  it('rejects provenance spoofing, demo claimedSource, and unsupported entry methods', async () => {
    const user = await createAuthedSave()
    const baseItem = {
      sheetId: CHARTS.kiminoDxMaster.sheetId,
      playedAt: '2026-11-01T12:00:00+09:00',
      achievement: 1005000,
      entryMethod: 'import',
    }

    for (const bad of [
      { ...baseItem, verification: 'verified' },
      { ...baseItem, fetchedBy: 'server' },
      { ...baseItem, source: 'maimai-net-jp' },
      { ...baseItem, claimedSource: 'demo' },
      { ...baseItem, claimedSource: 'Demo' },
      { ...baseItem, entryMethod: 'typed' },
    ]) {
      const res = await api(user.cookie, 'POST', `/saves/${user.saveId}/playlogs`, { playlogs: [bad] })
      expect(res.status, JSON.stringify(bad)).toBe(400)
    }
  })

  it('validates scores, drops inconsistent playlogDetail to null, deduplicates, and leaves score_records revision untouched', async () => {
    const user = await createAuthedSave()
    // Seed a score_record so we can verify its revision and checksum never move on playlog writes.
    const mut = await api(user.cookie, 'POST', `/saves/${user.saveId}/mutations`, {
      mutations: [
        {
          mutationId: '01890a5d-ac96-7a2b-8f00-000000000010',
          op: 'set',
          sheetId: CHARTS.kiminoDxMaster.sheetId,
          value: { achievement: 990000, comboFlag: null, syncFlag: null },
          entryMethod: 'keypad',
        },
      ],
    })
    expect(mut.status).toBe(200)
    const recordRevBefore = mut.body.revision

    const inconsistentDetail = validDxDetail()
    inconsistentDetail.judgements.tap.criticalPerfect += 1 // wrong tap total (234 != 233)

    const wrongStdTouchDetail = validStdDetail()
    wrongStdTouchDetail.judgements.touch = row(1) // STD chart must have touch === null

    const upload1 = await api(user.cookie, 'POST', `/saves/${user.saveId}/playlogs`, {
      playlogs: [
        // 1. Valid DX play without detail yet
        {
          sheetId: CHARTS.kiminoDxMaster.sheetId,
          playedAt: '2026-11-01T10:00:00+09:00',
          track: null,
          placeName: 'Game Center A',
          region: 'jp',
          achievement: 1005000,
          dxScore: 1000,
          comboFlag: 'fc',
          syncFlag: null,
          claimedSource: 'maimai-net-jp',
          entryMethod: 'import',
        },
        // 2. Valid STD play with inconsistent detail (touch non-null) -> row saved, playlogDetail dropped to null
        {
          sheetId: CHARTS.kiminoStdMaster.sheetId,
          playedAt: '2026-11-01T10:05:00+09:00',
          track: 2,
          achievement: 1000000,
          dxScore: 700,
          playlogDetail: wrongStdTouchDetail,
          entryMethod: 'keypad',
        },
        // 3. Valid DX play with mismatched noteCounts detail -> row saved, playlogDetail dropped to null
        {
          sheetId: CHARTS.kiminoDxExpert.sheetId,
          playedAt: '2026-11-01T10:10:00+09:00',
          track: 3,
          achievement: 995000,
          playlogDetail: inconsistentDetail,
          entryMethod: 'photo',
        },
        // 4. Impossible score (AP below 100.5%) -> rejected
        {
          sheetId: CHARTS.kiminoDxMaster.sheetId,
          playedAt: '2026-11-01T10:15:00+09:00',
          track: 1,
          achievement: 990000,
          comboFlag: 'ap',
          entryMethod: 'import',
        },
      ],
    })
    expect(upload1.status).toBe(200)
    expect(upload1.body).toEqual({
      playlogRevision: 3,
      inserted: 3,
      upgraded: 0,
      unchanged: 0,
      rejected: 1,
    })

    // Exact duplicate (including track: null via NULLS NOT DISTINCT) does NOT bump playlogRevision!
    const dupUpload = await api(user.cookie, 'POST', `/saves/${user.saveId}/playlogs`, {
      playlogs: [
        {
          sheetId: CHARTS.kiminoDxMaster.sheetId,
          playedAt: '2026-11-01T10:00:00+09:00',
          track: null,
          achievement: 1005000,
          entryMethod: 'import',
        },
      ],
    })
    expect(dupUpload.status).toBe(200)
    expect(dupUpload.body).toEqual({
      playlogRevision: 3,
      inserted: 0,
      upgraded: 0,
      unchanged: 1,
      rejected: 0,
    })

    // Duplicate filling missing playlogDetail bumps playlogRevision and updates the row
    const detailFill = await api(user.cookie, 'POST', `/saves/${user.saveId}/playlogs`, {
      playlogs: [
        {
          sheetId: CHARTS.kiminoDxMaster.sheetId,
          playedAt: '2026-11-01T10:00:00+09:00',
          track: null,
          achievement: 1005000,
          dxScore: 1000,
          playlogDetail: validDxDetail(),
          entryMethod: 'import',
        },
      ],
    })
    expect(detailFill.status).toBe(200)
    expect(detailFill.body).toEqual({
      playlogRevision: 4,
      inserted: 0,
      upgraded: 1,
      unchanged: 0,
      rejected: 0,
    })

    // Re-uploading now that playlogDetail is already populated is unchanged (no revision bump)
    const alreadyHasDetail = await api(user.cookie, 'POST', `/saves/${user.saveId}/playlogs`, {
      playlogs: [
        {
          sheetId: CHARTS.kiminoDxMaster.sheetId,
          playedAt: '2026-11-01T10:00:00+09:00',
          track: null,
          achievement: 1005000,
          dxScore: 1000,
          playlogDetail: validDxDetail(),
          entryMethod: 'import',
        },
      ],
    })
    expect(alreadyHasDetail.status).toBe(200)
    expect(alreadyHasDetail.body).toEqual({
      playlogRevision: 4,
      inserted: 0,
      upgraded: 0,
      unchanged: 1,
      rejected: 0,
    })

    // Pagination over playlogs/changes
    const page1 = await api(user.cookie, 'GET', `/saves/${user.saveId}/playlogs/changes?since=0&limit=2`)
    expect(page1.status).toBe(200)
    expect(page1.body.hasMore).toBe(true)
    expect(page1.body.playlogRevision).toBe(4)
    expect(page1.body.playlogs.map((p: { revision: number }) => p.revision)).toEqual([2, 3])
    expect(page1.body.playlogs.every((p: { playlogDetail: unknown }) => p.playlogDetail === null)).toBe(true)

    const page2 = await api(
      user.cookie,
      'GET',
      `/saves/${user.saveId}/playlogs/changes?since=${page1.body.nextSince}&limit=2`,
    )
    expect(page2.status).toBe(200)
    expect(page2.body.hasMore).toBe(false)
    expect(page2.body.nextSince).toBe(4)
    expect(page2.body.playlogRevision).toBe(4)
    expect(page2.body.playlogs).toHaveLength(1)
    expect(page2.body.playlogs[0]).toMatchObject({
      sheetId: CHARTS.kiminoDxMaster.sheetId,
      revision: 4,
      placeName: 'Game Center A',
      fastCount: 19,
      lateCount: 11,
      playlogDetail: validDxDetail(),
      provenance: {
        source: 'dxrating-json',
        claimedSource: 'maimai-net-jp',
        fetchedBy: 'client',
        verification: 'client_reported',
        entryMethod: 'import',
      },
    })

    const caughtUp = await api(user.cookie, 'GET', `/saves/${user.saveId}/playlogs/changes?since=4`)
    expect(caughtUp.body).toEqual({ playlogs: [], nextSince: 4, hasMore: false, playlogRevision: 4 })

    // Verify score_records revision and checksum are completely unaffected!
    const recChanges = await api(user.cookie, 'GET', `/saves/${user.saveId}/changes?since=0`)
    expect(recChanges.body.revision).toBe(recordRevBefore)
    expect(recChanges.body.checksum).toEqual({ count: 1, sumAchievement: 990000 })

    // Export includes playlogs
    const exported = await (await authenticatedFetch(`${getBaseUrl()}/api/v1/me/export`, user.cookie)).json()
    expect(exported.saves[0].playlogs).toHaveLength(3)
    expect(exported.saves[0].playlogs.find((p: { revision: number }) => p.revision === 4)).toMatchObject({
      sheetId: CHARTS.kiminoDxMaster.sheetId,
      playlogDetail: validDxDetail(),
    })
  })

  it('fetches recent plays + playlog details on server NET import, upgrades client_reported rows, and never fails the job on detail errors', async () => {
    const user = await createAuthedSave()

    // Seed a client_reported playlog matching the first recent play (without detail) to test upgrade -> verified
    const upload = await api(user.cookie, 'POST', `/saves/${user.saveId}/playlogs`, {
      playlogs: [
        {
          sheetId: CHARTS.kiminoDxMaster.sheetId,
          playedAt: '2026-11-20T12:00:00+09:00',
          track: 1,
          achievement: 1005000,
          claimedSource: 'maimai-net-jp',
          entryMethod: 'import',
        },
      ],
    })
    expect(upload.body.playlogRevision).toBe(1)

    const dxDetail = validDxDetail()
    const stdDetail = validStdDetail()

    let recentEntries: FakeRecentEntry[] = [
      {
        title: CHARTS.kiminoDxMaster.title,
        type: 'dx',
        difficulty: 'master',
        rateText: '100.5000%',
        dxScoreText: '1,000 / 1,116',
        track: 1,
        playedAtText: '2026/11/20 12:00',
        idx: '1,100',
        flags: ['fc'],
        detailHtml: detailPageHtml(dxDetail),
      },
      {
        title: CHARTS.kiminoStdMaster.title,
        type: 'std',
        difficulty: 'master',
        rateText: '99.1234%',
        dxScoreText: '750 / 825',
        track: 2,
        playedAtText: '2026/11/20 12:05',
        idx: '2,100',
        detailHtml: detailPageHtml(stdDetail),
      },
    ]

    const baseNet = createFakeNet({
      id: SEGA_ID,
      password: PASSWORD,
      friendCode: FRIEND_CODE,
      records: [netRecord(CHARTS.kiminoDxMaster, '100.5000%', ['fc']), netRecord(CHARTS.kiminoStdMaster, '99.1234%')],
    })

    const detailCalls: string[] = []
    upstream.net = async (url, init) => {
      if (url === URLS.JP.RECORD_RECENT_PAGE) {
        return new Response(recentPageHtml(recentEntries), {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
      }
      if (url.startsWith(URLS.JP.RECORD_PLAYLOG_DETAIL_PAGE)) {
        const idx = new URL(url).searchParams.get('idx') ?? ''
        detailCalls.push(idx)
        const entry = recentEntries.find((item) => item.idx === idx)
        if (!entry?.detailHtml) return new Response('error', { status: 500 })
        return new Response(entry.detailHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      }
      return baseNet.fetch(url, init)
    }

    const firstImport = await postNetImport(user.cookie, user.saveId, {
      idempotencyKey: `net-playlog-${randomUUID()}`,
      trigger: 'auto',
      region: 'jp',
      id: SEGA_ID,
      password: PASSWORD,
    })
    expect(firstImport.events.at(-1)!.event).toBe('done')
    expect(firstImport.events.at(-1)!.data.revision).toBe(2)
    expect(detailCalls).toEqual(['1,100', '2,100'])

    const afterFirst = await api(user.cookie, 'GET', `/saves/${user.saveId}/playlogs/changes?since=0`)
    expect(afterFirst.body.playlogRevision).toBe(3)
    expect(afterFirst.body.playlogs).toHaveLength(2)
    expect(afterFirst.body.playlogs[0]).toMatchObject({
      sheetId: CHARTS.kiminoDxMaster.sheetId,
      playlogDetail: dxDetail,
      provenance: {
        source: 'maimai-net-jp',
        fetchedBy: 'server',
        verification: 'verified',
        entryMethod: 'import',
        sourceAccountId: FRIEND_CODE,
      },
    })
    expect(afterFirst.body.playlogs[1]).toMatchObject({
      sheetId: CHARTS.kiminoStdMaster.sheetId,
      playlogDetail: stdDetail,
      provenance: {
        source: 'maimai-net-jp',
        fetchedBy: 'server',
        verification: 'verified',
      },
    })

    // Second NET import: adds 1 new play at 12:10 whose detail page fails (500), plus repeats 12:00 & 12:05.
    // Only the new play at 12:10 requests a detail page, its failure does NOT fail the import,
    // and score_records short-circuits cleanly without moving score_saves.revision!
    detailCalls.length = 0
    recentEntries = [
      {
        title: CHARTS.ourFightingStdBasic.title,
        type: 'std',
        difficulty: 'basic',
        rateText: '101.0000%',
        dxScoreText: '600 / 609',
        track: 3,
        playedAtText: '2026/11/20 12:10',
        idx: '3,100',
        flags: ['applus'],
        // No detailHtml -> returns 500
      },
      ...recentEntries,
    ]

    const secondImport = await postNetImport(user.cookie, user.saveId, {
      idempotencyKey: `net-playlog-${randomUUID()}`,
      trigger: 'auto',
      region: 'jp',
      id: SEGA_ID,
      password: PASSWORD,
    })
    expect(secondImport.events.at(-1)!.event).toBe('done')
    expect(secondImport.events.at(-1)!.data.revision).toBe(2)
    expect(detailCalls).toEqual(['3,100'])

    const afterSecond = await api(user.cookie, 'GET', `/saves/${user.saveId}/playlogs/changes?since=3`)
    expect(afterSecond.body.playlogRevision).toBe(4)
    expect(afterSecond.body.playlogs).toHaveLength(1)
    expect(afterSecond.body.playlogs[0]).toMatchObject({
      sheetId: CHARTS.ourFightingStdBasic.sheetId,
      achievement: 1010000,
      comboFlag: 'app',
      playlogDetail: null,
      provenance: { verification: 'verified' },
    })

    // A client upload with a valid playlogDetail for an already-verified playlog without detail
    // fills playlogDetail while preserving verified provenance!
    const fillVerified = await api(user.cookie, 'POST', `/saves/${user.saveId}/playlogs`, {
      playlogs: [
        {
          sheetId: CHARTS.ourFightingStdBasic.sheetId,
          playedAt: '2026-11-20T12:10:00+09:00',
          track: 3,
          achievement: 1010000,
          dxScore: 600,
          playlogDetail: {
            judgements: {
              tap: row(170, 6), // 176
              hold: row(13), // 13
              slide: row(8), // 8
              touch: null,
              break: row(6), // 6
            },
            fast: 2,
            late: 1,
            maxCombo: { achieved: 203, total: 203 },
            maxSync: null,
          },
          entryMethod: 'import',
        },
      ],
    })
    expect(fillVerified.status).toBe(200)
    expect(fillVerified.body).toEqual({
      playlogRevision: 5,
      inserted: 0,
      upgraded: 1,
      unchanged: 0,
      rejected: 0,
    })
    const filledRow = await api(user.cookie, 'GET', `/saves/${user.saveId}/playlogs/changes?since=4`)
    expect(filledRow.body.playlogs[0]).toMatchObject({
      sheetId: CHARTS.ourFightingStdBasic.sheetId,
      fastCount: 2,
      lateCount: 1,
      provenance: {
        source: 'maimai-net-jp',
        fetchedBy: 'server',
        verification: 'verified',
      },
    })
    expect(filledRow.body.playlogs[0].playlogDetail).not.toBeNull()

    // If the recent page itself fails, the server NET import STILL succeeds with musicRecords!
    upstream.net = async (url, init) => {
      if (url === URLS.JP.RECORD_RECENT_PAGE) {
        return new Response('maintenance or error', { status: 500 })
      }
      return baseNet.fetch(url, init)
    }
    const thirdImport = await postNetImport(user.cookie, user.saveId, {
      idempotencyKey: `net-playlog-${randomUUID()}`,
      trigger: 'user',
      region: 'jp',
      id: SEGA_ID,
      password: PASSWORD,
    })
    expect(thirdImport.events.at(-1)!.event).toBe('done')
    expect(thirdImport.events.at(-1)!.data.job.status).toBe('succeeded')
  })
})
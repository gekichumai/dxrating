import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.CLOUD_SAVE_MODE = 'optin'
  process.env.CLOUD_SAVE_ALLOWLIST_EMAILS = ''
  process.env.SERVER_IMPORTS = 'on'
})

import { CLOUD_SAVE_EXPECTED_USER_HEADER } from '@gekichumai/api-contract'
import { HIBANA_MASTER, publishedCatalog, UMIYURI, UMIYURI_EXPERT, UMIYURI_MASTER } from '../services/mcp/test-fixture'
import { api, importRecords, session, setMutation, testPool } from './cloud-save-helpers'
import { cleanDatabase, getBaseUrl, setupTestServer, signIn, signUp, teardownTestServer } from './setup'
import { bindCookieToUser, extractSessionCookie } from './setup'
import type pg from 'pg'

const setupPublishedCatalog = async (pool: pg.Pool, body: string) => {
  await pool.query('DROP SCHEMA IF EXISTS dxdata CASCADE')
  await pool.query(`
    CREATE SCHEMA dxdata;
    CREATE TABLE dxdata.catalog_build_runs (
      id BIGINT PRIMARY KEY,
      status TEXT NOT NULL,
      api_schema_version INTEGER NOT NULL
    );
    CREATE TABLE dxdata.catalog_publications (
      channel TEXT PRIMARY KEY,
      catalog_run_id BIGINT NOT NULL
    );
    CREATE TABLE dxdata.catalog_snapshots (
      catalog_run_id BIGINT PRIMARY KEY,
      api_schema_version INTEGER NOT NULL,
      body_sha256 TEXT NOT NULL,
      byte_length BIGINT NOT NULL,
      content_type TEXT NOT NULL,
      body_text TEXT NOT NULL
    );
  `)
  await pool.query(`INSERT INTO dxdata.catalog_build_runs (id, status, api_schema_version) VALUES (1, 'published', 1)`)
  await pool.query(`INSERT INTO dxdata.catalog_publications (channel, catalog_run_id) VALUES ('production-v1', 1)`)
  await pool.query(
    `INSERT INTO dxdata.catalog_snapshots (catalog_run_id, api_schema_version, body_sha256, byte_length, content_type, body_text)
     VALUES (1, 1, $1, $2, 'application/json', $3)`,
    [createHash('sha256').update(body).digest('hex'), Buffer.byteLength(body), body],
  )
}

const createTokenApi = (
  cookie: string,
  userId: string,
  body: {
    name: string
    scopes: string[]
    pinnedSaveId?: string | null
    expiresInDays?: number | null
  },
) =>
  api<{
    token: {
      id: string
      name: string
      tokenPrefix: string
      scopes: string[]
      pinnedSaveId: string | null
      pinnedSaveName: string | null
      expiresAt: string | null
      lastUsedAt: string | null
      revokedAt: string | null
      createdAt: string
    }
    plaintextToken: string
  }>(cookie, 'POST', '/me/tokens', body, { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId })

const meApi = async <T = any>(token: string, method: string, path: string, body?: unknown) => {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  }
  const init: RequestInit = { method, headers }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const response = await fetch(`${getBaseUrl()}/api/v1${path}`, init)
  const text = await response.text()
  let parsed: T = null as T
  try {
    parsed = text ? (JSON.parse(text) as T) : (null as T)
  } catch {
    parsed = text as unknown as T
  }
  return { status: response.status, body: parsed, headers: response.headers }
}

const mcpCall = async (body: unknown, token?: string) => {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'Mcp-Protocol-Version': '2025-06-18',
  }
  if (token !== undefined) {
    headers.Authorization = token.startsWith('Bearer ') || token.startsWith('Basic ') ? token : `Bearer ${token}`
  }
  return fetch(`${getBaseUrl()}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

async function rawUserWithoutCloudSave(pool: pg.Pool, email: string) {
  await signUp(email, 'password123', email.split('@')[0]!)
  const cookie = extractSessionCookie(await signIn(email, 'password123'))
  const { rows } = await pool.query<{ id: string }>('SELECT id FROM "user" WHERE email = $1', [email.toLowerCase()])
  const userId = rows[0]!.id
  bindCookieToUser(cookie, userId)
  return { cookie, userId }
}

describe('Personal Access Tokens, /api/v1/me/*, and Personal MCP', () => {
  const pool = testPool()

  beforeAll(async () => {
    await setupTestServer()
    await setupPublishedCatalog(pool, JSON.stringify(publishedCatalog))
  })

  afterAll(async () => {
    await pool.query('DROP SCHEMA IF EXISTS dxdata CASCADE')
    await teardownTestServer()
    await pool.end()
  })

  beforeEach(async () => {
    await cleanDatabase()
  })

  it('creates dxr_pat_ tokens with SHA-256 storage, implicit cloud_save opt-in, and revokes cleanly', async () => {
    const user = await rawUserWithoutCloudSave(pool, `pat-optin-${randomUUID().slice(0, 8)}@example.com`)

    const created = await createTokenApi(user.cookie, user.userId, {
      name: 'Claude Desktop',
      scopes: ['scores:read', 'imports:trigger'],
      expiresInDays: 30,
    })
    expect(created.status).toBe(200)
    const { plaintextToken, token } = created.body
    expect(plaintextToken).toMatch(/^dxr_pat_[A-Za-z0-9_-]{43}$/)
    expect(token.id).toMatch(/^dpat_/)
    expect(token.tokenPrefix).toBe(plaintextToken.slice(0, 16))
    expect(token.scopes).toEqual(['scores:read', 'imports:trigger'])
    expect(token.pinnedSaveId).toBeNull()
    expect(token.expiresAt).toBeTruthy()
    expect(token.revokedAt).toBeNull()

    // Plaintext is never stored in DB; only SHA-256 hex digest is stored.
    const { rows: patRows } = await pool.query<{
      token_hash: string
      token_prefix: string
    }>('SELECT token_hash, token_prefix FROM personal_access_tokens WHERE id = $1', [token.id])
    expect(patRows).toHaveLength(1)
    expect(patRows[0]!.token_hash).toBe(createHash('sha256').update(plaintextToken).digest('hex'))
    expect(patRows[0]!.token_prefix).toBe(plaintextToken.slice(0, 16))

    // S1 #118 AC4: creating a PAT implicitly records cloud_save opt-in with consent_version 'agent-pat-v1'.
    const { rows: flagRows } = await pool.query<{ enabled: boolean; source: string; consent_version: string }>(
      `SELECT enabled, source, consent_version FROM feature_flag_overrides WHERE flag = 'cloud_save' AND user_id = $1`,
      [user.userId],
    )
    expect(flagRows).toEqual([{ enabled: true, source: 'opt_in', consent_version: 'agent-pat-v1' }])

    // Listing returns metadata & prefix only, never hash or plaintext.
    const listed = await api<{ tokens: Array<Record<string, unknown>> }>(user.cookie, 'GET', '/me/tokens', undefined, {
      [CLOUD_SAVE_EXPECTED_USER_HEADER]: user.userId,
    })
    expect(listed.status).toBe(200)
    expect(listed.body.tokens).toHaveLength(1)
    expect(JSON.stringify(listed.body)).not.toContain(plaintextToken)
    expect(JSON.stringify(listed.body)).not.toContain(patRows[0]!.token_hash)

    // Bearer call succeeds and updates last_used_at.
    const meSaves = await meApi<{ saves: unknown[] }>(plaintextToken, 'GET', '/me/saves')
    expect(meSaves.status).toBe(200)
    expect(meSaves.body.saves).toEqual([])

    const listedAfterUse = await api<{ tokens: Array<{ lastUsedAt: string | null }> }>(
      user.cookie,
      'GET',
      '/me/tokens',
      undefined,
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: user.userId },
    )
    expect(listedAfterUse.body.tokens[0]!.lastUsedAt).not.toBeNull()

    // Revoking immediately rejects subsequent REST and MCP calls with 401.
    const revoked = await api<{ revoked: boolean }>(
      user.cookie,
      'POST',
      `/me/tokens/${token.id}/revoke`,
      {},
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: user.userId },
    )
    expect(revoked.status).toBe(200)
    expect(revoked.body.revoked).toBe(true)

    const afterRevokeRest = await meApi(plaintextToken, 'GET', '/me/saves')
    expect(afterRevokeRest.status).toBe(401)
    expect(afterRevokeRest.headers.get('www-authenticate')).toContain('Bearer')

    const afterRevokeMcp = await mcpCall({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, plaintextToken)
    expect(afterRevokeMcp.status).toBe(401)
    expect(afterRevokeMcp.headers.get('cache-control')).toBe('no-store')
  })

  it('rejects expired tokens and accounts with admin-disabled cloud_save', async () => {
    const user = await session(pool, `pat-expiry-${randomUUID().slice(0, 8)}@example.com`)
    const created = await createTokenApi(user.cookie, user.userId, {
      name: 'Expiring Token',
      scopes: ['scores:read'],
    })
    const { plaintextToken, token } = created.body

    await pool.query(`UPDATE personal_access_tokens SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [
      token.id,
    ])
    expect((await meApi(plaintextToken, 'GET', '/me/saves')).status).toBe(401)
    expect((await mcpCall({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, plaintextToken)).status).toBe(401)

    // Restore expiry, then turn off cloud_save via admin override -> 403 cloud_save_disabled.
    await pool.query(`UPDATE personal_access_tokens SET expires_at = NULL WHERE id = $1`, [token.id])
    await pool.query(
      `UPDATE feature_flag_overrides SET enabled = false, source = 'admin' WHERE flag = 'cloud_save' AND user_id = $1`,
      [user.userId],
    )
    const disabledRest = await meApi(plaintextToken, 'GET', '/me/saves')
    expect(disabledRest.status).toBe(403)
    const disabledMcp = await mcpCall({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, plaintextToken)
    expect(disabledMcp.status).toBe(403)
  })

  it('enforces pinned_save_id isolation and cascades on pinned save deletion (never widens to all saves)', async () => {
    const user = await session(pool, `pat-pin-${randomUUID().slice(0, 8)}@example.com`)
    const saveA = (await api<{ id: string }>(user.cookie, 'POST', '/saves', { name: 'Save A', region: 'jp' })).body
    const saveB = (await api<{ id: string }>(user.cookie, 'POST', '/saves', { name: 'Save B', region: 'intl' })).body

    const pinned = await createTokenApi(user.cookie, user.userId, {
      name: 'Pinned to A',
      scopes: ['scores:read', 'scores:write'],
      pinnedSaveId: saveA.id,
    })
    const token = pinned.body.plaintextToken
    expect(pinned.body.token.pinnedSaveId).toBe(saveA.id)
    expect(pinned.body.token.pinnedSaveName).toBe('Save A')

    // list_my_saves only shows Save A.
    const savesRes = await meApi<{ saves: Array<{ id: string }> }>(token, 'GET', '/me/saves')
    expect(savesRes.status).toBe(200)
    expect(savesRes.body.saves.map((s) => s.id)).toEqual([saveA.id])

    // Explicit saveId matching saveB is rejected with 403 pinned_save_mismatch.
    const mismatch = await meApi(token, 'GET', `/me/best50?saveId=${saveB.id}`)
    expect(mismatch.status).toBe(403)

    // Omitting saveId resolves automatically to pinned Save A.
    const ok = await meApi<{ saveId: string }>(token, 'GET', '/me/best50')
    expect(ok.status).toBe(200)
    expect(ok.body.saveId).toBe(saveA.id)

    // Deleting Save A cascades and deletes the pinned PAT row so it can NEVER fall back to Save B!
    await pool.query('DELETE FROM score_saves WHERE id = $1', [saveA.id])
    const { rows: remaining } = await pool.query('SELECT id FROM personal_access_tokens WHERE id = $1', [
      pinned.body.token.id,
    ])
    expect(remaining).toEqual([])
    expect((await meApi(token, 'GET', '/me/best50')).status).toBe(401)
  })

  it('disambiguates default save resolution by non-empty save, region, or returns ambiguous_save candidates', async () => {
    const user = await session(pool, `pat-resolve-${randomUUID().slice(0, 8)}@example.com`)
    const pat = (
      await createTokenApi(user.cookie, user.userId, { name: 'Resolver', scopes: ['scores:read', 'scores:write'] })
    ).body.plaintextToken

    // 0 saves -> 404 no_saves
    expect((await meApi(pat, 'GET', '/me/best50')).status).toBe(404)

    // Create 2 saves: save1 empty, save2 populated -> auto-selects save2.
    const save1 = (await api<{ id: string }>(user.cookie, 'POST', '/saves', { name: 'Empty JP', region: 'jp' })).body
    const save2 = (await api<{ id: string }>(user.cookie, 'POST', '/saves', { name: 'Active INTL', region: 'intl' }))
      .body
    await api(
      user.cookie,
      'POST',
      `/saves/${save2.id}/mutations`,
      {
        mutations: [setMutation(UMIYURI_MASTER, 1005000, { comboFlag: 'fc' })],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: user.userId },
    )

    const resolvedOneNonEmpty = await meApi<{ saveId: string }>(pat, 'GET', '/me/best50')
    expect(resolvedOneNonEmpty.status).toBe(200)
    expect(resolvedOneNonEmpty.body.saveId).toBe(save2.id)

    // Populate save1 too -> omitting saveId without region fails 409 ambiguous_save with candidates.
    await api(
      user.cookie,
      'POST',
      `/saves/${save1.id}/mutations`,
      {
        mutations: [setMutation(HIBANA_MASTER, 1008000, { comboFlag: 'ap' })],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: user.userId },
    )
    const ambiguous = await meApi<{ data: { candidates: Array<{ id: string; name: string; region: string }> } }>(
      pat,
      'GET',
      '/me/best50',
    )
    expect(ambiguous.status).toBe(409)
    expect(ambiguous.body.data.candidates.map((c) => c.id).sort()).toEqual([save1.id, save2.id].sort())

    // Filtering by region selects the matching save.
    const byRegion = await meApi<{ saveId: string }>(pat, 'GET', '/me/best50?region=jp')
    expect(byRegion.status).toBe(200)
    expect(byRegion.body.saveId).toBe(save1.id)
  })

  it('serves all 7 scores:read routes accurately with domain math, snapshots, plates, recommendations, and playlog breakdowns', async () => {
    const user = await session(pool, `pat-reads-${randomUUID().slice(0, 8)}@example.com`)
    const save = (
      await api<{ id: string }>(user.cookie, 'POST', '/saves', {
        name: 'Main JP',
        region: 'jp',
        gameVersion: 'prism',
      })
    ).body

    await api(
      user.cookie,
      'POST',
      `/saves/${save.id}/mutations`,
      {
        mutations: [
          setMutation(UMIYURI_MASTER, 1007500, { comboFlag: 'ap', syncFlag: 'fsd' }),
          setMutation(HIBANA_MASTER, 1002000, { comboFlag: 'fc' }),
        ],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: user.userId },
    )

    // Seed a snapshot and a detailed playlog row.
    await pool.query(
      `INSERT INTO score_save_snapshots (save_id, user_id, at_revision, b15_sum, b35_sum, b50_sum, record_count, game_version)
       VALUES ($1, $2, 2, 290, 303, 593, 2, 'prism')`,
      [save.id, user.userId],
    )
    const jobId = `dimp_${randomUUID()}`
    await pool.query(
      `INSERT INTO score_import_jobs (id, user_id, save_id, source, fetched_by, trigger, idempotency_key, status)
       VALUES ($1, $2, $3, 'maimai-net-jp', 'server', 'user', $1, 'succeeded')`,
      [jobId, user.userId, save.id],
    )
    await pool.query(
      `INSERT INTO score_playlogs (
         save_id, user_id, sheet_id, played_at, track, place_name, region, achievement, dx_score,
         combo_flag, sync_flag, fast_count, late_count, playlog_detail, source, fetched_by, verification, entry_method,
         import_job_id, raw_payload_sha256, fetched_at, revision
       ) VALUES (
         $1, $2, $3, NOW(), 1, 'SEGA Shinjuku', 'jp', 1007500, 2240,
         'ap', 'fsd', 12, 8, $4::jsonb, 'maimai-net-jp', 'server', 'verified', 'import',
         $5, $6, NOW(), 1
       )`,
      [
        save.id,
        user.userId,
        UMIYURI_MASTER,
        JSON.stringify({
          judgements: {
            tap: { criticalPerfect: 630, perfect: 18, great: 0, good: 0, miss: 0 },
            hold: { criticalPerfect: 21, perfect: 0, great: 0, good: 0, miss: 0 },
            slide: { criticalPerfect: 76, perfect: 0, great: 0, good: 0, miss: 0 },
            touch: null,
            break: { criticalPerfect: 12, perfect: 2, great: 0, good: 0, miss: 0 },
          },
          fast: 12,
          late: 8,
          maxCombo: { achieved: 759, total: 759 },
          maxSync: null,
        }),
        jobId,
        'a'.repeat(64),
      ],
    )

    const pat = (await createTokenApi(user.cookie, user.userId, { name: 'Reader', scopes: ['scores:read'] })).body
      .plaintextToken

    const b50 = await meApi<{
      saveId: string
      rating: number
      b15Count: number
      b35Count: number
      b15: Array<{ sheetId: string; rating: number }>
      b35: Array<{ sheetId: string; rating: number }>
    }>(pat, 'GET', '/me/best50')
    expect(b50.status).toBe(200)
    expect(b50.body.b15Count).toBe(1) // PRiSM chart in PRiSM save
    expect(b50.body.b35Count).toBe(1) // ORANGE PLUS chart in PRiSM save
    expect(b50.body.rating).toBeGreaterThan(500)
    expect(b50.body.b15[0]!.sheetId).toBe(HIBANA_MASTER)
    expect(b50.body.b35[0]!.sheetId).toBe(UMIYURI_MASTER)

    const filtered = await meApi<{ total: number; records: Array<{ sheetId: string; best50Bucket: string | null }> }>(
      pat,
      'GET',
      `/me/records?query=umiyuri&minInternalLevel=13.0&difficulty=master`,
    )
    expect(filtered.status).toBe(200)
    expect(filtered.body.total).toBe(1)
    expect(filtered.body.records[0]!.sheetId).toBe(UMIYURI_MASTER)
    expect(filtered.body.records[0]!.best50Bucket).toBe('b35')

    const plates = await meApi<{
      plates: Array<{ id: string }>
      detail: { id: string; totalSheets: number; remainingCount: number } | null
    }>(pat, 'GET', '/me/plates?plate=akatsuki-shin')
    expect(plates.status).toBe(200)
    expect(plates.body.detail?.id).toBe('akatsuki-shin')
    expect(plates.body.detail?.totalSheets).toBeGreaterThanOrEqual(2)

    const recs = await meApi<{
      currentRating: number
      ratingGap: number
      recommendations: Array<{ sheetId: string; gain: number }>
    }>(pat, 'GET', '/me/recommendations?targetRating=700&limit=5')
    expect(recs.status).toBe(200)
    expect(recs.body.currentRating).toBe(b50.body.rating)
    expect(recs.body.ratingGap).toBe(700 - b50.body.rating)
    expect(recs.body.recommendations.length).toBeGreaterThan(0)

    const snaps = await meApi<{ snapshots: Array<{ b50Sum: number }> }>(pat, 'GET', '/me/snapshots')
    expect(snaps.status).toBe(200)
    expect(snaps.body.snapshots[0]!.b50Sum).toBe(593)

    const playlogs = await meApi<{
      playlogs: Array<{
        sheetId: string
        maxDxScore: number
        fastLateRatio: { fast: number; late: number; fastRatio: number } | null
        breakdown: { totalNotes: number; dxScoreLost: number; achievementLossPct: number } | null
      }>
    }>(pat, 'GET', `/me/playlogs?sheetId=${UMIYURI_MASTER}`)
    expect(playlogs.status).toBe(200)
    expect(playlogs.body.playlogs).toHaveLength(1)
    expect(playlogs.body.playlogs[0]!.maxDxScore).toBe(759 * 3)
    expect(playlogs.body.playlogs[0]!.fastLateRatio).toMatchObject({ fast: 12, late: 8, fastRatio: 0.6 })
    expect(playlogs.body.playlogs[0]!.breakdown).toMatchObject({ totalNotes: 759, dxScoreLost: 20 })
  })

  it('enforces scope permissions, rejects impossible scores, protects verified baselines, and bans destructive actions', async () => {
    const user = await session(pool, `pat-write-${randomUUID().slice(0, 8)}@example.com`)
    const save = (await api<{ id: string }>(user.cookie, 'POST', '/saves', { name: 'JP', region: 'jp' })).body

    // Seed a verified score via genuine import job provenance at revision 1.
    await importRecords(user.userId, save.id, 'lxns', [
      { sheetId: UMIYURI_MASTER, achievement: 1006000, comboFlag: 'ap', syncFlag: null, dxScore: null },
    ])

    const readOnlyToken = (
      await createTokenApi(user.cookie, user.userId, { name: 'ReadOnly', scopes: ['scores:read'] })
    ).body.plaintextToken
    const writeToken = (
      await createTokenApi(user.cookie, user.userId, {
        name: 'Writer',
        scopes: ['scores:read', 'imports:trigger', 'scores:write'],
      })
    ).body.plaintextToken

    // Read-only token cannot call record_my_score or trigger_my_import.
    const deniedWrite = await meApi(readOnlyToken, 'POST', '/me/records', {
      sheetId: UMIYURI_EXPERT,
      achievement: 1001000,
    })
    expect(deniedWrite.status).toBe(403)
    expect(deniedWrite.headers.get('www-authenticate')).toContain('insufficient_scope')

    const deniedImport = await meApi(readOnlyToken, 'POST', '/me/imports/trigger', { provider: 'lxns' })
    expect(deniedImport.status).toBe(403)

    // trigger_my_import without connected LXNS OAuth credentials -> 409 provider_not_connected.
    const notConnected = await meApi(writeToken, 'POST', '/me/imports/trigger', { provider: 'lxns' })
    expect(notConnected.status).toBe(409)
    expect(notConnected.body.data.code).toBe('provider_not_connected')

    // Impossible score (AP+ at 99.0%) rejected with 422.
    const impossible = await meApi(writeToken, 'POST', '/me/records', {
      sheetId: UMIYURI_EXPERT,
      achievement: 990000,
      comboFlag: 'app',
    })
    expect(impossible.status).toBe(422)

    // New record writes client_reported.
    const createdScore = await meApi<{ status: string; record: { verification: string; achievement: number } }>(
      writeToken,
      'POST',
      '/me/records',
      { sheetId: UMIYURI_EXPERT, achievement: 1002500, comboFlag: 'fc' },
    )
    expect(createdScore.status).toBe(200)
    expect(createdScore.body.status).toBe('applied')
    expect(createdScore.body.record.verification).toBe('client_reported')

    // Verified downgrade without overrideVerified returns 409 conflict with currentRevision.
    const verifiedBlocked = await meApi<{ data: { code: string; currentRevision: number } }>(
      writeToken,
      'POST',
      '/me/records',
      { sheetId: UMIYURI_MASTER, achievement: 995000 },
    )
    expect(verifiedBlocked.status).toBe(409)
    expect(verifiedBlocked.body.data.code).toBe('verified_conflict')
    expect(verifiedBlocked.body.data.currentRevision).toBe(1)

    // overrideVerified: true with stale baseRevision returns 409.
    const staleOverride = await meApi(writeToken, 'POST', '/me/records', {
      sheetId: UMIYURI_MASTER,
      achievement: 995000,
      overrideVerified: true,
      baseRevision: 0,
    })
    expect(staleOverride.status).toBe(409)

    // overrideVerified: true + matching baseRevision succeeds and writes user_edited.
    const appliedOverride = await meApi<{ status: string; record: { verification: string; achievement: number } }>(
      writeToken,
      'POST',
      '/me/records',
      {
        sheetId: UMIYURI_MASTER,
        achievement: 995000,
        overrideVerified: true,
        baseRevision: 1,
      },
    )
    expect(appliedOverride.status).toBe(200)
    expect(appliedOverride.body.status).toBe('applied')
    expect(appliedOverride.body.record.verification).toBe('user_edited')
    expect(appliedOverride.body.record.achievement).toBe(995000)

    // Destructive actions are completely absent from /api/v1/me/*.
    expect((await meApi(writeToken, 'DELETE', `/me/saves/${save.id}`)).status).toBe(404)
    expect((await meApi(writeToken, 'DELETE', `/me/records/${UMIYURI_MASTER}`)).status).toBe(404)
  })

  it('keeps unauthenticated /mcp unchanged and dynamically scopes personal tools on authenticated /mcp', async () => {
    const user = await session(pool, `pat-mcp-${randomUUID().slice(0, 8)}@example.com`)
    const save = (await api<{ id: string }>(user.cookie, 'POST', '/saves', { name: 'MCP Save', region: 'jp' })).body
    await api(
      user.cookie,
      'POST',
      `/saves/${save.id}/mutations`,
      {
        mutations: [setMutation(UMIYURI_MASTER, 1007500, { comboFlag: 'ap' })],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: user.userId },
    )

    const readPat = (await createTokenApi(user.cookie, user.userId, { name: 'MCP Read', scopes: ['scores:read'] })).body
      .plaintextToken
    const fullPat = (
      await createTokenApi(user.cookie, user.userId, {
        name: 'MCP Full',
        scopes: ['scores:read', 'imports:trigger', 'scores:write'],
      })
    ).body.plaintextToken

    // 1. Unauthenticated /mcp -> 200 OK with ONLY the 5 public tools.
    const unauthListRes = await mcpCall({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(unauthListRes.status).toBe(200)
    const unauthTools = ((await unauthListRes.json()).result.tools as Array<{ name: string }>).map((t) => t.name)
    expect(unauthTools).toEqual([
      'search_songs',
      'get_sheet',
      'list_recent_songs',
      'calculate_rating',
      'calculate_best50',
    ])

    // 2. Invalid bearer on /mcp -> 401 JSON-RPC with Cache-Control: no-store.
    const invalidMcp = await mcpCall({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, 'dxr_pat_notvalid')
    expect(invalidMcp.status).toBe(401)
    expect(invalidMcp.headers.get('cache-control')).toBe('no-store')

    // 3. Read-only PAT on /mcp -> 5 public + 7 read personal tools, NO write/import/destructive tools.
    const readListRes = await mcpCall({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, readPat)
    expect(readListRes.status).toBe(200)
    const readTools = ((await readListRes.json()).result.tools as Array<{ name: string }>).map((t) => t.name)
    expect(readTools).toHaveLength(12)
    expect(readTools).toContain('list_my_saves')
    expect(readTools).toContain('get_my_best50')
    expect(readTools).not.toContain('trigger_my_import')
    expect(readTools).not.toContain('record_my_score')
    expect(readTools.some((name) => /delete|clear|replace/.test(name))).toBe(false)

    // 4. Full-scope PAT on /mcp -> 5 public + 9 personal tools (still no destructive tools).
    const fullListRes = await mcpCall({ jsonrpc: '2.0', id: 4, method: 'tools/list' }, fullPat)
    expect(fullListRes.status).toBe(200)
    const fullTools = ((await fullListRes.json()).result.tools as Array<{ name: string }>).map((t) => t.name)
    expect(fullTools).toHaveLength(14)
    expect(fullTools).toContain('trigger_my_import')
    expect(fullTools).toContain('record_my_score')

    // 5. Calling personal MCP tool `get_my_best50` returns user's structured Best 50.
    const callBest50 = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'get_my_best50', arguments: {} },
      },
      readPat,
    )
    expect(callBest50.status).toBe(200)
    const callBest50Body = await callBest50.json()
    expect(callBest50Body.result.isError).toBeFalsy()
    expect(callBest50Body.result.structuredContent.saveId).toBe(save.id)
    expect(callBest50Body.result.structuredContent.b35[0].songId).toBe(UMIYURI)

    // 6. Calling public tool alongside personal token still works (`search_songs`).
    const callPublic = await mcpCall(
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'search_songs', arguments: { query: 'ウミユリ' } },
      },
      readPat,
    )
    expect(callPublic.status).toBe(200)
    expect((await callPublic.json()).result.structuredContent.songs[0].songId).toBe(UMIYURI)

    // 7. Public OpenAPI spec includes all /me/* routes with examples, and excludes internal /me/tokens routes.
    const specRes = await fetch(`${getBaseUrl()}/spec.json`)
    expect(specRes.status).toBe(200)
    const spec = (await specRes.json()) as { paths: Record<string, Record<string, unknown>> }
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining([
        '/me/saves',
        '/me/best50',
        '/me/records',
        '/me/plates',
        '/me/recommendations',
        '/me/snapshots',
        '/me/playlogs',
        '/me/imports/trigger',
      ]),
    )
    expect(spec.paths['/me/records']).toHaveProperty('get')
    expect(spec.paths['/me/records']).toHaveProperty('post')
    expect(spec.paths['/me/tokens']).toBeUndefined()
  })
})
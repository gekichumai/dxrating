import { getOpenAPIMeta } from '@orpc/openapi'
import { ProcedureContract, type AnyContractRouter } from '@orpc/contract'
import { describe, expect, it } from 'vite-plus/test'
import { publicAppContract, publicContractRoutes } from '../contract.ts'
import { CloudSaveOptInInputSchema, privateContractRoutes, WalletPlayerCardInputSchema } from '../private/index.ts'

const procedures = (router: AnyContractRouter, path: string[] = []): Array<[string, AnyContractRouter]> =>
  router instanceof ProcedureContract
    ? [[path.join('.'), router]]
    : Object.entries(router).flatMap(([key, value]) => procedures(value as AnyContractRouter, [...path, key]))

describe('privateContractRoutes', () => {
  it('tags every private route internal, and each with its own domain', () => {
    const entries = procedures(privateContractRoutes)
    expect(entries.map(([path]) => path)).toEqual([
      'features.get',
      'features.optInCloudSave',
      'cloudSave.saves.list',
      'cloudSave.saves.create',
      'cloudSave.saves.update',
      'cloudSave.saves.delete',
      'cloudSave.records.changes',
      'cloudSave.records.mutate',
      'cloudSave.records.events',
      'cloudSave.records.replace',
      'cloudSave.imports.client',
      'cloudSave.imports.lxns',
      'cloudSave.imports.divingFish',
      'cloudSave.imports.maishift',
      'cloudSave.imports.kamaitachi',
      'cloudSave.imports.get',
      'cloudSave.imports.list',
      'cloudSave.snapshots.create',
      'cloudSave.snapshots.list',
      'cloudSave.playlogs.upload',
      'cloudSave.playlogs.changes',
      'cloudSave.export',
      'sessions.list',
      'sessions.revoke',
      'tokens.list',
      'tokens.create',
      'tokens.revoke',
      'oauth.authorizePreview',
      'oauth.authorizeDecision',
      'oauth.listGrants',
      'oauth.revokeGrant',
      'dailyPuzzle.today',
      'dailyPuzzle.guess',
      'chartPuzzle.today',
      'chartPuzzle.guess',
      'tagVotes.mine',
      'wallet.playerCardStatus',
      'wallet.signPlayerCard',
    ])
    for (const [path, procedure] of entries) {
      const domain =
        path.startsWith('sessions.') || path.startsWith('tokens.') || path.startsWith('oauth.')
          ? 'account'
          : path.startsWith('dailyPuzzle.')
            ? 'daily-puzzle'
            : path.startsWith('chartPuzzle.')
              ? 'chart-puzzle'
              : path.startsWith('tagVotes.')
                ? 'community'
                : path.startsWith('wallet.')
                  ? 'wallet'
                  : 'cloud-save'
      expect(getOpenAPIMeta(procedure as never)?.tags).toEqual(expect.arrayContaining(['internal', domain]))
    }
  })

  it('stays out of the browser-callable public contract', () => {
    for (const key of Object.keys(privateContractRoutes)) {
      expect(key in publicContractRoutes).toBe(false)
      expect(key in publicAppContract).toBe(false)
    }
  })

  it('accepts only a consent version on opt-in', () => {
    expect(CloudSaveOptInInputSchema.parse({ consentVersion: '2026-11-01' })).toEqual({
      consentVersion: '2026-11-01',
    })
    expect(CloudSaveOptInInputSchema.safeParse({}).success).toBe(false)
    expect(CloudSaveOptInInputSchema.safeParse({ consentVersion: '' }).success).toBe(false)
    expect(CloudSaveOptInInputSchema.safeParse({ consentVersion: 'v1', source: 'admin' }).success).toBe(false)
    expect(CloudSaveOptInInputSchema.safeParse({ consentVersion: 'x'.repeat(65) }).success).toBe(false)
  })

  it('accepts a Wallet card of game values only', () => {
    const card = {
      cardId: '6f9619ff-8b86-4011-b42d-00cf4fc964ff',
      region: 'intl',
      playerName: 'ＤＸＲａｔｉｎｇ',
      rating: 15981,
    }
    const accepts = (fields: object) => WalletPlayerCardInputSchema.safeParse({ ...card, ...fields }).success
    expect(accepts({})).toBe(true)
    expect(accepts({ friendCode: '1234567890123', danId: 23, classId: 25 })).toBe(true)
    expect(accepts({ cardId: 'card-1' })).toBe(false)
    expect(accepts({ region: '_generic' })).toBe(false)
    expect(accepts({ playerName: '　' })).toBe(false)
    expect(accepts({ playerName: 'x'.repeat(33) })).toBe(false)
    expect(accepts({ rating: -1 })).toBe(false)
    expect(accepts({ friendCode: '1234-5678' })).toBe(false)
    expect(accepts({ danId: 11 })).toBe(false)
    expect(accepts({ danId: 24 })).toBe(false)
    expect(accepts({ classId: 26 })).toBe(false)
    expect(accepts({ email: 'a@example.com' })).toBe(false)
  })
})
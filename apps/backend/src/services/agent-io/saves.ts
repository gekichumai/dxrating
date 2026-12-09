import type { SaveDTO } from '@gekichumai/api-contract'
import { Effect } from 'effect'
import type { Database } from '../../db/index'
import { CloudSaveNotFound } from '../cloud-save/errors'
import { findSave, listSaves, type SaveRow } from '../cloud-save/saves'
import { AgentSaveError, type AgentPrincipal } from './principal'

type DatabaseService = typeof Database.Service

export interface ResolvedAgentSave {
  readonly save: SaveDTO
  readonly row: SaveRow
}

const formatCandidates = (saves: readonly SaveDTO[]): string =>
  saves.map((s) => `${s.id} ("${s.name}", region=${s.region}, records=${s.recordCount})`).join('; ')

/**
 * Resolves the target save for a Personal API / MCP tool call.
 *
 * Pinning invariant: if `principal.pinnedSaveId` is non-null, any explicit `saveId` must equal `pinnedSaveId`
 * (otherwise 403 `pinned_save_mismatch`), and no fallback to other saves is ever allowed.
 */
export const resolveAgentSave = (
  database: DatabaseService,
  principal: AgentPrincipal,
  options: { readonly saveId?: string; readonly region?: string } = {},
): Effect.Effect<ResolvedAgentSave, AgentSaveError | import('../../db/index').DatabaseError> =>
  Effect.gen(function* () {
    const loadExact = (targetId: string, notFoundMessage: string) =>
      findSave(database, principal.userId, targetId).pipe(
        Effect.catchTag('CloudSaveNotFound', () =>
          Effect.fail(new AgentSaveError({ code: 'save_not_found', message: notFoundMessage })),
        ),
      )

    if (principal.pinnedSaveId !== null) {
      if (options.saveId !== undefined && options.saveId !== principal.pinnedSaveId) {
        return yield* new AgentSaveError({
          code: 'pinned_save_mismatch',
          message: `This token is pinned to save ${principal.pinnedSaveId} and cannot access save ${options.saveId}.`,
        })
      }
      const row = yield* loadExact(
        principal.pinnedSaveId,
        `Pinned save ${principal.pinnedSaveId} no longer exists or is unavailable.`,
      )
      const all = yield* listSaves(database, principal.userId)
      const dto = all.find((s) => s.id === row.id)
      if (!dto) {
        return yield* new AgentSaveError({
          code: 'save_not_found',
          message: `Pinned save ${principal.pinnedSaveId} no longer exists or is unavailable.`,
        })
      }
      return { save: dto, row }
    }

    if (options.saveId !== undefined) {
      const row = yield* loadExact(options.saveId, `Save ${options.saveId} was not found.`)
      const all = yield* listSaves(database, principal.userId)
      const dto = all.find((s) => s.id === row.id)
      if (!dto) {
        return yield* new AgentSaveError({
          code: 'save_not_found',
          message: `Save ${options.saveId} was not found.`,
        })
      }
      return { save: dto, row }
    }

    const allSaves = yield* listSaves(database, principal.userId)
    const candidates = options.region ? allSaves.filter((s) => s.region === options.region) : allSaves

    if (candidates.length === 0) {
      const regionNote = options.region ? ` for region '${options.region}'` : ''
      return yield* new AgentSaveError({
        code: 'no_saves',
        message: `No cloud saves found${regionNote} on this account.`,
      })
    }

    const selected =
      candidates.length === 1
        ? candidates[0]!
        : (() => {
            const nonEmpty = candidates.filter((s) => s.recordCount > 0)
            return nonEmpty.length === 1 ? nonEmpty[0]! : null
          })()

    if (!selected) {
      const nonEmpty = candidates.filter((s) => s.recordCount > 0)
      const ambig = nonEmpty.length > 1 ? nonEmpty : candidates
      return yield* new AgentSaveError({
        code: 'ambiguous_save',
        message: `Multiple saves match; pass saveId explicitly. Candidates: ${formatCandidates(ambig)}`,
        candidates: ambig.map((s) => ({
          id: s.id,
          name: s.name,
          region: (s.region === 'jp' || s.region === 'intl' || s.region === 'cn' ? s.region : 'jp') as
            | 'jp'
            | 'intl'
            | 'cn',
        })),
      })
    }

    const row = yield* findSave(database, principal.userId, selected.id).pipe(
      Effect.catchTag('CloudSaveNotFound', () =>
        Effect.fail(new AgentSaveError({ code: 'save_not_found', message: `Save ${selected.id} was not found.` })),
      ),
    )
    return { save: selected, row }
  })

/** Helper for listing saves visible to the principal (pinned token sees only its pinned save). */
export const listAgentSaves = (
  database: DatabaseService,
  principal: AgentPrincipal,
): Effect.Effect<SaveDTO[], import('../../db/index').DatabaseError> =>
  listSaves(database, principal.userId).pipe(
    Effect.map((saves) =>
      principal.pinnedSaveId !== null ? saves.filter((s) => s.id === principal.pinnedSaveId) : saves,
    ),
  )

export { CloudSaveNotFound }
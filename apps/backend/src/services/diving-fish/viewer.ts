import type { Named } from '@gdp-ts/core'
import { Effect } from 'effect'
import { viewerId, type ViewerIs } from '../../proofs/viewer-is'
import * as divingFish from './index'

/*
 * The Diving-Fish credential store, for the signed-in viewer only. Each user-scoped function demands `ViewerIs<U>`
 * about the user whose tokens it reads or changes, so a raw id (`input.userId`), another user's name, or no proof
 * does not compile. Get the viewer and its proof with `withViewer(context.viewer, ...)`.
 *
 * `./index` keeps the raw `userId: string` implementations; oxlint confines imports of it to this directory.
 */

export {
  DivingFishError,
  DivingFishRecordSchema,
  DivingFishStateInvalid,
  DivingFishStateMismatch,
  revokeForDeletedUser,
  type DivingFishConnectionStatus,
  type DivingFishErrorReason,
  type DivingFishRecord,
  type DivingFishRecordsPayload,
} from './index'

export const generateAuthorizationUrl = <U>(viewer: Named<U, string>, proof: ViewerIs<U>) =>
  Effect.suspend(() => divingFish.generateAuthorizationUrl(viewerId(viewer, proof)))

/** Saves tokens only when `state` was issued to the viewer; the state is consumed either way. */
export const completeAuthorization = <U>(viewer: Named<U, string>, proof: ViewerIs<U>, code: string, state: string) =>
  Effect.suspend(() => divingFish.completeAuthorization(viewerId(viewer, proof), code, state))

/** Without a viewer: consumes `state`, saves nothing, and fails with `DivingFishStateMismatch` (`signedIn: false`). */
export const discardAuthorization = (code: string, state: string) =>
  divingFish.completeAuthorization(undefined, code, state)

export const getConnectionStatus = <U>(viewer: Named<U, string>, proof: ViewerIs<U>) =>
  Effect.suspend(() => divingFish.getConnectionStatus(viewerId(viewer, proof)))

export const fetchMyRecords = <U>(viewer: Named<U, string>, proof: ViewerIs<U>) =>
  Effect.suspend(() => divingFish.fetchMyRecords(viewerId(viewer, proof)))

export const disconnect = <U>(viewer: Named<U, string>, proof: ViewerIs<U>) =>
  Effect.suspend(() => divingFish.disconnect(viewerId(viewer, proof)))
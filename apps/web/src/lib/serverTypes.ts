import type * as Contract from '@gekichumai/api-contract'
import type { OpenServerValue } from '@gekichumai/api-contract'

/**
 * The response types of the API as this build reads them. The backend deploys and rolls back separately, so every
 * union of string values in a response may hold one this build does not know (`OpenServerValue`): look it up with
 * `knownServerValue` and say what an unknown one shows. `apiClient` and `privateApiClient` return these shapes.
 * The closed types in `@gekichumai/api-contract` are the server's; the web lint refuses them outside this file and
 * tests. It matches them by name (`*DTO` and a list in the `@gekichumai/api-contract` pattern of lint.config.mts):
 * a new response type without the DTO suffix goes into that list when its alias goes in here.
 */

export type ChangesDTO = OpenServerValue<Contract.ChangesDTO>
export type ChecksumDTO = OpenServerValue<Contract.ChecksumDTO>
export type ImportCountsDTO = OpenServerValue<Contract.ImportCountsDTO>
export type ImportJobDTO = OpenServerValue<Contract.ImportJobDTO>
export type ImportRejectionDTO = OpenServerValue<Contract.ImportRejectionDTO>
export type ImportResultDTO = OpenServerValue<Contract.ImportResultDTO>
export type MutationResultDTO = OpenServerValue<Contract.MutationResultDTO>
export type MutationsResultDTO = OpenServerValue<Contract.MutationsResultDTO>
export type OAuthAuthorizeDecisionDTO = OpenServerValue<Contract.OAuthAuthorizeDecisionDTO>
export type OAuthAuthorizePreviewDTO = OpenServerValue<Contract.OAuthAuthorizePreviewDTO>
export type OAuthGrantDTO = OpenServerValue<Contract.OAuthGrantDTO>
export type PersonalAccessTokenDTO = OpenServerValue<Contract.PersonalAccessTokenDTO>
export type PlaylogChangesDTO = OpenServerValue<Contract.PlaylogChangesDTO>
export type PlaylogDTO = OpenServerValue<Contract.PlaylogDTO>
export type PublicAnnouncement = OpenServerValue<Contract.PublicAnnouncement>
export type RecordDTO = OpenServerValue<Contract.RecordDTO>
export type SaveDTO = OpenServerValue<Contract.SaveDTO>
export type UserFeatures = OpenServerValue<Contract.UserFeatures>

export {
  isKnownServerValue,
  knownServerValue,
  type KnownServerValue,
  type UnknownServerValue,
} from '@gekichumai/api-contract'
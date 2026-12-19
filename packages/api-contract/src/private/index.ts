import { cloudSaveContract } from './cloud-save.ts'
import { dailyPuzzleContract } from './daily-puzzle.ts'
import { featuresContract } from './features.ts'
import { oauthContract } from './oauth.ts'
import { sessionsContract } from './sessions.ts'
import { tagVotesContract } from './tag-votes.ts'
import { tokensContract } from './tokens.ts'

export * from './daily-puzzle.ts'
export * from './features.ts'
export * from './oauth.ts'
export * from './sessions.ts'
export * from './tag-votes.ts'
export * from './tokens.ts'

/**
 * Routes for first-party clients: most need a signed-in session, and the daily
 * puzzle is an experiment that may be removed. They are part of the backend's
 * `appContract` but never of `publicContractRoutes`, and each one is tagged
 * `internal` so the public OpenAPI document leaves it out.
 */
export const privateContractRoutes = {
  features: featuresContract,
  cloudSave: cloudSaveContract,
  sessions: sessionsContract,
  tokens: tokensContract,
  oauth: oauthContract,
  dailyPuzzle: dailyPuzzleContract,
  tagVotes: tagVotesContract,
}
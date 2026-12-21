import { chartPuzzleContract } from './chart-puzzle.ts'
import { cloudSaveContract } from './cloud-save.ts'
import { dailyPuzzleContract } from './daily-puzzle.ts'
import { featuresContract } from './features.ts'
import { oauthContract } from './oauth.ts'
import { sessionsContract } from './sessions.ts'
import { tagVotesContract } from './tag-votes.ts'
import { tokensContract } from './tokens.ts'
import { walletContract } from './wallet.ts'

export * from './chart-puzzle.ts'
export * from './daily-puzzle.ts'
export * from './features.ts'
export * from './oauth.ts'
export * from './sessions.ts'
export * from './tag-votes.ts'
export * from './tokens.ts'
export * from './wallet.ts'

/**
 * Routes for first-party clients. Most need a signed-in session, while the
 * daily puzzles and the Wallet card support anonymous use. They are part of the backend's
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
  chartPuzzle: chartPuzzleContract,
  tagVotes: tagVotesContract,
  wallet: walletContract,
}
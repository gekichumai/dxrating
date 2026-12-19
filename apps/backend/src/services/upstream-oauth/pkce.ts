import * as crypto from 'node:crypto'

export interface PkcePair {
  readonly codeVerifier: string
  readonly codeChallenge: string
}

/**
 * Generates an RFC 7636 PKCE `code_verifier`: 32 random bytes encoded as base64url (43 unreserved characters).
 */
export function generatePkceVerifier(byteCount = 32): string {
  return crypto.randomBytes(byteCount).toString('base64url')
}

/** Computes the RFC 7636 `S256` `code_challenge` for `codeVerifier`. */
export function pkceChallengeS256(codeVerifier: string): string {
  return crypto.createHash('sha256').update(codeVerifier, 'utf8').digest('base64url')
}

/** Generates a fresh PKCE `S256` verifier + challenge pair. */
export function generatePkcePair(): PkcePair {
  const codeVerifier = generatePkceVerifier()
  return { codeVerifier, codeChallenge: pkceChallengeS256(codeVerifier) }
}

/** Generates a cryptographically random OAuth `state` parameter (base64url). */
export function generateOAuthState(byteCount = 24): string {
  return crypto.randomBytes(byteCount).toString('base64url')
}
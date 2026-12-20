import { createKeyedRateLimit } from '../rate-limit'

/**
 * Automated checks a chart comment passes before it is stored. Chart comments are written by anyone with an account,
 * so the cheap checks (rate, duplicates, link count) run first and the OpenAI moderation endpoint, which is free, gets
 * the rest. Moderation fails open: when the key is unset or OpenAI is unreachable the comment is stored, and the report
 * and block flow (moderate-comments.ts) stays the backstop.
 */

export type CommentRejectionReason = 'rate_limited' | 'duplicate' | 'too_many_links' | 'flagged'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Comments one user may post */
export const commentRateLimit = createKeyedRateLimit([
  { limit: 5, windowMs: MINUTE },
  { limit: 30, windowMs: HOUR },
  { limit: 100, windowMs: DAY },
])

/** More links than this in one comment reads as link spam */
export const COMMENT_MAX_LINKS = 5

/** Identical comments one author may post across different charts within the duplicate window */
export const COMMENT_MAX_CROSS_CHART_REPEATS = 3

/** How far back an identical comment by the same author counts as a duplicate */
export const COMMENT_DUPLICATE_WINDOW_MS = DAY

const LINK_PATTERN = /https?:\/\/[^\s<>()[\]]+/gi

/** The http(s) addresses in a comment, bare or inside Markdown links and images */
export const commentLinks = (content: string): string[] => content.match(LINK_PATTERN) ?? []

/** Comparable form of a comment for duplicate detection: case, spacing and punctuation runs don't make it new */
export const normalizeCommentForDuplicate = (content: string): string =>
  content.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

const IMAGE_PATTERN = /!\[[^\]]*\]\((https:\/\/[^\s)]+)\)/g

/** The https image addresses a comment shows (at most 4, as CommentBody renders) */
export const commentImageAddresses = (content: string): string[] =>
  [...content.matchAll(IMAGE_PATTERN)].map((match) => match[1]).slice(0, 4)

type ModerationInput = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

interface ModerationResponse {
  results?: { flagged?: boolean; categories?: Record<string, boolean> }[]
}

export interface ModerationVerdict {
  flagged: boolean
  /** The categories OpenAI flagged, for the operator's log */
  categories: string[]
  /** False when moderation did not run (no key, timeout, error): the comment was let through unchecked */
  checked: boolean
}

/**
 * Asks OpenAI's moderation endpoint (omni-moderation-latest: text and images, free of charge) whether a comment is
 * harmful. Never throws: any failure is an unchecked pass.
 */
export const moderateCommentContent = async (
  content: string,
  apiKey: string | undefined,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5_000,
): Promise<ModerationVerdict> => {
  if (!apiKey) return { flagged: false, categories: [], checked: false }
  const input: ModerationInput[] = [
    { type: 'text', text: content },
    ...commentImageAddresses(content).map((url) => ({ type: 'image_url' as const, image_url: { url } })),
  ]
  try {
    const response = await fetchImpl('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'omni-moderation-latest', input }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return { flagged: false, categories: [], checked: false }
    const body = (await response.json()) as ModerationResponse
    const results = body.results ?? []
    const categories = [
      ...new Set(
        results.flatMap((result) =>
          Object.entries(result.categories ?? {})
            .filter(([, hit]) => hit)
            .map(([name]) => name),
        ),
      ),
    ]
    return { flagged: results.some((result) => result.flagged === true), categories, checked: true }
  } catch {
    return { flagged: false, categories: [], checked: false }
  }
}
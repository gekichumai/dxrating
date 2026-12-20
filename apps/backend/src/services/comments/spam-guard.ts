import { Marked, type Token, type Tokens } from 'marked'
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

// Parsed exactly as the web renders a comment (apps/web/src/components/comments/commentMarkdown.ts): GFM, single
// newlines as breaks, no link reference definitions. Counting with a regex disagreed with what readers see (bare
// `www.` autolinks, titled or <bracketed> image destinations, image syntax inside code)
const markdown = new Marked({ gfm: true, breaks: true, tokenizer: { def: () => undefined } })

/** Same nesting limit as the web renderer (CommentBody.tsx MAX_DEPTH) */
const COMMENT_MAX_BLOCK_DEPTH = 8

/** Same limit as the web renderer: longer comments are shown as plain text */
const COMMENT_MARKDOWN_MAX_LENGTH = 20_000

interface RenderedDestinations {
  links: string[]
  images: string[]
}

const parseAddress = (href: string): URL | null => {
  try {
    const url = new URL(href)
    return url.username || url.password ? null : url
  } catch {
    return null
  }
}

const isLinkable = (href: string) => {
  const url = parseAddress(href)
  return !!url && (url.protocol === 'https:' || url.protocol === 'http:')
}

const isShowableImage = (href: string) => parseAddress(href)?.protocol === 'https:'

/** Block tokens the web prints as their source text, so nothing inside them is a link or an image */
const SOURCE_ONLY = new Set(['table', 'html', 'code', 'codespan'])

/**
 * The link and image destinations a comment renders, as CommentBody.tsx renders them: only addresses it accepts
 * (absolute http(s), no user name or password; images https), nothing inside code or tables, and nothing inside a
 * link's label (an image or link there is shown as text)
 */
export const commentDestinations = (content: string): RenderedDestinations => {
  const found: RenderedDestinations = { links: [], images: [] }
  if (content.length > COMMENT_MARKDOWN_MAX_LENGTH) return found
  let tokens: Token[]
  try {
    tokens = markdown.lexer(content)
  } catch {
    return found
  }
  // Quotes and lists deeper than this are printed as their source by the renderer (MAX_DEPTH in CommentBody.tsx)
  const visit = (list: readonly Token[] | undefined, inLink: boolean, depth: number) => {
    if (depth > COMMENT_MAX_BLOCK_DEPTH) return
    for (const token of list ?? []) {
      if (SOURCE_ONLY.has(token.type)) continue
      if (token.type === 'link') {
        const { href } = token as Tokens.Link
        if (!inLink && isLinkable(href)) found.links.push(href)
        visit((token as Tokens.Link).tokens, true, depth)
        continue
      }
      if (token.type === 'image') {
        const { href } = token as Tokens.Image
        if (inLink) continue
        // An image the renderer can't show (http, or past the fourth) becomes a link to its address
        if (isShowableImage(href)) found.images.push(href)
        else if (isLinkable(href)) found.links.push(href)
        continue
      }
      if (token.type === 'list') {
        for (const item of (token as Tokens.List).items) visit(item.tokens, inLink, depth + 1)
        continue
      }
      visit((token as { tokens?: Token[] }).tokens, inLink, token.type === 'blockquote' ? depth + 1 : depth)
    }
  }
  visit(tokens, false, 0)
  return found
}

/** The distinct addresses a comment links to or shows */
export const commentLinks = (content: string): string[] => {
  const { links, images } = commentDestinations(content)
  return [...new Set([...links, ...images])]
}

/** Comparable form of a comment for duplicate detection: case and spacing don't make it new */
export const normalizeCommentForDuplicate = (content: string): string =>
  content.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

/** The https image addresses a comment shows (at most 4, as CommentBody renders) */
export const commentImageAddresses = (content: string): string[] => commentDestinations(content).images.slice(0, 4)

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
  const unchecked: ModerationVerdict = { flagged: false, categories: [], checked: false }
  if (!apiKey) return unchecked
  const ask = async (input: ModerationInput[]): Promise<ModerationVerdict> => {
    try {
      const response = await fetchImpl('https://api.openai.com/v1/moderations', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'omni-moderation-latest', input }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) return unchecked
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
      return unchecked
    }
  }
  const text: ModerationInput = { type: 'text', text: content }
  const images = commentImageAddresses(content).map((url) => ({ type: 'image_url' as const, image_url: { url } }))
  const verdict = await ask([text, ...images])
  // An image OpenAI can't fetch fails the whole request: the text is still worth checking on its own
  if (!verdict.checked && images.length > 0) return ask([text])
  return verdict
}
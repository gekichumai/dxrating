import { Marked, type Token } from 'marked'

/**
 * A chart comment is stored as plain text and read as Markdown. Only marked's lexer is used: CommentBody builds React
 * elements from the tokens it knows and prints the source of the rest, so nothing a comment contains is ever parsed
 * as HTML.
 */

/** Longer comments are shown as plain text, without lexing */
export const COMMENT_MARKDOWN_MAX_LENGTH = 20_000

/** Images shown per comment; the ones after are links */
export const COMMENT_MAX_IMAGES = 4

// A single newline is a line break, as it was while comments were plain text. Link reference definitions are off:
// the lexer takes a `[1]: tap` line out of the text as a definition, so a note written that way would vanish.
// Without them such a line stays a paragraph, and a comment's links are the inline `[text](address)` kind only
const markdown = new Marked({ gfm: true, breaks: true, tokenizer: { def: () => undefined } })

/** The comment's tokens, or null when it is shown as plain text (too long, or the lexer gave up on it) */
export const lexComment = (content: string): Token[] | null => {
  if (content.length > COMMENT_MARKDOWN_MAX_LENGTH) return null
  try {
    return markdown.lexer(content)
  } catch {
    // Thousands of nested quotes overflow the lexer's recursion: the text is still readable as it was typed
    return null
  }
}

const isPlainParagraph = (token: Token) =>
  token.type === 'paragraph' && (token.tokens ?? []).every((inline) => inline.type === 'text' || inline.type === 'br')

/** Whether the comment contains formatting, so it renders differently from the text as typed */
export const hasRichFormatting = (content: string): boolean =>
  (lexComment(content) ?? []).some((token) => token.type !== 'space' && !isPlainParagraph(token))

const parseUrl = (href: string): URL | null => {
  try {
    // No base: a relative or protocol-relative address is not a link a comment can make
    const url = new URL(href)
    // `https://dxrating.net@evil.example/` reads like our site but goes to evil.example: an address carrying a user
    // name or password is how such phishing links are built, and no real link in a comment needs one
    if (url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

/** Whether a link stays on DXRating itself (dxrating.net or one of its subdomains), so it needs no leaving warning */
export const isDxratingUrl = (href: string): boolean => {
  const url = parseUrl(href)
  return (
    !!url && url.protocol === 'https:' && (url.hostname === 'dxrating.net' || url.hostname.endsWith('.dxrating.net'))
  )
}

/** The address of a link a comment may carry: an absolute http(s) URL, else null */
export const commentLinkUrl = (href: string): string | null => {
  const url = parseUrl(href)
  return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url.href : null
}

/** The address of an image a comment may show: an absolute https URL (the CSP allows no other), else null */
export const commentImageUrl = (href: string): URL | null => {
  const url = parseUrl(href)
  return url && url.protocol === 'https:' ? url : null
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }

/**
 * Undoes the HTML escaping marked applies to the text of a code span and an image's alternative text (its tokens are
 * meant for an HTML renderer; here they become React text nodes, which need none).
 */
export const unescapeTokenText = (text: string): string =>
  text.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity])
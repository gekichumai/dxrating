import { describe, expect, it } from 'vite-plus/test'
import {
  COMMENT_MARKDOWN_MAX_LENGTH,
  commentImageUrl,
  commentLinkUrl,
  hasRichFormatting,
  isDxratingUrl,
  lexComment,
} from './commentMarkdown'

describe('hasRichFormatting', () => {
  it.each([
    'The second half is all about stamina.',
    'The second half is all about stamina.\nKeep your hands low for the slides.',
    'First paragraph.\n\nSecond paragraph.',
    'a < b && c, 5 * 3 = 15',
    '',
  ])('is false for plain text: %j', (content) => {
    expect(hasRichFormatting(content)).toBe(false)
  })

  it.each([
    '**Watch out** for the trill',
    'the *trill* at measure 42',
    'keep `1-8-1-8` loose',
    '- start on the left hand',
    '1. tap\n2. slide',
    '> is the ending really 14.2?',
    '[hand-cam](https://example.com/handcam)',
    'see https://example.com/handcam',
    '![crossover](https://images.example/chart-pattern.png)',
    '```\n1 3 5 7\n```',
    '# Tips',
    'not \\*emphasis\\*',
    '<b>bold</b>',
  ])('is true for formatting: %j', (content) => {
    expect(hasRichFormatting(content)).toBe(true)
  })

  it('is false for a comment over the length that is read as Markdown', () => {
    const content = '**bold** '.repeat(COMMENT_MARKDOWN_MAX_LENGTH / 9 + 1)

    expect(lexComment(content)).toBeNull()
    expect(hasRichFormatting(content)).toBe(false)
  })
})

describe('commentLinkUrl', () => {
  it.each(['https://example.com/handcam', 'http://example.com/handcam?t=42'])('keeps %s', (href) => {
    expect(commentLinkUrl(href)).toBe(href)
  })

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'mailto:mika@example.com',
    '/rating',
    '//example.com/handcam',
    'example.com/handcam',
    '',
    // A user name or password before the host: the address reads as dxrating.net but goes to evil.example
    'https://dxrating.net@evil.example/login',
    'https://dxrating.net:password@evil.example/',
    'http://user@example.com/',
  ])('refuses %j', (href) => {
    expect(commentLinkUrl(href)).toBeNull()
  })
})

describe('commentImageUrl', () => {
  it('keeps an https address', () => {
    expect(commentImageUrl('https://images.example/chart-pattern.png')?.host).toBe('images.example')
  })

  it.each([
    'http://images.example/chart-pattern.png',
    'data:image/png;base64,iVBORw0KGgo=',
    'blob:https://dxrating.net/3f1c',
    '/favicon.png',
    '//images.example/chart-pattern.png',
    'https://dxrating.net@images.example/chart-pattern.png',
  ])('refuses %j', (href) => {
    expect(commentImageUrl(href)).toBeNull()
  })
})

describe('isDxratingUrl', () => {
  it.each(['https://dxrating.net/rating', 'https://shama.dxrating.net/x.png'])('treats %s as DXRating', (href) => {
    expect(isDxratingUrl(href)).toBe(true)
  })

  it.each([
    'https://dxrating.net.evil.example/',
    'https://evildxrating.net/',
    'http://dxrating.net/',
    'https://dxrating.net@evil.example/',
  ])('treats %s as leaving the site', (href) => {
    expect(isDxratingUrl(href)).toBe(false)
  })
})
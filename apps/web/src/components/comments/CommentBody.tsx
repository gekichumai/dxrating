import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material'
import clsx from 'clsx'
import type { Token, Tokens } from 'marked'
import { createElement, type FC, Fragment, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import MdiImageOutline from '~icons/mdi/image-outline'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { usePersisted } from '@/utils/persisted'
import { commentImagesPreference } from './commentImages'
import {
  COMMENT_MAX_IMAGES,
  commentImageUrl,
  commentLinkUrl,
  isDxratingUrl,
  lexComment,
  unescapeTokenText,
} from './commentMarkdown'

// A comment's links are someone else's: no ranking credit, no opener, no referrer
const LINK_REL = 'nofollow ugc noopener noreferrer'

/** Quotes and lists nested deeper than this show as their source */
const MAX_DEPTH = 8

interface RenderState {
  /** Images rendered so far in this comment */
  images: number
  /** How often each image address has come up so far in this comment */
  addresses: Map<string, number>
}

/** Children go in as arguments, not as an array: the tokens of a comment have no identity to key them by */
const element = (type: string, className: string | undefined, children: ReactNode[]) =>
  createElement(type, className ? { className } : null, ...children)

/** A comment taller than this is cut off behind "Show more" */
const COLLAPSED_MAX_HEIGHT_PX = 480

/**
 * A link in a comment. Its label is written by the commenter and may name another address than the one it opens, so a
 * link that leaves DXRating first says where it really goes (the host as the browser parsed it, in punycode for a
 * look-alike domain) and opens only when the reader confirms.
 */
const CommentLink: FC<{ href: string; className?: string; children?: ReactNode }> = ({ href, className, children }) => {
  const locale = useLocale()
  const [confirming, setConfirming] = useState(false)
  const host = useMemo(() => new URL(href).host, [href])

  if (isDxratingUrl(href)) {
    return (
      <a className={className ?? 'link'} href={href} target="_blank" rel={LINK_REL}>
        {children}
      </a>
    )
  }

  // No href: the browser's own "open in new tab", long press or drag would otherwise follow the address without the
  // warning. It is a button that reads as a link, with the address in its tooltip
  return (
    <>
      <button
        type="button"
        className={clsx(
          className ?? 'link',
          'cursor-pointer appearance-none border-0 bg-transparent p-0 text-left font-[inherit] text-[length:inherit]',
        )}
        title={href}
        onClick={() => setConfirming(true)}
        // A middle click asks too, instead of doing nothing
        onAuxClick={(event) => {
          if (event.button === 1) setConfirming(true)
        }}
      >
        {children}
      </button>
      <Dialog open={confirming} onClose={() => setConfirming(false)}>
        <DialogTitle>{m.sheet_comments_link_leaveTitle({}, { locale })}</DialogTitle>
        <DialogContent>
          <DialogContentText>{m.sheet_comments_link_leaveBody({ host }, { locale })}</DialogContentText>
          <DialogContentText className="!mt-2 break-all font-mono !text-sm">{href}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={() => setConfirming(false)}>
            {m.sheet_comments_link_cancel({}, { locale })}
          </Button>
          <Button
            variant="contained"
            onClick={() => {
              setConfirming(false)
              window.open(href, '_blank', 'noopener,noreferrer')
            }}
          >
            {m.sheet_comments_link_continue({}, { locale })}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}

/**
 * An image in a comment. It is not requested until the reader asks for it (or has chosen to always show them in this
 * browser): a remote image tells its host the reader's IP address, and comments are written by anyone.
 */
const CommentImage: FC<{ src: string; host: string; alt: string }> = ({ src, host, alt }) => {
  const locale = useLocale()
  const [preference, setPreference] = usePersisted(commentImagesPreference)
  const [shown, setShown] = useState(false)
  const [failed, setFailed] = useState(false)
  const always = preference === 'always'

  if (failed) {
    return (
      // Inline, not a flex row: a flex item cannot shrink below a long address, which would widen the page
      <span>
        <CommentLink href={src}>{alt || src}</CommentLink>
        {/* With every image on the page failing, this is the only place left to stop loading them unasked */}
        {always && (
          <Button size="small" color="inherit" className="!ml-2" onClick={() => commentImagesPreference.remove()}>
            {m.sheet_comments_image_askFirst({}, { locale })}
          </Button>
        )}
      </span>
    )
  }

  if (!always && !shown) {
    return (
      <span className="my-1 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[var(--radius-md)] border border-solid border-black/10 bg-black/4 px-3 py-1.5 text-sm">
        <MdiImageOutline aria-hidden="true" className="h-4 w-4 shrink-0 text-fg-2" />
        {/* Takes a line of its own where there is room for one, and shrinks inside a narrow quote or list */}
        <span className="min-w-0 flex-[1_1_8rem] text-fg-2 [overflow-wrap:anywhere]">
          {m.sheet_comments_image_from({ host }, { locale })}
        </span>
        <Button size="small" variant="outlined" onClick={() => setShown(true)}>
          {m.sheet_comments_image_show({}, { locale })}
        </Button>
        <Button size="small" onClick={() => setPreference('always')}>
          {m.sheet_comments_image_alwaysShow({}, { locale })}
        </Button>
      </span>
    )
  }

  return (
    <span className="my-1 flex flex-col items-start gap-1">
      <CommentLink className="inline-flex max-w-full" href={src}>
        <img
          className="block max-h-80 max-w-full rounded-[var(--radius-md)] object-contain"
          src={src}
          alt={alt || m.sheet_comments_image_fallbackAlt({}, { locale })}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          // Dragging the image or its context menu ("open image in new tab") would take its address past the warning
          draggable={false}
          onContextMenu={(event) => event.preventDefault()}
          onError={() => setFailed(true)}
        />
      </CommentLink>
      <span className="flex flex-wrap items-center gap-x-2 text-xs text-fg-2">
        <span className="break-all">{host}</span>
        <Button
          size="small"
          color="inherit"
          onClick={() => {
            if (always) commentImagesPreference.remove()
            setShown(false)
          }}
        >
          {always ? m.sheet_comments_image_askFirst({}, { locale }) : m.sheet_comments_image_hide({}, { locale })}
        </Button>
      </span>
    </span>
  )
}

const renderInline = (tokens: Token[] | undefined, state: RenderState, inLink = false): ReactNode[] =>
  (tokens ?? []).map((token) => renderInlineToken(token, state, inLink))

const renderInlineToken = (token: Token, state: RenderState, inLink: boolean): ReactNode => {
  switch (token.type) {
    case 'text':
      // marked's `text` is HTML-escaped; `raw` is what was typed
      return token.raw
    case 'escape':
      // `\*`: the character after the backslash
      return token.raw.slice(1)
    case 'strong':
      return element('strong', 'font-semibold', renderInline(token.tokens, state, inLink))
    case 'em':
      // The site's typeface has no italic face and font-synthesis is off page-wide (index.css): without the slant
      // synthesized here, emphasis would look like the text around it
      return element('em', '[font-synthesis:style]', renderInline(token.tokens, state, inLink))
    case 'del':
      return element('del', undefined, renderInline(token.tokens, state, inLink))
    case 'codespan':
      return (
        <code className="rounded-[var(--radius-xs)] bg-black/6 px-1 py-0.5 font-mono text-[0.9em]">
          {unescapeTokenText((token as Tokens.Codespan).text)}
        </code>
      )
    case 'br':
      return <br />
    case 'link': {
      const link = token as Tokens.Link
      // A link inside another link's label (`[<https://a.example>](https://b.example)`) is its text: controls must
      // not nest, or one click would open two warnings
      if (inLink)
        return link.raw.startsWith('[') ? renderInline(link.tokens, state, true) : link.raw.replace(/^<|>$/g, '')
      const href = commentLinkUrl(link.href)
      if (!href) return link.raw
      // A bare or <bracketed> address has no label of its own, and its text token is HTML-escaped: show the source
      const children = link.raw.startsWith('[')
        ? renderInline(link.tokens, state, true)
        : [link.raw.replace(/^<|>$/g, '')]
      return createElement(CommentLink, { href }, ...children)
    }
    case 'image': {
      const image = token as Tokens.Image
      const alt = unescapeTokenText(image.text)
      // Inside a link's label its controls would nest in the anchor: the label keeps the description
      if (inLink) return alt || image.href
      const url = commentImageUrl(image.href)
      if (url && state.images < COMMENT_MAX_IMAGES) {
        state.images += 1
        // Keyed by its address: in the draft preview an edit changes the address in place, and the reader's "show"
        // (or a load failure) belongs to the image they saw, not to whatever now stands at that position. The same
        // address twice in a comment gets a key each
        const occurrence = state.addresses.get(url.href) ?? 0
        state.addresses.set(url.href, occurrence + 1)
        return <CommentImage key={`${occurrence}:${url.href}`} src={url.href} host={url.host} alt={alt} />
      }
      const href = commentLinkUrl(image.href)
      return href ? <CommentLink href={href}>{alt || href}</CommentLink> : image.raw
    }
    default:
      // Inline HTML and anything this renderer does not know: as typed
      return token.raw
  }
}

const source = (token: Token) => <p className="m-0 whitespace-pre-wrap">{token.raw.replace(/\n+$/, '')}</p>

const renderBlocks = (tokens: Token[] | undefined, state: RenderState, depth: number): ReactNode[] =>
  (tokens ?? []).map((token) => renderBlock(token, state, depth)).filter((node) => node !== null)

const renderBlock = (token: Token, state: RenderState, depth: number): ReactNode => {
  if (depth > MAX_DEPTH) return source(token)
  switch (token.type) {
    case 'space':
      return null
    case 'paragraph':
      return element('p', 'm-0', renderInline(token.tokens, state))
    case 'text': {
      // The text of a tight list item
      const { tokens } = token as Tokens.Text
      return tokens ? createElement(Fragment, null, ...renderInline(tokens, state)) : token.raw
    }
    case 'heading':
      // Not an h1-h6 and no larger than the text around it: a comment must not add to the page's heading outline or
      // shout over the page
      return element('p', 'm-0 text-[1em] font-semibold', renderInline(token.tokens, state))
    case 'code':
      return (
        <pre className="m-0 max-h-64 max-w-full overflow-auto rounded-[var(--radius-md)] bg-black/6 px-3 py-2 font-mono text-[0.9em] leading-snug">
          <code>{(token as Tokens.Code).text}</code>
        </pre>
      )
    case 'blockquote':
      return element(
        'blockquote',
        'm-0 flex flex-col gap-2 border-0 border-l-2 border-solid border-black/20 pl-3 text-fg-2',
        renderBlocks(token.tokens, state, depth + 1),
      )
    case 'list': {
      const list = token as Tokens.List
      const start = list.ordered && typeof list.start === 'number' && list.start !== 1 ? list.start : undefined
      return createElement(
        list.ordered ? 'ol' : 'ul',
        { className: clsx('m-0 pl-5', list.ordered ? 'list-decimal' : 'list-disc'), start },
        ...list.items.map((item) =>
          element('li', '[&>*+*]:mt-1', [
            // The lexer takes a task item's box out of its text
            item.task ? (item.checked ? '[x] ' : '[ ] ') : null,
            ...renderBlocks(item.tokens, state, depth + 1),
          ]),
        ),
      )
    }
    case 'hr':
      return <hr className="m-0 w-full border-0 border-t border-solid border-black/15" />
    default:
      // Raw HTML, tables and anything this renderer does not know: as typed
      return source(token)
  }
}

const renderComment = (content: string): ReactNode[] => {
  const tokens = lexComment(content)
  if (tokens) {
    try {
      const blocks = renderBlocks(tokens, { images: 0, addresses: new Map() }, 0)
      // Text the lexer consumed without a token to show for it must not leave the comment blank
      if (blocks.length > 0 || !content.trim()) return blocks
    } catch {
      // Falls through to the text as typed
    }
  }
  return [element('p', 'm-0 whitespace-pre-wrap', [content])]
}

/**
 * The text of a chart comment, read as Markdown: emphasis, code, quotes, lists, links and images. It is built as React
 * elements from the lexer's tokens (commentMarkdown.ts), never from an HTML string, so markup typed in a comment shows
 * as text.
 */
export const CommentBody: FC<{ content: string; className?: string }> = ({ content, className }) => {
  const locale = useLocale()
  const blocks = useMemo(() => renderComment(content), [content])
  const ref = useRef<HTMLDivElement>(null)
  const [overflows, setOverflows] = useState(false)
  const [expanded, setExpanded] = useState(false)

  // A comment can be 20,000 characters of line breaks, a stack of images or a long code block: past a sane height it
  // is cut off until the reader asks for the rest. The content is measured in an inner wrapper that the cap never
  // squeezes, so capping can't change the measurement (which would toggle the cap every frame)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => setOverflows(node.offsetHeight > COLLAPSED_MAX_HEIGHT_PX + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [blocks])

  const collapsed = overflows && !expanded
  return (
    <div className={clsx('flex min-w-0 flex-col gap-1', className)}>
      <div
        className={clsx(
          'min-w-0',
          collapsed && 'overflow-hidden [mask-image:linear-gradient(to_bottom,black_calc(100%-3rem),transparent)]',
        )}
        style={collapsed ? { maxHeight: COLLAPSED_MAX_HEIGHT_PX } : undefined}
        // Tabbing to a link below the cut opens the comment, instead of scrolling it inside the cap
        onFocus={
          collapsed
            ? (event) => {
                const target = event.target
                setExpanded(true)
                // Once the cap is gone, bring the focused control into view: it may sit far below the old cut
                requestAnimationFrame(() => target.scrollIntoView?.({ block: 'nearest' }))
              }
            : undefined
        }
      >
        {createElement(
          'div',
          // `anywhere`, not `break-word`: a long address must also count as breakable when a quote or list sizes its
          // content, or it sets the width of the whole page
          { ref, className: 'flex min-w-0 flex-col gap-2 [overflow-wrap:anywhere]' },
          // Children go in as arguments: the tokens of a comment have no identity to key them by
          ...blocks,
        )}
      </div>
      {overflows && (
        <Button size="small" color="inherit" className="!self-start" onClick={() => setExpanded((value) => !value)}>
          {expanded ? m.sheet_comments_showLess({}, { locale }) : m.sheet_comments_showMore({}, { locale })}
        </Button>
      )}
    </div>
  )
}
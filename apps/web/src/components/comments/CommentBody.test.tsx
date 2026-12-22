import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { CommentBody } from './CommentBody'
import { CommentDraftPreview } from './CommentDraftPreview'
import { COMMENT_IMAGES_STORAGE_KEY } from './commentImages'
import { COMMENT_MARKDOWN_MAX_LENGTH } from './commentMarkdown'

const IMAGE = 'https://images.example/chart-pattern.png'

const renderBody = (content: string) => render(<CommentBody content={content} />).container

beforeEach(() => {
  window.localStorage.clear()
})

describe('CommentBody formatting', () => {
  it('keeps a single newline as a line break inside one paragraph', () => {
    const body = renderBody('The second half is all about stamina.\nKeep your hands low for the slides.')

    expect(body.querySelectorAll('p')).toHaveLength(1)
    expect(body.querySelectorAll('br')).toHaveLength(1)
    expect(body.textContent).toBe('The second half is all about stamina.Keep your hands low for the slides.')
  })

  it('renders emphasis, strikethrough and inline code as elements', () => {
    const body = renderBody('**Watch out** for the *trill*, ~~not the slide~~, keep `1-8-1-8` loose')

    expect(body.querySelector('strong')?.textContent).toBe('Watch out')
    expect(body.querySelector('em')?.textContent).toBe('trill')
    expect(body.querySelector('del')?.textContent).toBe('not the slide')
    expect(body.querySelector('code')?.textContent).toBe('1-8-1-8')
  })

  it('renders lists, with the number an ordered list starts at', () => {
    const body = renderBody('- left hand first\n- then cross over\n\n3. tap\n4. slide')

    expect([...body.querySelectorAll('ul > li')].map((item) => item.textContent)).toEqual([
      'left hand first',
      'then cross over',
    ])
    expect(body.querySelector('ol')?.getAttribute('start')).toBe('3')
    expect([...body.querySelectorAll('ol > li')].map((item) => item.textContent)).toEqual(['tap', 'slide'])
  })

  it('renders a quote and a code block with its text as typed', () => {
    const body = renderBody('> is the ending really 14.2?\n\n```\n1 3 5 7\n2 < 4 && "6" 8\n```')

    expect(body.querySelector('blockquote')?.textContent).toBe('is the ending really 14.2?')
    expect(body.querySelector('pre > code')?.textContent).toBe('1 3 5 7\n2 < 4 && "6" 8')
  })

  it('renders a heading as a bold paragraph, not as a heading element', () => {
    const body = renderBody('# Tips for the ending')

    expect(body.querySelector('h1, h2, h3, h4, h5, h6')).toBeNull()
    expect(body.querySelector('p')?.textContent).toBe('Tips for the ending')
  })

  it('opens an http(s) link in a new tab without opener, referrer or ranking credit', () => {
    renderBody('[hand-cam reference](https://example.com/handcam?t=42&v=2) and https://example.com/chart?a=1&b=2')

    const labelled = screen.getByRole('button', { name: 'hand-cam reference' })
    expect(labelled.getAttribute('title')).toBe('https://example.com/handcam?t=42&v=2')
    const bare = screen.getByRole('button', { name: 'https://example.com/chart?a=1&b=2' })
    expect(bare.getAttribute('title')).toBe('https://example.com/chart?a=1&b=2')
  })
})

describe('CommentBody external links', () => {
  it('asks before opening a link that leaves DXRating, naming the real host', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    renderBody('[https://dxrating.net/rating](https://evil.example/login)')

    const link = screen.getByRole('button', { name: 'https://dxrating.net/rating' })
    // No native address to follow without the warning (context menu, long press, drag)
    expect(link.getAttribute('href')).toBeNull()
    expect(link.getAttribute('title')).toBe('https://evil.example/login')
    fireEvent.click(link)

    expect(screen.getByRole('dialog').textContent).toContain('evil.example')
    expect(open).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open link' }))
    expect(open).toHaveBeenCalledWith('https://evil.example/login', '_blank', 'noopener,noreferrer')
    open.mockRestore()
  })

  it('asks once for a link nested in another link label', () => {
    renderBody('[<https://label.example>](https://destination.example/)')

    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'https://label.example' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByRole('dialog').textContent).toContain('destination.example')
  })

  it('asks on a middle click too', () => {
    renderBody('[elsewhere](https://evil.example/)')

    fireEvent(
      screen.getByRole('button', { name: 'elsewhere' }),
      new MouseEvent('auxclick', { bubbles: true, button: 1 }),
    )
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('opens a link to DXRating itself without asking', () => {
    renderBody('[my rating](https://dxrating.net/rating)')

    expect(fireEvent.click(screen.getByRole('link', { name: 'my rating' }))).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('prints a link with a user name before the host as text', () => {
    const body = renderBody('[dxrating](https://dxrating.net@evil.example/)')

    expect(body.querySelector('a')).toBeNull()
    expect(body.textContent).toBe('[dxrating](https://dxrating.net@evil.example/)')
  })
})

describe('CommentBody height', () => {
  it('cuts a very tall comment off behind Show more and expands it', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(5000)
    const body = renderBody('line\n'.repeat(400))

    const content = body.firstElementChild?.firstElementChild as HTMLElement
    expect(content.style.maxHeight).toBe('480px')
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(content.style.maxHeight).toBe('')
    expect(screen.getByRole('button', { name: 'Show less' })).toBeTruthy()
    height.mockRestore()
  })

  it('opens a cut-off comment when focus moves into it', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(5000)
    const body = renderBody(`${'line\n'.repeat(400)}[deep](https://dxrating.net/rating)`)

    const content = body.firstElementChild?.firstElementChild as HTMLElement
    fireEvent.focus(screen.getByRole('link', { name: 'deep' }))
    expect(content.style.maxHeight).toBe('')
    height.mockRestore()
  })

  it('shows a short comment whole, with no Show more', () => {
    renderBody('Short and sweet.')

    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })
})

describe('CommentBody shows what it does not render as typed', () => {
  it.each(['a < b && c', 'AT&amp;T', 'she said "quotes" and \'more\'', '5 > 3 & 2 < 4'])(
    'prints %j character for character',
    (content) => {
      expect(renderBody(content).textContent).toBe(content)
    },
  )

  it('prints inline code with <, & and quotes as typed', () => {
    expect(renderBody('`a < b && "c"`').querySelector('code')?.textContent).toBe('a < b && "c"')
  })

  it('prints raw HTML as text and creates no element from it', () => {
    const body = renderBody('<script>alert(1)</script><b>x</b> testing\n\nhi <img src=x onerror=alert(1)> <i>there</i>')

    expect(body.querySelector('script, b, i, img')).toBeNull()
    expect(body.textContent).toBe(
      '<script>alert(1)</script><b>x</b> testinghi <img src=x onerror=alert(1)> <i>there</i>',
    )
  })

  it.each([
    '[click me](javascript:alert(1))',
    '[click me](data:text/html,<script>alert(1)</script>)',
    '[rating](/rating)',
    '[elsewhere](//example.com/handcam)',
  ])('prints the link %j as text, with no anchor', (content) => {
    const body = renderBody(content)

    expect(body.querySelector('a')).toBeNull()
    expect(body.textContent).toBe(content)
  })

  it('prints lines shaped like link reference definitions, which the lexer would otherwise take out', () => {
    const body = renderBody('[1]: tap\n[2]: slide')

    expect(body.textContent).toBe('[1]: tap[2]: slide')
    expect(body.querySelector('br')).not.toBeNull()
    expect(body.querySelector('a')).toBeNull()
  })

  it('prints a table as its source', () => {
    const table = '| hand | lane |\n|---|---|\n| left | 1 |'
    const body = renderBody(table)

    expect(body.querySelector('table')).toBeNull()
    expect(body.textContent).toBe(table)
  })

  it('prints a comment over the Markdown length limit as plain text', () => {
    const content = '**stamina** '.repeat(COMMENT_MARKDOWN_MAX_LENGTH / 12 + 1)
    const body = renderBody(content)

    expect(body.querySelector('strong')).toBeNull()
    expect(body.textContent).toBe(content)
  })
})

describe('CommentBody images', () => {
  it('renders no img element until the reader presses Show image', () => {
    const body = renderBody(`The crossover I mean:\n\n![crossover at measure 57](${IMAGE})`)

    expect(body.querySelector('img')).toBeNull()
    expect(body.textContent).toContain('Image from images.example')

    fireEvent.click(screen.getByRole('button', { name: 'Show image' }))

    const image = screen.getByRole('img', { name: 'crossover at measure 57' })
    expect(image.getAttribute('src')).toBe(IMAGE)
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(image.getAttribute('loading')).toBe('lazy')
    // Opening the full image goes through the leaving warning like any other external link
    expect(image.closest('a')).toBeNull()
    expect(image.getAttribute('draggable')).toBe('false')
    expect(image.closest('button')?.getAttribute('title')).toBe(IMAGE)
  })

  it('hides a shown image again', () => {
    const body = renderBody(`![crossover at measure 57](${IMAGE})`)
    fireEvent.click(screen.getByRole('button', { name: 'Show image' }))

    fireEvent.click(screen.getByRole('button', { name: 'Hide image' }))

    expect(body.querySelector('img')).toBeNull()
    expect(screen.getByRole('button', { name: 'Show image' })).toBeTruthy()
  })

  it('stores Always show images and shows the images of every comment on the page', () => {
    const { container } = render(
      <>
        <CommentBody content={`![crossover at measure 57](${IMAGE})`} />
        <CommentBody content="![ending stream](https://images.example/ending-stream.png)" />
      </>,
    )

    fireEvent.click(screen.getAllByRole('button', { name: 'Always show images' })[0])

    expect(window.localStorage.getItem(COMMENT_IMAGES_STORAGE_KEY)).toBe('always')
    expect([...container.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([
      IMAGE,
      'https://images.example/ending-stream.png',
    ])
  })

  it('goes back to asking when Ask before showing images is pressed', () => {
    window.localStorage.setItem(COMMENT_IMAGES_STORAGE_KEY, 'always')
    const body = renderBody(`![crossover at measure 57](${IMAGE})`)
    expect(body.querySelectorAll('img')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Ask before showing images' }))

    expect(window.localStorage.getItem(COMMENT_IMAGES_STORAGE_KEY)).toBeNull()
    expect(body.querySelector('img')).toBeNull()
  })

  it('renders the fifth image of a comment as a link', () => {
    window.localStorage.setItem(COMMENT_IMAGES_STORAGE_KEY, 'always')
    const body = renderBody(
      [1, 2, 3, 4, 5].map((n) => `![pattern ${n}](https://images.example/pattern-${n}.png)`).join('\n\n'),
    )

    expect(body.querySelectorAll('img')).toHaveLength(4)
    const fifth = screen.getByRole('button', { name: 'pattern 5' })
    expect(fifth.getAttribute('title')).toBe('https://images.example/pattern-5.png')
    expect(fifth.querySelector('img')).toBeNull()
  })

  it('renders an http image as a link and an image with any other address as text', () => {
    window.localStorage.setItem(COMMENT_IMAGES_STORAGE_KEY, 'always')
    const body = renderBody(
      '![old host](http://images.example/chart-pattern.png)\n\n![inline](data:image/png;base64,iVBORw0KGgo=)',
    )

    expect(body.querySelector('img')).toBeNull()
    expect(screen.getByRole('button', { name: 'old host' }).getAttribute('title')).toBe(
      'http://images.example/chart-pattern.png',
    )
    expect(body.textContent).toContain('![inline](data:image/png;base64,iVBORw0KGgo=)')
  })

  it('falls back to a link when the image fails to load', () => {
    window.localStorage.setItem(COMMENT_IMAGES_STORAGE_KEY, 'always')
    const body = renderBody(`![crossover at measure 57](${IMAGE})`)

    fireEvent.error(screen.getByRole('img', { name: 'crossover at measure 57' }))

    expect(body.querySelector('img')).toBeNull()
    expect(screen.getByRole('button', { name: 'crossover at measure 57' }).getAttribute('title')).toBe(IMAGE)
  })

  it('keeps Ask before showing images within reach when an image fails under Always show images', () => {
    window.localStorage.setItem(COMMENT_IMAGES_STORAGE_KEY, 'always')
    renderBody(`![crossover at measure 57](${IMAGE})`)
    fireEvent.error(screen.getByRole('img', { name: 'crossover at measure 57' }))

    fireEvent.click(screen.getByRole('button', { name: 'Ask before showing images' }))

    expect(window.localStorage.getItem(COMMENT_IMAGES_STORAGE_KEY)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ask before showing images' })).toBeNull()
  })

  it('keeps an image in a link label as its description, with no image control inside the anchor', () => {
    const body = renderBody(`[![crossover at measure 57](${IMAGE})](https://example.com/handcam)`)

    // The only control is the link itself: no image controls nested in it
    expect(body.querySelector('img')).toBeNull()
    expect(body.querySelectorAll('button')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'crossover at measure 57' }).getAttribute('title')).toBe(
      'https://example.com/handcam',
    )
  })
})

describe('CommentDraftPreview', () => {
  it('shows the formatting hint alone for a plain draft', () => {
    const { container } = render(<CommentDraftPreview draft="The second half is all about stamina." />)

    expect(container.textContent).toContain('Markdown works here')
    expect(container.querySelector('[data-attr="comment-preview"]')).toBeNull()
  })

  const OTHER_IMAGE = 'https://tracker.example/pixel.png'

  it('asks again when the address of a shown image is edited in the draft', () => {
    const view = render(<CommentDraftPreview draft={`![crossover](${IMAGE})`} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show image' }))
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(IMAGE)

    view.rerender(<CommentDraftPreview draft={`![crossover](${OTHER_IMAGE})`} />)

    expect(view.container.querySelector('img')).toBeNull()
    expect(view.container.textContent).toContain('Image from tracker.example')
  })

  it('asks again for both when two images with one address are edited to different ones', () => {
    const view = render(<CommentDraftPreview draft={`![left](${IMAGE}) ![right](${IMAGE})`} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Show image' })[0])
    expect(view.container.querySelectorAll('img')).toHaveLength(1)

    view.rerender(
      <CommentDraftPreview draft={`![left](${OTHER_IMAGE}) ![right](https://images.example/another-pattern.png)`} />,
    )

    expect(view.container.querySelector('img')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Show image' })).toHaveLength(2)
  })

  it('offers an edited address to show even though the address before it failed to load', () => {
    const view = render(<CommentDraftPreview draft={`![crossover](${IMAGE})`} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show image' }))
    fireEvent.error(screen.getByRole('img', { name: 'crossover' }))
    expect(screen.queryByRole('button', { name: 'Show image' })).toBeNull()

    view.rerender(<CommentDraftPreview draft={`![crossover](${OTHER_IMAGE})`} />)

    expect(screen.getByRole('button', { name: 'Show image' })).toBeTruthy()
  })

  it('previews a draft that uses formatting', () => {
    const { container } = render(<CommentDraftPreview draft="**Watch out** for the trill" />)

    const preview = container.querySelector('[data-attr="comment-preview"]')
    expect(preview?.textContent).toContain('Preview')
    expect(preview?.querySelector('strong')?.textContent).toBe('Watch out')
  })
})
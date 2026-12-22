import { describe, expect, it, vi } from 'vite-plus/test'
import { commentImageAddresses, commentLinks, moderateCommentContent, normalizeCommentForDuplicate } from './spam-guard'

const reply = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

describe('comment spam guard', () => {
  it('counts the links a reader sees: bare, www, Markdown and images, once per address, none inside code', () => {
    expect(
      commentLinks(
        'see https://a.example/x and www.b.example [https://a.example/x](https://a.example/x) ![c](<https://c.example/z.png> "t") `![d](https://d.example/e.png)`',
      ),
    ).toEqual(['https://a.example/x', 'http://www.b.example', 'https://c.example/z.png'])
  })

  it('ignores images and links inside a link label, refused addresses and code', () => {
    const content = [
      '[![a](https://img.example/a.png) ![b](https://img.example/b.png)](https://dest.example/)',
      '[x](#frag) [y](mailto:a@example.com) [z](https://user@evil.example/)',
      '| t |\n|---|\n| https://table.example/ |',
      '![shown](https://img.example/c.png)',
    ].join('\n\n')
    expect(commentLinks(content)).toEqual(['https://dest.example/', 'https://img.example/c.png'])
    expect(commentImageAddresses(content)).toEqual(['https://img.example/c.png'])
  })

  it('skips images in quotes nested deeper than the renderer interprets', () => {
    const deep = `${'> '.repeat(10)}![deep](https://img.example/deep.png)`
    expect(commentImageAddresses(`${deep}\n\n![shown](https://img.example/shown.png)`)).toEqual([
      'https://img.example/shown.png',
    ])
  })

  it('treats spacing and case changes as the same comment', () => {
    expect(normalizeCommentForDuplicate('  Buy  NOW\n\nat x ')).toBe(normalizeCommentForDuplicate('buy now at x'))
  })

  it('collects at most four https image addresses', () => {
    const content = Array.from({ length: 6 }, (_, index) => `![i](https://img.example/${index}.png)`).join(' ')
    expect(commentImageAddresses(content)).toHaveLength(4)
    expect(commentImageAddresses('![x](http://img.example/a.png)')).toEqual([])
    expect(commentImageAddresses('![x](https://img.example/a(1).png "title")')).toEqual([
      'https://img.example/a(1).png',
    ])
  })

  it('passes unchecked without a key and never calls OpenAI', async () => {
    const fetchImpl = reply({})
    expect(await moderateCommentContent('hi', undefined, fetchImpl)).toEqual({
      flagged: false,
      categories: [],
      checked: false,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('reports flagged categories, sending images along with the text', async () => {
    const fetchImpl = reply({ results: [{ flagged: true, categories: { harassment: true, violence: false } }] })
    const verdict = await moderateCommentContent('text ![a](https://img.example/a.png)', 'key', fetchImpl)
    expect(verdict).toEqual({ flagged: true, categories: ['harassment'], checked: true })
    const body = JSON.parse(
      (fetchImpl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0][1].body as string,
    )
    expect(body.model).toBe('omni-moderation-latest')
    expect(body.input).toHaveLength(2)
  })

  it('checks the text alone when the request with images fails', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 400 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ results: [{ flagged: true, categories: { hate: true } }] }), { status: 200 }),
      ) as unknown as typeof fetch
    const verdict = await moderateCommentContent('bad ![a](https://img.example/a.png)', 'key', fetchImpl)
    expect(verdict).toEqual({ flagged: true, categories: ['hate'], checked: true })
  })

  it('fails open on an error status or a network failure', async () => {
    expect((await moderateCommentContent('hi', 'key', reply({}, 500))).checked).toBe(false)
    const failing = vi.fn(async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    expect(await moderateCommentContent('hi', 'key', failing)).toEqual({
      flagged: false,
      categories: [],
      checked: false,
    })
  })
})
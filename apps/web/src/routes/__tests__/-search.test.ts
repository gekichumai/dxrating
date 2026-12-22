import { isRedirect } from '@tanstack/react-router'
import { describe, expect, it } from 'vite-plus/test'
import { Route } from '../search'

const redirectFromSearch = (searchStr = '', hash = '', publicPath = '/search') => {
  try {
    Route.options.beforeLoad?.({ location: { searchStr, hash, publicHref: publicPath + searchStr } } as never)
  } catch (error) {
    expect(isRedirect(error)).toBe(true)
    return error as Response & { options: { href: string; statusCode?: number } }
  }

  throw new Error('Expected the /search route to redirect')
}

describe('/search route', () => {
  it('runs during SSR so the server redirects instead of rendering an empty outlet', () => {
    expect(Route.options.ssr).not.toBe(false)
  })

  // Parsed TanStack locations carry the hash without its leading `#`.
  it('permanently redirects to the home page, keeping the query and hash', () => {
    const redirect = redirectFromSearch('?q=pandora&locale=ja', 'songs')

    expect(redirect.options.href).toBe('/?q=pandora&locale=ja#songs')
    expect(redirect.options.statusCode).toBe(301)
    expect(redirect.headers.get('Location')).toBe('/?q=pandora&locale=ja#songs')
  })

  it('keeps the language of the public URL: /ja/search → /ja', () => {
    expect(redirectFromSearch('?q=Test', '', '/ja/search').headers.get('Location')).toBe('/ja?q=Test')
    expect(redirectFromSearch('', 'x', '/zh-hans/search').headers.get('Location')).toBe('/zh-hans#x')
  })

  it('keeps a fragment-only URL as a fragment', () => {
    expect(redirectFromSearch('', 'main-content').options.href).toBe('/#main-content')
  })

  it('redirects a bare /search to the home page', () => {
    expect(redirectFromSearch().headers.get('Location')).toBe('/')
  })
})
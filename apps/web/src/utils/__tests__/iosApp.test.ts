import { describe, expect, it } from 'vite-plus/test'
import { buildAppleItunesAppMeta, buildIosAppArgument } from '../iosApp'

describe('buildIosAppArgument', () => {
  it('hands the app the unprefixed URL of a page it has a screen for', () => {
    expect(buildIosAppArgument({ pathname: '/songs/Can Do' })).toBe('https://dxrating.net/songs/Can%20Do')
    expect(buildIosAppArgument({ pathname: '/songs/Can%20Do/dx/master' })).toBe(
      'https://dxrating.net/songs/Can%20Do/dx/master',
    )
    expect(buildIosAppArgument({ pathname: '/rating' })).toBe('https://dxrating.net/rating')
    expect(buildIosAppArgument({ pathname: '/charts/trending' })).toBe('https://dxrating.net/charts/trending')
    expect(buildIosAppArgument({ pathname: '/' })).toBe('https://dxrating.net/')
  })

  it('keeps the query the app reads, without a leftover locale', () => {
    expect(buildIosAppArgument({ pathname: '/', search: { q: '螺旋', locale: 'ja' } })).toBe(
      'https://dxrating.net/?q=%E8%9E%BA%E6%97%8B',
    )
  })

  it('gives none for pages the app has no screen for', () => {
    for (const pathname of ['/constants/14p', '/plates', '/me/abc', '/io/import/lxns/oauth_callback', '/rating/x']) {
      expect(buildIosAppArgument({ pathname })).toBeUndefined()
    }
  })

  it('escapes commas, which would end the URL in the meta', () => {
    expect(buildIosAppArgument({ pathname: '/songs/a,b' })).toBe('https://dxrating.net/songs/a%2Cb')
  })
})

describe('buildAppleItunesAppMeta', () => {
  it('names the app and, where the app can open the page, the page', () => {
    expect(buildAppleItunesAppMeta({ pathname: '/songs/x' })).toBe(
      'app-id=6797069834, app-argument=https://dxrating.net/songs/x',
    )
    expect(buildAppleItunesAppMeta({ pathname: '/constants/14p' })).toBe('app-id=6797069834')
    expect(buildAppleItunesAppMeta()).toBe('app-id=6797069834')
  })
})
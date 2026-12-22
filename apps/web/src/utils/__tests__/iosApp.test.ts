import { describe, expect, it } from 'vite-plus/test'
import { buildAppleItunesAppMeta, buildIosAppArgument, supportsIosAppClip } from '../iosApp'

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
    for (const pathname of [
      '/constants/14p',
      '/plates',
      '/me/abc',
      '/io/import/lxns/oauth_callback',
      '/rating/x',
      '/songs/Can Do/dx/master/tolerance',
    ]) {
      expect(buildIosAppArgument({ pathname })).toBeUndefined()
    }
  })

  it('escapes commas, which would end the URL in the meta', () => {
    expect(buildIosAppArgument({ pathname: '/songs/a,b' })).toBe('https://dxrating.net/songs/a%2Cb')
  })
})

describe('supportsIosAppClip', () => {
  it('matches song and chart pages handled by DXRatingClip', () => {
    for (const pathname of ['/songs/x', '/songs/x/dx/master', '/Can Do/std/expert', '/Can Do/utage/utage']) {
      expect(supportsIosAppClip(pathname)).toBe(true)
    }
  })

  it('excludes non-song routes and tolerance pages', () => {
    for (const pathname of ['/', '/rating', '/search', '/account', '/charts/recent', '/songs/x/dx/master/tolerance']) {
      expect(supportsIosAppClip(pathname)).toBe(false)
    }
  })
})

describe('buildAppleItunesAppMeta', () => {
  it('includes app-clip-bundle-id on song and chart pages without forcing card display', () => {
    expect(buildAppleItunesAppMeta({ pathname: '/songs/x' })).toBe(
      'app-id=6797069834, app-clip-bundle-id=net.dxrating.ios.Clip, app-argument=https://dxrating.net/songs/x',
    )
    expect(buildAppleItunesAppMeta({ pathname: '/songs/x/dx/master' })).toBe(
      'app-id=6797069834, app-clip-bundle-id=net.dxrating.ios.Clip, app-argument=https://dxrating.net/songs/x/dx/master',
    )
    expect(buildAppleItunesAppMeta({ pathname: '/Can Do/dx/master' })).toBe(
      'app-id=6797069834, app-clip-bundle-id=net.dxrating.ios.Clip, app-argument=https://dxrating.net/Can%20Do/dx/master',
    )
  })

  it('keeps the plain Smart App Banner on other app pages and web-only pages', () => {
    expect(buildAppleItunesAppMeta({ pathname: '/rating' })).toBe(
      'app-id=6797069834, app-argument=https://dxrating.net/rating',
    )
    expect(buildAppleItunesAppMeta({ pathname: '/songs/x/dx/master/tolerance' })).toBe('app-id=6797069834')
    expect(buildAppleItunesAppMeta({ pathname: '/constants/14p' })).toBe('app-id=6797069834')
    expect(buildAppleItunesAppMeta()).toBe('app-id=6797069834')
  })
})

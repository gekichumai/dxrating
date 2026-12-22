import { describe, expect, it } from 'vite-plus/test'
import { buildAppleAppSiteAssociation } from '../[.]well-known/apple-app-site-association'

const LOCALE_PREFIXES = ['ja', 'ko', 'zh-hans', 'zh-hant', 'ms', 'id', 'fil', 'vi', 'th', 'my']

/** Whether iOS opens a path in the app: the first pattern that matches decides, and `*` matches any run of characters */
const opensApp = (path: string) => {
  const paths: string[] = JSON.parse(buildAppleAppSiteAssociation()).applinks.details[0].paths
  for (const pattern of paths) {
    const excludes = pattern.startsWith('NOT ')
    const glob = excludes ? pattern.slice(4) : pattern
    const regex = new RegExp(
      `^${glob
        .split('*')
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*')}$`,
    )
    if (regex.test(path)) return !excludes
  }
  return false
}

describe('buildAppleAppSiteAssociation', () => {
  it('associates the native app with every web route it can open', () => {
    const association = JSON.parse(buildAppleAppSiteAssociation())
    const localizedPaths = LOCALE_PREFIXES.flatMap((prefix) => [
      `/${prefix}`,
      `/${prefix}/`,
      `/${prefix}/songs/*`,
      `/${prefix}/charts/recent`,
      `/${prefix}/charts/trending`,
      `/${prefix}/search`,
      `/${prefix}/rating`,
      `/${prefix}/account`,
      `/${prefix}/privacy-policy`,
    ])

    expect(association).toEqual({
      applinks: {
        apps: [],
        details: [
          {
            appID: 'F25GFFJL49.net.dxrating.ios',
            paths: [
              'NOT /songs/*/tolerance',
              'NOT /*/songs/*/tolerance',
              '/',
              '/songs/*',
              '/charts/recent',
              '/charts/trending',
              '/search',
              '/rating',
              '/account',
              '/privacy-policy',
              '/*/std/*',
              '/*/dx/*',
              '/*/utage/*',
              ...localizedPaths,
            ],
          },
        ],
      },
      webcredentials: {
        apps: ['F25GFFJL49.net.dxrating.ios'],
      },
      activitycontinuation: {
        apps: ['F25GFFJL49.net.dxrating.ios'],
      },
      appclips: {
        apps: ['F25GFFJL49.net.dxrating.ios.Clip'],
      },
    })
  })

  it('opens every language of a song, Rating and the home page', () => {
    const paths: string[] = JSON.parse(buildAppleAppSiteAssociation()).applinks.details[0].paths

    for (const path of ['/ja/songs/*', '/zh-hans/songs/*', '/zh-hant/rating', '/ko', '/fil/charts/trending']) {
      expect(paths).toContain(path)
    }
  })

  it('claims no other page in another language, and no English prefix', () => {
    const paths: string[] = JSON.parse(buildAppleAppSiteAssociation()).applinks.details[0].paths

    for (const path of [
      '/ja/constants/*',
      '/ja/plates/*',
      '/ja/io/import/lxns/oauth_callback',
      '/en/songs/*',
      '/ja/*',
    ]) {
      expect(paths).not.toContain(path)
    }
  })

  it('leaves every OAuth callback to the browser tab that started the connection', () => {
    for (const provider of ['lxns', 'maishift', 'diving-fish', 'kamaitachi']) {
      expect(opensApp(`/io/import/${provider}/oauth_callback`)).toBe(false)
      expect(opensApp(`/ja/io/import/${provider}/oauth_callback`)).toBe(false)
    }
  })

  it('opens a chart in the app but its tolerance page in the browser', () => {
    for (const prefix of ['', '/ja', '/zh-hant']) {
      expect(opensApp(`${prefix}/songs/Link/dx/master`)).toBe(true)
      expect(opensApp(`${prefix}/songs/Link/dx/master/tolerance`)).toBe(false)
    }
    expect(opensApp('/songs/tolerance')).toBe(true)
  })

  it('does not claim unrelated paths on dxrating.net', () => {
    const association = JSON.parse(buildAppleAppSiteAssociation())
    const paths = association.applinks.details[0].paths

    expect(paths).not.toContain('*')
    expect(paths).not.toContain('/*')
  })
})
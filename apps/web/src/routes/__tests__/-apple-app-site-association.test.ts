import { describe, expect, it } from 'vitest'
import { buildAppleAppSiteAssociation } from '../[.]well-known/apple-app-site-association'

const LOCALE_PREFIXES = ['ja', 'ko', 'zh-hans', 'zh-hant', 'ms', 'id', 'fil', 'vi', 'th', 'my']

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
              '/',
              '/songs/*',
              '/charts/recent',
              '/charts/trending',
              '/search',
              '/rating',
              '/account',
              '/privacy-policy',
              '/io/import/lxns/oauth_callback',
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

  it('does not claim unrelated paths on dxrating.net', () => {
    const association = JSON.parse(buildAppleAppSiteAssociation())
    const paths = association.applinks.details[0].paths

    expect(paths).not.toContain('*')
    expect(paths).not.toContain('/*')
  })
})
import { describe, expect, it } from 'vite-plus/test'
import { isDeployedOrigin, LOCAL_RELEASE, sentrySetupOf } from './sentry'

const DSN = 'https://public@o1.ingest.us.sentry.io/2'
const COMMIT = '4b2431a1ed945ff07ddf54326836dcc7fb7a8b5d'
const IMAGE = { sentryRelease: `dxrating-backend@${COMMIT}`, gitCommit: COMMIT }

describe('sentrySetupOf', () => {
  it('reports as production for the deployed service, whose auth origin is the deployed origin', () => {
    expect(
      sentrySetupOf({ nodeEnv: 'production', authUrl: 'https://miruku.dxrating.net', sentryDsn: undefined, ...IMAGE }),
    ).toMatchObject({ enabled: true, environment: 'production' })
  })

  it('keeps an explicit DSN for the deployed service', () => {
    expect(
      sentrySetupOf({ nodeEnv: 'production', authUrl: 'https://miruku.dxrating.net', sentryDsn: DSN, ...IMAGE }),
    ).toEqual({
      enabled: true,
      environment: 'production',
      dsn: DSN,
      release: `dxrating-backend@${COMMIT}`,
    })
  })

  // gekichumai/meta#148: the production image on a workstation, served as api.dxrating.local, reported as production
  it.each([
    'http://api.dxrating.local',
    'http://localhost:3000',
    'https://api.dxrating.local',
    'http://192.168.1.20',
    'https://api.staging.example.com',
  ])('stays off for a production build served at %s without a DSN', (authUrl) => {
    expect(sentrySetupOf({ nodeEnv: 'production', authUrl, sentryDsn: undefined, ...IMAGE })).toMatchObject({
      enabled: false,
    })
  })

  it('derives the release from GIT_COMMIT when SENTRY_RELEASE is unset', () => {
    expect(
      sentrySetupOf({
        nodeEnv: 'production',
        authUrl: 'https://miruku.dxrating.net',
        sentryDsn: undefined,
        sentryRelease: undefined,
        gitCommit: COMMIT,
      }),
    ).toMatchObject({ release: `dxrating-backend@${COMMIT}` })
  })

  it('reports as local under the local release for a production build off the deployed host with an explicit DSN', () => {
    expect(
      sentrySetupOf({ nodeEnv: 'production', authUrl: 'http://api.dxrating.local', sentryDsn: DSN, ...IMAGE }),
    ).toEqual({
      enabled: true,
      environment: 'local',
      dsn: DSN,
      release: LOCAL_RELEASE,
    })
  })

  it.each(['development', 'test'])('stays off in %s', (nodeEnv) => {
    expect(sentrySetupOf({ nodeEnv, authUrl: 'https://miruku.dxrating.net', sentryDsn: DSN, ...IMAGE })).toMatchObject({
      enabled: false,
    })
  })
})

describe('isDeployedOrigin', () => {
  it.each([
    'https://miruku.dxrating.net',
    'https://miruku.dxrating.net/',
    'https://MIRUKU.dxrating.net.',
    'https://miruku.dxrating.net:443/api',
  ])('accepts %s', (url) => {
    expect(isDeployedOrigin(url)).toBe(true)
  })

  it.each([
    'http://miruku.dxrating.net',
    'https://miruku.dxrating.net:8443',
    'https://staging.miruku.dxrating.net',
    'https://miruku.dxrating.net.evil.example',
    'https://api.dxrating.local',
    'http://localhost:3000',
    'not a url',
  ])('rejects %s', (url) => {
    expect(isDeployedOrigin(url)).toBe(false)
  })
})
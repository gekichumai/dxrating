import { describe, expect, it } from 'vitest'
import { FILTERED, SECRET_URL_PATH_GLOBS, scrubSecretPathSegments } from '../credentials.ts'

describe('secret URL paths', () => {
  it('filters the secret segment wherever the path appears, and nothing else', () => {
    expect(
      scrubSecretPathSegments('GET https://miruku.dxrating.net/api/auth/reset-password/abc.DEF-1?callbackURL=x'),
    ).toBe(`GET https://miruku.dxrating.net/api/auth/reset-password/${FILTERED}?callbackURL=x`)
    expect(scrubSecretPathSegments('"/api/auth/reset-password/abc" 302')).toBe(
      `"/api/auth/reset-password/${FILTERED}" 302`,
    )
    // setting the password takes the token in its body
    expect(scrubSecretPathSegments('POST /api/auth/reset-password')).toBe('POST /api/auth/reset-password')
    expect(scrubSecretPathSegments('/account/reset-password?token=x')).toBe('/account/reset-password?token=x')
  })

  it('gives the request log a glob for each path', () => {
    expect(SECRET_URL_PATH_GLOBS).toEqual(['/api/auth/reset-password/*'])
  })
})
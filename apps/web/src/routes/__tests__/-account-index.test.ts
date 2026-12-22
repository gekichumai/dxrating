import { isRedirect } from '@tanstack/react-router'
import { describe, expect, it } from 'vite-plus/test'
import { Route } from '../account/index'

const redirectFromAccount = (searchStr = '', hash = '', publicPath = '/account', publicHash = '') => {
  try {
    Route.options.beforeLoad?.({
      location: { searchStr, hash, publicHref: publicPath + searchStr + publicHash },
    } as never)
  } catch (error) {
    expect(isRedirect(error)).toBe(true)
    return error as Response & { options: { href: string; statusCode?: number } }
  }

  throw new Error('Expected the /account route to redirect')
}

describe('/account route', () => {
  it('does not disable SSR so beforeLoad can run on the server', () => {
    expect(Route.options.ssr).not.toBe(false)
  })

  it('redirects bare /account to /account/security with status 302', () => {
    const redirect = redirectFromAccount()

    expect(redirect.options.href).toBe('/account/security')
    expect(redirect.options.statusCode).toBe(302)
    expect(redirect.headers.get('Location')).toBe('/account/security')
  })

  it('keeps the query and hash', () => {
    const redirect = redirectFromAccount('?from=ios', '#sessions')

    expect(redirect.options.href).toBe('/account/security?from=ios#sessions')
    expect(redirect.headers.get('Location')).toBe('/account/security?from=ios#sessions')
  })

  it('keeps percent-encoded Unicode fragments valid for Location headers', () => {
    const redirect = redirectFromAccount('?from=ios', '設定', '/ja/account', '#%E8%A8%AD%E5%AE%9A')

    expect(redirect.options.href).toBe('/ja/account/security?from=ios#%E8%A8%AD%E5%AE%9A')
    expect(redirect.headers.get('Location')).toBe('/ja/account/security?from=ios#%E8%A8%AD%E5%AE%9A')
  })

  it('keeps the language prefix of the public URL', () => {
    expect(redirectFromAccount('', '', '/ja/account').headers.get('Location')).toBe('/ja/account/security')
    expect(redirectFromAccount('?from=ios', 'x', '/zh-hans/account').headers.get('Location')).toBe(
      '/zh-hans/account/security?from=ios#x',
    )
  })
})
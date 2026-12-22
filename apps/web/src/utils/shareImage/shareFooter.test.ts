import jsQR from 'jsqr'
import { describe, expect, it } from 'vite-plus/test'
import { localeRedirect } from '@/setup/locale-redirect'
import { QR_MAX, QR_QUIET_ZONE, shareLink, shareQrModules, shareQrModuleSize } from './shareFooter'

/** Device pixel scale of the exported PNG (renderShareImage's default) */
const EXPORT_SCALE = 2

/** Rasterizes the QR exactly as the footer draws it: whole-pixel modules, dark on white, at export resolution */
function rasterize(modules: boolean[][]) {
  const modulePx = shareQrModuleSize(modules.length) * EXPORT_SCALE
  const size = modules.length * modulePx
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!modules[Math.floor(y / modulePx)][Math.floor(x / modulePx)]) continue
      const offset = (y * size + x) * 4
      pixels[offset] = 11
      pixels[offset + 1] = 16
      pixels[offset + 2] = 32
    }
  }
  return { pixels, size }
}

const decode = (url: string) => {
  const { pixels, size } = rasterize(shareQrModules(url))
  return jsQR(pixels, size, size, { inversionAttempts: 'dontInvert' })?.data
}

const TAGS = 'utm_source=completion&utm_medium=share_image'

describe('shareLink', () => {
  it('prints the short path and keeps view state and the attribution tags in the QR URL only', () => {
    expect(shareLink('completion', '/constants/14')).toEqual({
      url: `https://dxrating.net/constants/14?${TAGS}`,
      display: 'dxrating.net/constants/14',
    })
    expect(shareLink('completion', '/constants/14p', { target: 'ap', unused: undefined })).toEqual({
      url: `https://dxrating.net/constants/14p?target=ap&${TAGS}`,
      display: 'dxrating.net/constants/14p',
    })
  })

  it.each(['plate', 'completion', 'toplist'] as const)('tags a %s image scan for attribution', (source) => {
    const { searchParams } = new URL(shareLink(source, '/me/records', { tab: 'fc' }).url)
    expect(searchParams.get('utm_source')).toBe(source)
    expect(searchParams.get('utm_medium')).toBe('share_image')
    expect(searchParams.get('tab')).toBe('fc')
  })
})

describe('share footer QR', () => {
  const links = [
    shareLink('completion', '/constants/14'),
    shareLink('completion', '/constants/14p', { target: 'fsdp' }),
    shareLink('plate', '/plates/%E6%A5%B5', { region: 'cn' }),
    shareLink('toplist', '/me/records', { tab: 'dx_score', sort: 'achievement', level: '13+' }),
  ]

  it.each(links)('decodes to the printed URL at export resolution: $display', ({ url, display }) => {
    const decoded = decode(url)
    expect(decoded).toBe(url)
    const parsed = new URL(decoded!)
    expect(`${parsed.host}${parsed.pathname}`).toBe(display)
  })

  it('keeps the quiet zone and modules of at least 3 device pixels, inside the tile', () => {
    for (const { url } of links) {
      const modules = shareQrModules(url)
      for (const row of [...modules.slice(0, QR_QUIET_ZONE), ...modules.slice(-QR_QUIET_ZONE)]) {
        expect(row.every((dark) => !dark)).toBe(true)
      }
      expect(shareQrModuleSize(modules.length) * EXPORT_SCALE).toBeGreaterThanOrEqual(3)
      expect(shareQrModuleSize(modules.length) * modules.length).toBeLessThanOrEqual(QR_MAX)
    }
  })
})

describe('share links and the language in the path', () => {
  const scan = (url: string, headers: Record<string, string> = {}) => localeRedirect(new Request(url, { headers }))

  it('stay unprefixed, so the printed URL is the short one in every language', () => {
    expect(shareLink('plate', '/plates/kagami-shin', { region: 'jp' }).url).toBe(
      'https://dxrating.net/plates/kagami-shin?region=jp&utm_source=plate&utm_medium=share_image',
    )
    expect(shareLink('toplist', '/me/records', { tab: 'fc', sort: undefined }).url).toBe(
      'https://dxrating.net/me/records?tab=fc&utm_source=toplist&utm_medium=share_image',
    )
  })

  it("open in the scanner's language with the view state kept", () => {
    const { url } = shareLink('completion', '/constants/14p', { target: 'ap' })
    const ko = scan(url, { 'Accept-Language': 'ko-KR,ko;q=0.9' })
    expect(ko?.status).toBe(302)
    expect(ko?.headers.get('Location')).toBe(`/ko/constants/14p?target=ap&${TAGS}`)
    expect(scan(url, { 'Accept-Language': 'zh-CN' })?.headers.get('Location')).toBe(
      `/zh-hans/constants/14p?target=ap&${TAGS}`,
    )
    // No preference (a crawler, an English phone): the English page, no redirect
    expect(scan(url)).toBeNull()
    expect(scan(url, { 'Accept-Language': 'en-US' })).toBeNull()
  })
})
import { renderAsync } from '@resvg/resvg-js'
import { VersionEnum } from '@gekichumai/dxdata'
import jsQR from 'jsqr'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vite-plus/test'
import { ONESHOT_WIDTH } from '../src/dimensions'
import { renderContent } from '../src/renderContent'
import { QR_MODULE_PX, QR_QUIET_ZONE, SHARE_URL, SHARE_URL_DISPLAY, shareQrModules, shareQrSvg } from '../src/shareLink'

/**
 * Rasterizes the QR as resvg draws it into the 1500 px image, then, for a repost, downsizes it and re-encodes it as a
 * JPEG the way a chat app does, and decodes it
 */
async function decodeQr(svg: string, scale = 1) {
  const image = await renderAsync(svg)
  let raster = sharp(image.pixels, { raw: { width: image.width, height: image.height, channels: 4 } })
  if (scale !== 1) {
    const repost = await raster
      .resize(Math.round(image.width * scale))
      .jpeg({ quality: 70 })
      .toBuffer()
    raster = sharp(repost)
  }
  const { data, info } = await raster.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return jsQR(new Uint8ClampedArray(data), info.width, info.height, { inversionAttempts: 'dontInvert' })?.data
}

type Element = ReactElement<{ children?: ReactNode; tw?: string; src?: unknown; [key: string]: unknown }>

const findElement = (node: ReactNode, match: (element: Element) => boolean): Element | undefined => {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, match)
      if (found) return found
    }
    return undefined
  }
  if (!isValidElement(node)) return undefined
  const element = node as Element
  if (match(element)) return element
  return findElement(element.props.children, match)
}

/** Text of an element, and the shape of its tree with image sources replaced by a stable marker */
const outline = (node: ReactNode): unknown => {
  if (Array.isArray(node)) return node.map(outline).filter((child) => child !== null)
  if (typeof node === 'string' || typeof node === 'number') return node
  if (!isValidElement(node)) return null
  const { children, src, ...props } = (node as Element).props
  const type = typeof node.type === 'string' ? node.type : 'component'
  return { type, ...props, ...(src === undefined ? {} : { src: '<image>' }), children: outline(children) }
}

describe('B50 share link', () => {
  it('tags the rating calculator URL for attribution and prints the short form', () => {
    const url = new URL(SHARE_URL)
    expect(`${url.host}${url.pathname}`).toBe(SHARE_URL_DISPLAY)
    expect(Object.fromEntries(url.searchParams)).toEqual({ utm_source: 'b50', utm_medium: 'share_image' })
  })

  it('keeps the quiet zone and whole-pixel modules that fit the 94 px header tile', () => {
    const modules = shareQrModules()
    for (const row of [...modules.slice(0, QR_QUIET_ZONE), ...modules.slice(-QR_QUIET_ZONE)]) {
      expect(row.every((dark) => !dark)).toBe(true)
    }
    expect(Number.isInteger(QR_MODULE_PX)).toBe(true)
    expect(shareQrSvg().size).toBe(modules.length * QR_MODULE_PX)
    expect(shareQrSvg().size).toBeLessThanOrEqual(94)
  })

  it.each([
    ['the default 1500 px export', 1],
    ['a repost downscaled to 1050 px', 1050 / ONESHOT_WIDTH],
  ])('decodes to the tagged URL in %s', async (_, scale) => {
    await expect(decodeQr(shareQrSvg().svg, scale)).resolves.toBe(SHARE_URL)
  })
})

describe('B50 header with the share link', () => {
  const fetchImageAsset = vi.fn(async () => Buffer.from('synthetic image'))

  it('places the printed URL and the QR tile at the end of the header', async () => {
    const content = await renderContent(
      {
        data: { b15: [], b35: [] },
        version: VersionEnum.PRiSMPLUS,
        region: 'jp',
        playerCollection: { name: 'DEMO', icon: 1 },
      },
      fetchImageAsset,
      'test',
    )
    const header = findElement(content, (element) => element.props.tw?.startsWith('h-[100px] w-full') ?? false)
    expect(header).toBeDefined()
    expect(outline(header)).toMatchSnapshot()

    const qr = findElement(header, (element) => element.type === 'img' && element.props.width === shareQrSvg().size)
    const source = String(qr?.props.src)
    expect(source.startsWith('data:image/svg+xml;base64,')).toBe(true)
    const svg = Buffer.from(source.slice(source.indexOf(',') + 1), 'base64').toString('utf8')
    await expect(decodeQr(svg)).resolves.toBe(SHARE_URL)
  })
})
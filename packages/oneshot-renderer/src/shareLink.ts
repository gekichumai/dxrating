import { encode } from 'uqr'

/**
 * Where a scan of the Best 50 image lands: the rating calculator, tagged so PostHog attributes the visit to the image.
 * posthog-js records `utm_*` from the landing URL as event properties before `before_send` strips the query, and the
 * web app's locale redirect keeps the query when it sends the visitor to their language.
 */
export const SHARE_URL = 'https://dxrating.net/rating?utm_source=b50&utm_medium=share_image'
/** The printed short form, without scheme or query */
export const SHARE_URL_DISPLAY = 'dxrating.net/rating'

/** Light modules around the code, as the QR spec asks */
export const QR_QUIET_ZONE = 4
/** Image pixels per module at the 1500 px layout width; whole pixels keep module edges on the pixel grid */
export const QR_MODULE_PX = 2

/** QR modules of the share URL, dark = true, quiet zone included; medium error correction survives JPEG reposts */
export const shareQrModules = (url: string = SHARE_URL): boolean[][] =>
  encode(url, { ecc: 'M', border: QR_QUIET_ZONE }).data

/** The QR as a standalone SVG: dark modules as one path on a white square, one user unit per module */
export function shareQrSvg(url: string = SHARE_URL): { svg: string; size: number } {
  const modules = shareQrModules(url)
  const count = modules.length
  let path = ''
  modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`
    })
  })
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${count} ${count}" width="${count * QR_MODULE_PX}" ` +
    `height="${count * QR_MODULE_PX}" shape-rendering="crispEdges">` +
    `<rect width="${count}" height="${count}" fill="#fff"/><path d="${path}" fill="#0b1020"/></svg>`
  return { svg, size: count * QR_MODULE_PX }
}
import sharp from 'sharp'
import { WORDMARK_OUTLINE_PATH, WORDMARK_PATHS } from './wordmark'

/** The card's background, the dark end of the brand palette */
export const CARD_BACKGROUND = 'rgb(27, 32, 45)'

/**
 * The Rating colour bands of the game, highest first, with the colours the iOS app gives their badges
 * (dxrating-ios `RatingTier.badgeHexes`). White text has at least 4.5:1 contrast on every one.
 */
const RATING_BANDS = [
  { name: 'rainbow', from: 15000, colors: ['#E80D33', '#A06707', '#916F05', '#178640', '#0B7CAF', '#8452F5'] },
  { name: 'platinum', from: 14500, colors: ['#267F90', '#556BDB'] },
  { name: 'gold', from: 14000, colors: ['#966D09', '#936F16'] },
  { name: 'silver', from: 13000, colors: ['#657689', '#617790'] },
  { name: 'bronze', from: 12000, colors: ['#9A5B2F', '#A76534'] },
  { name: 'purple', from: 10000, colors: ['#7C3AED', '#9E42F6'] },
  { name: 'red', from: 7000, colors: ['#DC2626', '#E8121B'] },
  { name: 'orange', from: 4000, colors: ['#BA5900', '#A06707'] },
  { name: 'green', from: 2000, colors: ['#138440', '#1F844B'] },
  { name: 'blue', from: 1000, colors: ['#2563EB', '#0071E6'] },
  { name: 'white', from: 0, colors: ['#697684', '#62778A'] },
] as const

export type RatingBand = (typeof RATING_BANDS)[number]

export const ratingBand = (rating: number): RatingBand =>
  RATING_BANDS.find((band) => rating >= band.from) ?? RATING_BANDS[RATING_BANDS.length - 1]!

// Points, as Apple sizes a pass's images: https://developer.apple.com/library/archive/documentation/UserExperience/Conceptual/PassKit_PG/Creating.html
const STRIP = { width: 375, height: 144 }
const ICON = 38
const LOGO = { width: 100, height: 40 }
const LETTERS = { x: 126, y: 359, width: 772, height: 310 }

const letters = WORDMARK_PATHS.map(({ fill, d }) => `<path fill-rule="evenodd" fill="${fill}" d="${d}"/>`).join('')

const stripSvg = ({ colors }: RatingBand) => {
  const stops = colors
    .map((color, index) => `<stop offset="${index / (colors.length - 1)}" stop-color="${color}"/>`)
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${STRIP.width} ${STRIP.height}">
<defs><linearGradient id="band" x1="0" y1="0" x2="1" y2="0.35">${stops}</linearGradient></defs>
<rect width="100%" height="100%" fill="url(#band)"/>
<g fill="#000" fill-opacity="0.1"><path d="M250 0h46l-62 144h-46z"/><path d="M318 0h22l-62 144h-22z"/><path d="M362 0h60l-62 144h-60z"/></g>
</svg>`
}

const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#565BCA"/><stop offset="1" stop-color="#CAFFF9"/></linearGradient>
<linearGradient id="outline" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5067BF"/><stop offset="1" stop-color="#5C99CC"/></linearGradient>
</defs>
<rect width="1024" height="1024" fill="url(#sky)"/><path fill-rule="evenodd" fill="url(#outline)" d="${WORDMARK_OUTLINE_PATH}"/>${letters}</svg>`

const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${LETTERS.x} ${LETTERS.y} ${LETTERS.width} ${LETTERS.height}">${letters}</svg>`

/** `name@2x.png` and `name@3x.png`; the 1x size only where the format requires it */
async function renderScales(name: string, svg: string, size: { width: number; height: number }, scales: number[]) {
  const source = Buffer.from(svg)
  return Object.fromEntries(
    await Promise.all(
      scales.map(async (scale) => {
        const width = size.width * scale
        const image = await sharp(source, { density: 288 })
          .resize(width, size.height * scale, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
          .png({ compressionLevel: 9 })
          .toBuffer()
        return [scale === 1 ? `${name}.png` : `${name}@${scale}x.png`, new Uint8Array(image)] as const
      }),
    ),
  )
}

type Images = Promise<Readonly<Record<string, Uint8Array>>>

/** Keeps a rendered value; a failed rendering is forgotten, so the next card tries again */
const remember = (cache: Map<string, Images>, key: string, render: () => Images): Images => {
  const cached = cache.get(key)
  if (cached) return cached
  const images = render()
  cache.set(key, images)
  images.catch(() => cache.delete(key))
  return images
}

const rendered = new Map<string, Images>()

/** The images of a card with this Rating. Each band's strip is rendered once per process. */
export async function cardImages(rating: number): Images {
  const band = ratingBand(rating)
  const [brand, strip] = await Promise.all([
    remember(rendered, 'brand', async () => ({
      ...(await renderScales('icon', iconSvg, { width: ICON, height: ICON }, [1, 2, 3])),
      ...(await renderScales('logo', logoSvg, LOGO, [2, 3])),
    })),
    remember(rendered, band.name, () => renderScales('strip', stripSvg(band), STRIP, [2, 3])),
  ])
  return { ...brand, ...strip }
}
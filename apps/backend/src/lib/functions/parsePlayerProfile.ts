/**
 * The player's profile as maimai NET shows it (meta#88): the name, title and icon from the home page, and the
 * nameplate from the nameplate collection page.
 *
 * maimai NET serves icons and nameplates under hashed file names (`/maimai-mobile/img/Icon/<name>.png`), and those
 * names are the only key we keep: they are never turned into the game's internal ids here. The image URL is rebuilt
 * from the region's own origin and the file name, never copied from the page, so a page can only ever make the server
 * fetch an image on maimai NET.
 *
 * The home page markup follows real pages (`__fixtures__/pages/player-block-*.html`: International, and 中国, whose
 * markup 日本 shares); the nameplate page is synthetic and must be confirmed on a real account, so the import does not
 * read it yet (a wrong plate would be worse than none). Every field is optional:
 * a page that does not match yields less, never an error.
 */

export type NetAssetKind = 'icon' | 'plate'

export interface NetAssetReference {
  readonly kind: NetAssetKind
  /** The file name maimai NET serves the image under, without `.png` */
  readonly sourceKey: string
  /** `https://<NET origin>/maimai-mobile/img/<Icon|NamePlate>/<sourceKey>.png` */
  readonly sourceUrl: string
}

export interface NetPlayerTitle {
  readonly text: string
  /** The title's colour on maimai NET (`normal`, `bronze`, `silver`, `gold`, `rainbow`...) */
  readonly rarity?: string
}

export interface NetPlayerProfilePage {
  readonly name?: string
  readonly title?: NetPlayerTitle
  readonly icon?: NetAssetReference
}

/** NET origins by region; an image is only ever fetched from these */
export const NET_ORIGINS = {
  jp: 'https://maimaidx.jp',
  intl: 'https://maimaidx-eng.com',
} as const

const ASSET_DIRECTORY: Record<NetAssetKind, string> = { icon: 'Icon', plate: 'NamePlate' }

/** File names as maimai NET serves them (hex hashes today); anything else is not a key we store */
const SOURCE_KEY = /^[A-Za-z0-9_-]{1,64}$/

const MAX_NAME_LENGTH = 32
const MAX_TITLE_LENGTH = 128

const cleanText = (text: string | null | undefined, maxLength: number) => {
  const cleaned = text?.replace(/\s+/g, ' ').trim()
  return cleaned ? Array.from(cleaned).slice(0, maxLength).join('') : undefined
}

/** The NET asset an `<img src>` names, or undefined when it is not one of the region's icons or nameplates */
export function netAssetFromSource(
  src: string | null | undefined,
  kind: NetAssetKind,
  region: 'jp' | 'intl',
): NetAssetReference | undefined {
  if (!src) return undefined
  const directory = ASSET_DIRECTORY[kind]
  // Absolute or root-relative (`…/maimai-mobile/img/Icon/<name>.png`), or relative to /maimai-mobile/ (`img/Icon/…`,
  // which JiETNG-maimai-dx-bot handles on 日本 pages): the path only names the file, the origin is always the region's
  const match = new RegExp(`(?:/maimai-mobile/|^(?:\\./)?)img/${directory}/([^/?#]+)\\.png(?:[?#].*)?$`).exec(src)
  const sourceKey = match?.[1]
  if (!sourceKey || !SOURCE_KEY.test(sourceKey)) return undefined
  return {
    kind,
    sourceKey,
    sourceUrl: `${NET_ORIGINS[region]}/maimai-mobile/img/${directory}/${sourceKey}.png`,
  }
}

/** `trophy_Gold` of `trophy_block trophy_Gold p_3` */
const rarityOf = (trophy: Element | null) =>
  (trophy?.getAttribute('class') ?? '')
    .split(/\s+/)
    .map((name) => /^trophy_([A-Za-z]{1,16})$/.exec(name)?.[1]?.toLowerCase())
    .find((rarity) => rarity !== undefined && rarity !== 'block')

/** The name, title and icon of the player block on the home page */
export function parseHomePlayerProfile(page: Document | undefined, region: 'jp' | 'intl'): NetPlayerProfilePage {
  if (!page) return {}
  // The player block: the first `basic_block` with a name in it (a page may show other `basic_block`s first), else the
  // first one
  const blocks = Array.from(page.querySelectorAll('.basic_block'))
  const block = blocks.find((candidate) => candidate.querySelector('.name_block')) ?? blocks[0] ?? page
  const name = cleanText(block.querySelector('.name_block')?.textContent, MAX_NAME_LENGTH)
  const trophy = block.querySelector('.trophy_block')
  const titleText = cleanText(trophy?.textContent, MAX_TITLE_LENGTH)
  const rarity = rarityOf(trophy)
  const icon = Array.from(block.querySelectorAll('img'))
    .map((image) => netAssetFromSource(image.getAttribute('src'), 'icon', region))
    .find((asset) => asset !== undefined)
  return {
    ...(name ? { name } : {}),
    ...(titleText ? { title: { text: titleText, ...(rarity ? { rarity } : {}) } } : {}),
    ...(icon ? { icon } : {}),
  }
}

/**
 * The nameplate the player has set, from the nameplate collection page: the first nameplate shown outside any form.
 * The plates the player owns each come with a form that sets them, so an image inside a form is never taken.
 */
export function parseCurrentNameplate(
  page: Document | undefined,
  region: 'jp' | 'intl',
): NetAssetReference | undefined {
  if (!page) return undefined
  for (const image of Array.from(page.querySelectorAll('img'))) {
    const asset = netAssetFromSource(image.getAttribute('src'), 'plate', region)
    if (!asset) continue
    let parent = image.parentNode
    let insideForm = false
    while (parent) {
      if ((parent as Element).tagName?.toLowerCase() === 'form') {
        insideForm = true
        break
      }
      parent = parent.parentNode
    }
    if (!insideForm) return asset
  }
  return undefined
}
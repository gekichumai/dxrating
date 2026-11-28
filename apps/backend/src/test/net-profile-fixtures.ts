/**
 * Synthetic maimai NET player profile pages and images (meta#88). Nothing here comes from a real account: the home
 * page follows the structure of a real player block with a made-up player, and the nameplate page is a guess that
 * must be confirmed on a real account. The pictures are generated, never game art.
 */
import sharp from 'sharp'

/** A home page's player block: icon, title (gold), name and rating */
export const syntheticHomePage = (origin = 'https://maimaidx-eng.com', iconName = '0123456789abcdef') => `<html><body>
<div class="see_through_block m_15 m_t_10 p_10 p_r t_l f_0">
  <div class="basic_block p_10 f_0">
    <img loading="lazy" src="${origin}/maimai-mobile/img/Icon/${iconName}.png" class="w_112 f_l"/>
    <div class="p_l_10 f_l">
      <div class="trophy_block trophy_Gold p_3 t_c f_0">
        <div class="trophy_inner_block f_13"><span>シンセティック</span></div>
      </div>
      <div class="m_b_5">
        <div class="name_block f_l f_16">ＳＹＮＴＨ☆</div>
        <div class="f_r t_r f_0"><div class="p_r p_3">
          <img src="${origin}/maimai-mobile/img/rating_base_rainbow.png?ver=1.60" class="h_30 f_r"/>
          <div class="rating_block">15000</div>
        </div></div>
      </div>
    </div>
  </div>
  <img loading="lazy" src="${origin}/maimai-mobile/img/Chara/fedcba9876543210.png" class="w_120 m_t_10 f_r"/>
</div>
</body></html>`

/** The nameplate collection page: the set plate first, then the owned plates, each in the form that sets it */
export const syntheticNameplatePage = (
  origin = 'https://maimaidx-eng.com',
  current = 'aaaaaaaaaaaaaaaa',
) => `<html><body>
<div class="see_through_block m_15 p_10 t_c">
  <img src="${origin}/maimai-mobile/img/NamePlate/${current}.png" class="w_396"/>
</div>
<form action="${origin}/maimai-mobile/collection/nameplate/set/" method="post">
  <input type="hidden" name="idx" value="1"/>
  <img src="${origin}/maimai-mobile/img/NamePlate/bbbbbbbbbbbbbbbb.png" class="w_396"/>
</form>
</body></html>`

const svg = (width: number, height: number, body: string) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`)

/**
 * A 128 px icon: a coloured disc with a stripe on a transparent corner background. `badge` adds a 6 px square, like
 * the near-identical variants of real icons that differ in a small digit.
 */
export async function syntheticIcon(seed: number, options: { badge?: boolean } = {}): Promise<Buffer> {
  const hue = (seed * 47) % 360
  const body = `<rect x="8" y="8" width="112" height="112" rx="10" fill="hsl(${hue},70%,55%)"/>
    <circle cx="${40 + (seed % 5) * 10}" cy="64" r="28" fill="hsl(${(hue + 180) % 360},80%,35%)"/>
    <rect x="16" y="${20 + (seed % 7) * 8}" width="96" height="10" fill="#fff"/>
    ${options.badge ? '<rect x="100" y="100" width="6" height="6" fill="#000"/>' : ''}`
  return sharp(svg(128, 128, body))
    .png()
    .toBuffer()
}

/** A 720 × 116 nameplate */
export async function syntheticPlate(seed: number): Promise<Buffer> {
  const hue = (seed * 71) % 360
  const body = `<rect width="720" height="116" fill="hsl(${hue},60%,50%)"/>
    <rect x="${60 + (seed % 9) * 40}" y="20" width="200" height="76" rx="8" fill="hsl(${(hue + 120) % 360},70%,40%)"/>`
  return sharp(svg(720, 116, body))
    .png()
    .toBuffer()
}

/**
 * How maimai NET serves an asset: every colour moved by up to 3 (a re-encode), the shape untouched. A real NET icon
 * measured a mean difference of 2.3 and nothing further apart than 48.
 */
export async function asServedByNet(image: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let index = 0; index < data.length; index++) {
    if (index % 4 === 3) continue
    data[index] = Math.max(0, Math.min(255, data[index]! + ((index * 7919) % 7) - 3))
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer()
}
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DOMParser } from 'xmldom-qsa'
import { describe, expect, it } from 'vitest'
import { syntheticHomePage, syntheticNameplatePage } from '../../test/net-profile-fixtures'
import { netAssetFromSource, parseCurrentNameplate, parseHomePlayerProfile } from './parsePlayerProfile'

const parse = (html: string) => new DOMParser({ errorHandler: () => {} }).parseFromString(html, 'text/html')
// Real player blocks (gekichumai/dxrating-ios#245), each naming its source in its header comment
const page = (name: string) => readFileSync(join(__dirname, '__fixtures__', 'pages', name), 'utf8')

describe('player block (real markup)', () => {
  it('reads an International page', () => {
    expect(parseHomePlayerProfile(parse(page('player-block-intl.html')), 'intl')).toEqual({
      name: 'テストプレイヤー',
      title: { text: '称号', rarity: 'normal' },
      icon: {
        kind: 'icon',
        sourceKey: '0000000000000000',
        sourceUrl: 'https://maimaidx-eng.com/maimai-mobile/img/Icon/0000000000000000.png',
      },
    })
  })

  it('reads the markup 日本 shares, on the 日本 origin whatever host the page names', () => {
    expect(parseHomePlayerProfile(parse(page('player-block-cn.html')), 'jp')).toEqual({
      name: 'ＰＬＡＹＥＲ',
      title: { text: '称号', rarity: 'normal' },
      icon: {
        kind: 'icon',
        sourceKey: '4e6e74e816900636',
        sourceUrl: 'https://maimaidx.jp/maimai-mobile/img/Icon/4e6e74e816900636.png',
      },
    })
  })

  it('takes the block with the name when another basic_block comes first', () => {
    const html = page('player-block-intl.html').replace(
      '<div class="see_through_block',
      '<div class="basic_block p_10 f_13">Information <img src="https://maimaidx-eng.com/maimai-mobile/img/Icon/1111111111111111.png"></div><div class="see_through_block',
    )
    expect(parseHomePlayerProfile(parse(html), 'intl')).toMatchObject({
      name: 'テストプレイヤー',
      icon: { sourceKey: '0000000000000000' },
    })
  })

  it('reads an icon whose src is relative to /maimai-mobile/', () => {
    for (const src of [
      'img/Icon/abcdef0123456789.png',
      './img/Icon/abcdef0123456789.png',
      '/maimai-mobile/img/Icon/abcdef0123456789.png',
    ]) {
      expect(netAssetFromSource(src, 'icon', 'jp')?.sourceUrl).toBe(
        'https://maimaidx.jp/maimai-mobile/img/Icon/abcdef0123456789.png',
      )
    }
    expect(netAssetFromSource('https://elsewhere.example/assets/img/Icon/abcdef0123456789.png', 'icon', 'jp')).toBe(
      undefined,
    )
  })
})

describe('home page player profile', () => {
  it('reads the name, title, rarity and icon file name of the player block', () => {
    expect(parseHomePlayerProfile(parse(syntheticHomePage()), 'intl')).toEqual({
      name: 'ＳＹＮＴＨ☆',
      title: { text: 'シンセティック', rarity: 'gold' },
      icon: {
        kind: 'icon',
        sourceKey: '0123456789abcdef',
        sourceUrl: 'https://maimaidx-eng.com/maimai-mobile/img/Icon/0123456789abcdef.png',
      },
    })
  })

  it("rebuilds the icon URL on the region's own origin, whatever host the page names", () => {
    const page = parse(syntheticHomePage('https://attacker.example'))
    expect(parseHomePlayerProfile(page, 'jp').icon?.sourceUrl).toBe(
      'https://maimaidx.jp/maimai-mobile/img/Icon/0123456789abcdef.png',
    )
  })

  it('leaves out what the page does not show, and never throws', () => {
    expect(parseHomePlayerProfile(parse('<html><body><form></form></body></html>'), 'intl')).toEqual({})
    expect(parseHomePlayerProfile(parse(''), 'jp')).toEqual({})
  })

  it('takes no icon whose file name is not a plain key', () => {
    expect(netAssetFromSource('https://maimaidx.jp/maimai-mobile/img/Icon/..%2F..%2Fsecret.png', 'icon', 'jp')).toBe(
      undefined,
    )
    expect(netAssetFromSource('https://maimaidx.jp/maimai-mobile/img/Icon/a b.png', 'icon', 'jp')).toBe(undefined)
    expect(netAssetFromSource('https://maimaidx.jp/maimai-mobile/img/NamePlate/abc.png', 'icon', 'jp')).toBe(undefined)
    expect(netAssetFromSource('https://maimaidx.jp/maimai-mobile/img/Icon/abc.png?v=1', 'icon', 'jp')?.sourceKey).toBe(
      'abc',
    )
  })
})

describe('current nameplate', () => {
  it('takes the plate shown outside the forms that set an owned one', () => {
    expect(parseCurrentNameplate(parse(syntheticNameplatePage()), 'intl')).toEqual({
      kind: 'plate',
      sourceKey: 'aaaaaaaaaaaaaaaa',
      sourceUrl: 'https://maimaidx-eng.com/maimai-mobile/img/NamePlate/aaaaaaaaaaaaaaaa.png',
    })
  })

  it('takes nothing when every plate is an owned one in a form', () => {
    const page = parse(
      `<html><body><form><img src="https://maimaidx.jp/maimai-mobile/img/NamePlate/b.png"/></form></body></html>`,
    )
    expect(parseCurrentNameplate(page, 'jp')).toBe(undefined)
  })
})
import { DOMParser } from 'xmldom-qsa'
import { describe, expect, it } from 'vitest'
import { syntheticHomePage, syntheticNameplatePage } from '../../test/net-profile-fixtures'
import { netAssetFromSource, parseCurrentNameplate, parseHomePlayerProfile } from './parsePlayerProfile'

const parse = (html: string) => new DOMParser({ errorHandler: () => {} }).parseFromString(html, 'text/html')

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
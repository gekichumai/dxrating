import { describe, expect, it } from 'vite-plus/test'
import { practiceLink, readPracticeLink } from '../practiceLink'

describe('practice challenge links', () => {
  it('publishes only public chart identifiers and target ranks, omitting private fields and sender URL parameters', () => {
    const goals = [
      { sheetId: 'dsht_123456789a', target: 99.5, baseline: 99.1234, userId: 'private' },
      { sheetId: 'dsht_123456789b', target: 100.5, baseline: 97, userId: 'private' },
    ]
    const link = practiceLink('https://dxrating.net/rating?account=private', goals)
    expect(link).toBe('https://dxrating.net/me/recommend#practice=v1/dsht_123456789a~99.5,dsht_123456789b~100.5')
    expect(readPracticeLink(new URL(link).hash)).toEqual(goals.map(({ sheetId, target }) => ({ sheetId, target })))
    expect(readPracticeLink('other')).toBeNull()
    expect(practiceLink('null', goals, 'ja')).toBe(link.replace('/me/', '/ja/me/'))
  })

  it('shares a combo or sync condition without the sender’s combo and sync flags', () => {
    const goals = [
      { sheetId: 'dsht_a', target: 'kiwami', comboFlag: 'ap' },
      { sheetId: 'dsht_b', target: 'maimai', syncFlag: 'fdxp' },
    ] as const
    const link = practiceLink('https://dxrating.net', goals)
    expect(new URL(link).hash).toBe('#practice=v1/dsht_a~kiwami,dsht_b~maimai')
    expect(readPracticeLink(new URL(link).hash)).toEqual(goals.map(({ sheetId, target }) => ({ sheetId, target })))
    expect(readPracticeLink('practice=v1/dsht_a~unknown')).toEqual([])
  })

  it.each([
    '',
    'v2/dsht_a~97',
    'v1/dsht_a~100.4999',
    'v1/dsht_a~NaN',
    'v1/dsht_a~1e2',
    'v1/dsht_a~97,dsht_a~100',
    'v1/dsht_a~97,dsht_b~97,dsht_c~97,dsht_d~97',
    'v1/dsht_a~97~42',
    'v1/dsht_a~97,other~100',
    'v1/' + 'x'.repeat(500),
  ])('rejects the entire malformed list %s', (value) => {
    expect(readPracticeLink('practice=' + value)).toEqual([])
  })
})
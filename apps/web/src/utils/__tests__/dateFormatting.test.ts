import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  formatCalendarMonth,
  formatLocalTime,
  formatSheetReleaseDateParts,
  sheetReleaseDateTimestamp,
} from '../dateFormatting'

const originalTimeZone = process.env.TZ

function withTimeZone<T>(timeZone: string, callback: () => T): T {
  process.env.TZ = timeZone
  try {
    return callback()
  } finally {
    process.env.TZ = originalTimeZone
  }
}

describe('date formatting', () => {
  afterEach(() => {
    process.env.TZ = originalTimeZone
  })

  it('formats sheet release dates consistently across server and browser time zones', () => {
    const referenceTime = Date.UTC(2026, 4, 31, 12)

    const serverText = withTimeZone('Asia/Tokyo', () => formatSheetReleaseDateParts('2020-07-30', 'en', referenceTime))
    const browserText = withTimeZone('America/Los_Angeles', () =>
      formatSheetReleaseDateParts('2020-07-30', 'en', referenceTime),
    )

    expect(serverText).toEqual(browserText)
    expect(serverText.absoluteDate).toBe('Jul 30, 2020')
  })

  it('parses sheet release dates without runtime time zone drift', () => {
    const serverTimestamp = withTimeZone('Asia/Tokyo', () => sheetReleaseDateTimestamp('2020-07-30'))
    const browserTimestamp = withTimeZone('America/Los_Angeles', () => sheetReleaseDateTimestamp('2020-07-30'))

    expect(serverTimestamp).toBe(browserTimestamp)
    expect(new Date(serverTimestamp).toISOString()).toBe('2020-07-30T00:00:00.000Z')
  })

  it('formats calendar months in the Gregorian calendar with Latin digits in every locale', () => {
    expect(formatCalendarMonth('2019-07-11', 'th')).toContain('2019')
    expect(formatCalendarMonth('2019-07-11', 'th')).not.toContain('2562')
    expect(formatCalendarMonth('2026-09-12', 'my')).toContain('2026')
    expect(formatCalendarMonth('2026-09-12', 'ja')).toBe('2026年9月')
  })
})

describe('formatLocalTime', () => {
  afterEach(() => {
    process.env.TZ = originalTimeZone
  })

  // 2:00 JST, the end of the international maimai NET's daily maintenance
  const intlEnd = Date.parse('2026-12-05T17:00:00Z')

  it.each([
    ['Asia/Tokyo', 'en', '2:00 AM'],
    ['Asia/Tokyo', 'ja', '2:00'],
    ['Asia/Singapore', 'en', '1:00 AM'],
    ['Asia/Singapore', 'zh-Hans', '1:00'],
    ['UTC', 'en', '5:00 PM'],
    ['America/Los_Angeles', 'en', '9:00 AM'],
  ])("reads the viewer's time zone (%s, %s)", (timeZone, locale, expected) => {
    expect(withTimeZone(timeZone, () => formatLocalTime(intlEnd, locale))).toBe(expected)
  })

  it('takes an explicit time zone over the runtime one', () => {
    expect(withTimeZone('UTC', () => formatLocalTime(intlEnd, 'ja', 'Asia/Tokyo'))).toBe('2:00')
  })

  it('writes Latin digits in every locale', () => {
    for (const locale of ['my', 'th', 'zh-Hant', 'ko']) {
      expect(formatLocalTime(intlEnd, locale, 'Asia/Tokyo')).toMatch(/\b0?2[:.]00\b/)
    }
  })
})
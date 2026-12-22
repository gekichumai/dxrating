import { TypeEnum } from '@gekichumai/dxdata'
import { describe, expect, it } from 'vite-plus/test'
import {
  PlaylogDetailSchema,
  playlogTotalNotes,
  sanitizePlaylogDetailForSheet,
  validatePlaylogDetail,
  type PlaylogDetail,
} from '../playlog-validation.ts'

const row = (criticalPerfect: number, perfect = 0, great = 0, good = 0, miss = 0) => ({
  criticalPerfect,
  perfect,
  great,
  good,
  miss,
})

const dxDetail = (): PlaylogDetail => ({
  judgements: {
    tap: row(100, 10, 2, 1, 0), // 113
    hold: row(20, 2), // 22
    slide: row(30, 1, 1), // 32
    touch: row(15, 3), // 18
    break: row(10, 5), // 15
  }, // total = 200
  fast: 14,
  late: 9,
  maxCombo: { achieved: 180, total: 200 },
  maxSync: { achieved: 150, total: 200 },
})

const stdDetail = (): PlaylogDetail => ({
  judgements: {
    tap: row(100, 10), // 110
    hold: row(20), // 20
    slide: row(30), // 30
    touch: null,
    break: row(10), // 10
  }, // total = 170
  fast: 0,
  late: null,
  maxCombo: { achieved: 0, total: 170 },
  maxSync: null,
})

describe('PlaylogDetailSchema and validatePlaylogDetail', () => {
  it('accepts valid DX and STD playlog details', () => {
    const dx = dxDetail()
    const std = stdDetail()
    expect(PlaylogDetailSchema.parse(dx)).toEqual(dx)
    expect(PlaylogDetailSchema.parse(std)).toEqual(std)
    expect(playlogTotalNotes(dx.judgements)).toBe(200)
    expect(playlogTotalNotes(std.judgements)).toBe(170)
    expect(validatePlaylogDetail(dx)).toEqual(dx)
  })

  it('rejects null, malformed shapes, negative counts, floats, and zero total notes', () => {
    expect(validatePlaylogDetail(null)).toBeNull()
    expect(validatePlaylogDetail(undefined)).toBeNull()
    expect(validatePlaylogDetail({})).toBeNull()

    const negative = dxDetail()
    negative.judgements.tap.miss = -1
    expect(validatePlaylogDetail(negative)).toBeNull()

    const floatVal = dxDetail()
    floatVal.fast = 1.5
    expect(validatePlaylogDetail(floatVal)).toBeNull()

    const negFast = dxDetail()
    negFast.fast = -1
    expect(validatePlaylogDetail(negFast)).toBeNull()

    const negLate = dxDetail()
    negLate.late = -1
    expect(validatePlaylogDetail(negLate)).toBeNull()

    const allZero: PlaylogDetail = {
      judgements: { tap: row(0), hold: row(0), slide: row(0), touch: null, break: row(0) },
      fast: null,
      late: null,
      maxCombo: null,
      maxSync: null,
    }
    expect(validatePlaylogDetail(allZero)).toBeNull()
  })

  it('rejects invalid maxCombo and maxSync bounds', () => {
    const badCombo = dxDetail()
    badCombo.maxCombo = { achieved: 201, total: 200 }
    expect(validatePlaylogDetail(badCombo)).toBeNull()

    const zeroComboTotal = dxDetail()
    zeroComboTotal.maxCombo = { achieved: 0, total: 0 }
    expect(validatePlaylogDetail(zeroComboTotal)).toBeNull()

    const badSync = dxDetail()
    badSync.maxSync = { achieved: 201, total: 200 }
    expect(validatePlaylogDetail(badSync)).toBeNull()

    const zeroSyncTotal = dxDetail()
    zeroSyncTotal.maxSync = { achieved: 0, total: 0 }
    expect(validatePlaylogDetail(zeroSyncTotal)).toBeNull()
  })

  it('rejects extra keys (strictObject)', () => {
    expect(validatePlaylogDetail({ ...dxDetail(), extra: 1 })).toBeNull()
  })
})

describe('sanitizePlaylogDetailForSheet', () => {
  const dxSheet = {
    type: TypeEnum.DX,
    noteCounts: { tap: 113, hold: 22, slide: 32, touch: 18, break: 15, total: 200 },
  }
  const stdSheet = {
    type: TypeEnum.STD,
    noteCounts: { tap: 110, hold: 20, slide: 30, break: 10, total: 170 },
  }
  const dxZeroTouchSheet = {
    type: TypeEnum.DX,
    noteCounts: { tap: 110, hold: 20, slide: 30, touch: 0, break: 10, total: 170 },
  }

  it('keeps consistent DX, STD, and 0-touch DX playlog details', () => {
    expect(sanitizePlaylogDetailForSheet(dxDetail(), dxSheet, 600)).toEqual(dxDetail())
    expect(sanitizePlaylogDetailForSheet(stdDetail(), stdSheet, 510)).toEqual(stdDetail())
    expect(sanitizePlaylogDetailForSheet(stdDetail(), dxZeroTouchSheet, null)).toEqual(stdDetail())
  })

  it('drops detail when dxScore exceeds totalNotes * 3 or is negative', () => {
    expect(sanitizePlaylogDetailForSheet(dxDetail(), dxSheet, 601)).toBeNull()
    expect(sanitizePlaylogDetailForSheet(dxDetail(), null, 601)).toBeNull()
    expect(sanitizePlaylogDetailForSheet(dxDetail(), dxSheet, -1)).toBeNull()
  })

  it('drops detail when row totals disagree with sheet.noteCounts', () => {
    const wrongTap = dxDetail()
    wrongTap.judgements.tap.criticalPerfect += 1
    wrongTap.judgements.hold.criticalPerfect -= 1
    expect(sanitizePlaylogDetailForSheet(wrongTap, dxSheet, 500)).toBeNull()

    const wrongTouch = dxDetail()
    wrongTouch.judgements.touch = row(19)
    expect(sanitizePlaylogDetailForSheet(wrongTouch, dxSheet, 500)).toBeNull()
  })

  it('enforces touch === null iff STD or 0 touch notes', () => {
    // Non-null touch on STD chart
    const stdWithTouch = stdDetail()
    stdWithTouch.judgements.touch = row(0)
    expect(sanitizePlaylogDetailForSheet(stdWithTouch, stdSheet, 400)).toBeNull()

    // Non-null touch on DX chart with 0 touch notes
    expect(sanitizePlaylogDetailForSheet(stdWithTouch, dxZeroTouchSheet, 400)).toBeNull()

    // Null touch on DX chart that has touch notes
    const dxMissingTouch = dxDetail()
    dxMissingTouch.judgements.touch = null
    expect(sanitizePlaylogDetailForSheet(dxMissingTouch, dxSheet, 400)).toBeNull()
  })

  it('validates standalone rules when sheet has no noteCounts (e.g. UTAGE or null sheet)', () => {
    expect(sanitizePlaylogDetailForSheet(dxDetail(), null, 500)).toEqual(dxDetail())
    expect(sanitizePlaylogDetailForSheet(dxDetail(), { type: TypeEnum.UTAGE, noteCounts: {} }, 500)).toEqual(dxDetail())
    expect(sanitizePlaylogDetailForSheet(dxDetail(), { type: TypeEnum.UTAGE, noteCounts: {} }, 601)).toBeNull()
  })
})
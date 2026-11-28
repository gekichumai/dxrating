import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DOMParser } from 'xmldom-qsa'
import { parseNotesDetailCells, parsePlaylogDetailPage, parsePlaylogIdx } from './parsePlaylogDetail'
import { parseRecentRecordNode } from './parseRecentRecordNode'

// Synthetic pages only (meta#90): the real playlog detail page still has to be checked on a JP and an intl account.
// `__synthetic__` holds made-up pages; `__fixtures__` holds recorded ones (client-errors.test.ts lists those)
const fixture = (name: string) => readFileSync(join(__dirname, '__synthetic__', name), 'utf8')
const recorded = (name: string) => readFileSync(join(__dirname, '__fixtures__', name), 'utf8')
const parse = (html: string) => new DOMParser({ errorHandler: () => {} }).parseFromString(html, 'text/html')
const row = (criticalPerfect: number, perfect = 0, great = 0, good = 0, miss = 0) => ({
  criticalPerfect,
  perfect,
  great,
  good,
  miss,
})

describe('playlog detail page', () => {
  it('reads the judgement table, FAST/LATE, MAX COMBO and MAX SYNC of a DX chart', () => {
    expect(parsePlaylogDetailPage(parse(fixture('playlog-detail-dx.html')))).toEqual({
      judgements: {
        tap: row(500, 20, 6, 1, 1),
        hold: row(60, 2, 1),
        slide: row(70, 0, 2),
        touch: row(30, 1),
        break: row(40, 3, 1),
      },
      fast: 12,
      late: 7,
      maxCombo: { achieved: 512, total: 738 },
      maxSync: { achieved: 1203, total: 1476 },
    })
  })

  it('reads a STD chart: no TOUCH row, thousands separators, a single play without sync', () => {
    expect(parsePlaylogDetailPage(parse(fixture('playlog-detail-std.html')))).toEqual({
      judgements: { tap: row(1000), hold: row(1), slide: row(1), touch: null, break: row(1) },
      fast: 0,
      late: 0,
      maxCombo: { achieved: 1003, total: 1003 },
      maxSync: null,
    })
  })

  it('answers null for a page without a readable table (login page, error page, changed layout)', () => {
    expect(parsePlaylogDetailPage(parse(recorded('intl-error-page.html')))).toBeNull()
    expect(parsePlaylogDetailPage(parse('<html><body><form><input name="segaId" /></form></body></html>'))).toBeNull()
    // four rows only
    expect(
      parsePlaylogDetailPage(
        parse(
          `<table class="playlog_notes_detail">${'<tr><td>1</td><td>0</td><td>0</td><td>0</td><td>0</td></tr>'.repeat(4)}</table>`,
        ),
      ),
    ).toBeNull()
    // a cell that is not a count
    expect(
      parsePlaylogDetailPage(
        parse(
          `<table class="playlog_notes_detail">${'<tr><td>1</td><td>0</td><td>?</td><td>0</td><td>0</td></tr>'.repeat(5)}</table>`,
        ),
      ),
    ).toBeNull()
    // every row blank or zero
    expect(
      parsePlaylogDetailPage(
        parse(
          `<table class="playlog_notes_detail">${'<tr><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td></tr>'.repeat(5)}</table>`,
        ),
      ),
    ).toBeNull()
  })

  it('keeps the table when the counters are missing', () => {
    const page = parse(
      `<table class="playlog_notes_detail">${'<tr><td>10</td><td>0</td><td>0</td><td>0</td><td>0</td></tr>'.repeat(5)}</table>`,
    )
    expect(parsePlaylogDetailPage(page)).toMatchObject({ fast: null, late: null, maxCombo: null, maxSync: null })
  })
})

describe('notes detail cells', () => {
  it('skips a header row and reads the last five cells of each row', () => {
    expect(
      parseNotesDetailCells([
        ['CRITICAL', 'PERFECT', 'GREAT', 'GOOD', 'MISS'],
        ['TAP', '512', '30', '4', '1', '0'],
        ['60', '2', '0', '0', '0'],
        ['70', '1', '1', '0', '0'],
        ['30', '0', '0', '0', '0'],
        ['40', '3', '1', '0', '0'],
      ]),
    ).toEqual({
      tap: row(512, 30, 4, 1, 0),
      hold: row(60, 2),
      slide: row(70, 1, 1),
      touch: row(30),
      break: row(40, 3, 1),
    })
  })

  it('throws on a table of another shape', () => {
    expect(() => parseNotesDetailCells([['1', '0', '0', '0', '0']])).toThrow()
  })
})

describe('recent page detail index', () => {
  it('reads each record with the idx of its detail form', () => {
    const page = parse(fixture('record-recent-playlog.html'))
    const nodes = Array.from(page.querySelectorAll('.wrapper > div.p_10'))
    expect(nodes.map(parsePlaylogIdx)).toEqual(['1,1795664460', '0,1795664220'])
    expect(nodes.flatMap((node) => parseRecentRecordNode(node)).map((record) => record.play)).toEqual([
      { track: 2, timestamp: '2026-11-20T12:41:00+09:00' },
      { track: 1, timestamp: '2026-11-20T12:37:00+09:00' },
    ])
  })

  it('answers undefined for a record without a form', () => {
    expect(parsePlaylogIdx(parse('<div class="p_10"><div>no form</div></div>').documentElement)).toBeUndefined()
  })
})
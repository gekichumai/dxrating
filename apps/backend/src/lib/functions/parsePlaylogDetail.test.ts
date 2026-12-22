import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { DOMParser } from 'xmldom-qsa'
import { NO_NOTES, parseNotesDetailCells, parsePlaylogDetailPage, parsePlaylogIdx } from './parsePlaylogDetail'
import { parseRecentRecordNode } from './parseRecentRecordNode'

// Real maimai NET markup (gekichumai/dxrating-ios#245): `__fixtures__/pages/` holds pages with the structure of real
// ones, each naming its source in its header comment. They are reformatted by oxfmt like every fixture: whitespace and
// self-closing tags differ from the raw pages; elements, classes, attributes and text do not. `__fixtures__/` itself
// holds recorded error pages (client-errors.test.ts lists those).
const page = (name: string) => readFileSync(join(__dirname, '__fixtures__', 'pages', name), 'utf8')
const recorded = (name: string) => readFileSync(join(__dirname, '__fixtures__', name), 'utf8')
const parse = (html: string) => new DOMParser({ errorHandler: () => {} }).parseFromString(html, 'text/html')
const row = (criticalPerfect: number, perfect = 0, great = 0, good = 0, miss = 0) => ({
  criticalPerfect,
  perfect,
  great,
  good,
  miss,
})

/** The judgement table a page reads into, or undefined when it reads into none */
const judgementsOf = (html: string) => {
  const detail = parsePlaylogDetailPage(parse(html))
  return detail && detail !== NO_NOTES ? detail.judgements : undefined
}

/** The BREAK row of a real page with its counts replaced by `cells` */
const withBreakCells = (html: string, cells: string) =>
  html.replace(/(<th class="f_0"><img src="[^"]*break\.png"\s*\/?>\s*<\/th>)[\s\S]*?(<\/tr>)/, `$1${cells}$2`)

describe('playlog detail page (real markup)', () => {
  it('reads a 日本 STD play: image header row, blank TOUCH row, FAST/LATE images, a single play without sync', () => {
    expect(parsePlaylogDetailPage(parse(page('playlog-detail-jp-std.html')))).toEqual({
      judgements: {
        tap: row(564, 279, 19, 1, 2),
        hold: row(49, 20),
        slide: row(149, 0, 2),
        touch: null,
        break: row(33, 8),
      },
      fast: 16,
      late: 6,
      maxCombo: { achieved: 641, total: 1126 },
      maxSync: null,
    })
  })

  it('reads a 日本 DX play with TOUCH notes and a sync, saved by a browser (local image paths, <tbody>)', () => {
    expect(parsePlaylogDetailPage(parse(page('playlog-detail-jp-dx.html')))).toEqual({
      judgements: {
        tap: row(490, 285, 25, 4, 5),
        hold: row(87, 50, 3),
        slide: row(42),
        touch: row(55, 2),
        break: row(22, 30, 2),
      },
      fast: 26,
      late: 8,
      maxCombo: { achieved: 484, total: 1102 },
      maxSync: { achieved: 633, total: 1470 },
    })
  })

  it('reads an International DX play', () => {
    expect(parsePlaylogDetailPage(parse(page('playlog-detail-intl-dx.html')))).toEqual({
      judgements: {
        tap: row(301, 140, 22, 3, 4),
        hold: row(48, 19, 2, 0, 1),
        slide: row(61, 0, 3),
        touch: row(37, 6, 1),
        break: row(12, 20, 3, 1),
      },
      fast: 31,
      late: 18,
      maxCombo: { achieved: 203, total: 684 },
      maxSync: null,
    })
  })

  it('reads an International UTAGE play', () => {
    expect(parsePlaylogDetailPage(parse(page('playlog-detail-intl-utage.html')))).toMatchObject({
      judgements: { tap: row(402, 211, 30, 6, 9), touch: row(24, 3), break: row(17, 11, 2, 0, 1) },
      fast: 40,
      late: 22,
      maxCombo: { achieved: 96, total: 848 },
      maxSync: null,
    })
  })

  it('reads a play without BREAK notes, whether the row is blank or zeros', () => {
    const blank = '<td>　</td><td></td><td></td><td></td><td></td>'
    const zeros = '<td>0</td><td>0</td><td>0</td><td>0</td><td>0</td>'
    for (const cells of [blank, zeros]) {
      const html = withBreakCells(page('playlog-detail-jp-std.html'), cells)
      expect(html).not.toBe(page('playlog-detail-jp-std.html'))
      expect(judgementsOf(html)).toEqual({
        tap: row(564, 279, 19, 1, 2),
        hold: row(49, 20),
        slide: row(149, 0, 2),
        touch: null,
        break: row(0),
      })
    }
  })

  it('takes the rows by their images, whatever their order', () => {
    const html = page('playlog-detail-jp-dx.html')
    const rows = html.match(/<tr>\s*<th class="f_0">[\s\S]*?<\/tr>/g)!
    expect(rows).toHaveLength(5)
    const shuffled = rows.reduce((result, original, index) => result.replace(original, `@@${index}@@`), html)
    const reversed = rows.reduce((result, _, index) => result.replace(`@@${index}@@`, rows[4 - index]!), shuffled)
    expect(reversed).not.toBe(html)
    expect(judgementsOf(reversed)).toMatchObject({
      tap: row(490, 285, 25, 4, 5),
      touch: row(55, 2),
      break: row(22, 30, 2),
    })
  })

  it('reads FAST and LATE with thousands separators', () => {
    const html = page('playlog-detail-jp-std.html')
      .replace('<div class="p_t_5">16</div>', '<div class="p_t_5">1,016</div>')
      .replace('<div class="p_t_5">6</div>', '<div class="p_t_5">2,006</div>')
    expect(parsePlaylogDetailPage(parse(html))).toMatchObject({ fast: 1016, late: 2006 })
  })

  it('answers null for a page without a readable table (login page, error page, changed layout)', () => {
    expect(parsePlaylogDetailPage(parse(recorded('intl-error-page.html')))).toBeNull()
    expect(parsePlaylogDetailPage(parse('<html><body><form><input name="segaId" /></form></body></html>'))).toBeNull()
    // a row missing
    expect(
      parsePlaylogDetailPage(
        parse(page('playlog-detail-jp-std.html').replace(/<tr>\s*<th class="f_0">[\s\S]*?<\/tr>/, '')),
      ),
    ).toBeNull()
    // a cell that is not a count
    expect(
      parsePlaylogDetailPage(parse(page('playlog-detail-jp-std.html').replace('<td>564</td>', '<td>?</td>'))),
    ).toBeNull()
  })

  it('tells a play without notes (every labelled row blank) apart from a page it cannot read', () => {
    // a KALEIDXSCOPE stage: the table and its five labelled rows are there, every count blank or zero
    for (const cell of ['<td></td>', '<td>0</td>']) {
      const html = page('playlog-detail-jp-std.html').replace(/<td>\d+<\/td>/g, cell)
      expect(html).toContain('break.png')
      expect(parsePlaylogDetailPage(parse(html))).toBe(NO_NOTES)
    }
  })

  it('keeps the table when the counters are missing', () => {
    const html = page('playlog-detail-jp-std.html')
      .replace(/<div class="playlog_fl_block[\s\S]*?<div class="clearfix"><\/div>/, '')
      .replace(/<div class="playlog_score_block p_5">[\s\S]*?<\/div>\s*<\/div>/g, '')
    expect(html).not.toContain('playlog_fl_block')
    expect(html).not.toContain('maxcombo')
    expect(parsePlaylogDetailPage(parse(html))).toMatchObject({ fast: null, late: null, maxCombo: null, maxSync: null })
  })
})

describe('notes detail cells', () => {
  it('skips a text header row and reads the last five cells of each row in order', () => {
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

  it('reads a blank CRITICAL PERFECT as 0 on every row but BREAK (the row shape without it)', () => {
    expect(
      parseNotesDetailCells([
        ['', '512', '30', '4', '1'],
        ['　', '60', '2', '0', '0'],
        ['-', '70', '1', '1', '0'],
        ['', '', '', '', ''],
        ['40', '3', '1', '0', '0'],
      ]),
    ).toEqual({
      tap: row(0, 512, 30, 4, 1),
      hold: row(0, 60, 2),
      slide: row(0, 70, 1, 1),
      touch: null,
      break: row(40, 3, 1),
    })
    // BREAK always shows CRITICAL PERFECT: a blank one there is not a row we know
    expect(() =>
      parseNotesDetailCells([
        ['512', '30', '4', '1', '0'],
        ['60', '2', '0', '0', '0'],
        ['70', '1', '1', '0', '0'],
        ['', '', '', '', ''],
        ['', '3', '1', '0', '0'],
      ]),
    ).toThrow()
    // a blank cell after the first is still not a count
    expect(() =>
      parseNotesDetailCells([
        ['512', '', '4', '1', '0'],
        ['60', '2', '0', '0', '0'],
        ['70', '1', '1', '0', '0'],
        ['', '', '', '', ''],
        ['40', '3', '1', '0', '0'],
      ]),
    ).toThrow()
  })

  it('throws on a table of another shape', () => {
    expect(() => parseNotesDetailCells([['1', '0', '0', '0', '0']])).toThrow()
  })
})

describe('recent page detail index (real markup)', () => {
  const plays = (html: string) =>
    Array.from(parse(html).querySelectorAll('.wrapper > div.p_10')).map((node) => ({
      idx: parsePlaylogIdx(node),
      records: parseRecentRecordNode(node),
    }))

  it('links each 日本 play to the idx of its own detail form', () => {
    const read = plays(page('record-recent-jp.html'))
    expect(read.map(({ idx }) => idx)).toEqual(['11', '10'])
    expect(read.map(({ records }) => records.map((record) => [record.sheet, record.play]))).toEqual([
      [
        [
          { songId: 'In Chaos', type: 'standard', difficulty: 'remaster' },
          { track: 3, timestamp: '2022-12-27T23:15:00+09:00' },
        ],
      ],
      [
        [
          { songId: 'Estahv', type: 'dx', difficulty: 'master' },
          { track: 2, timestamp: '2022-12-27T23:13:00+09:00' },
        ],
      ],
    ])
  })

  it('links each International play, a UTAGE Buddy play included, to the idx of its own detail form', () => {
    const read = plays(page('record-recent-intl.html'))
    expect(read.map(({ idx }) => idx)).toEqual(['49,1793191080', '48,1793190840', '41,1768625820'])
    expect(read.map(({ records }) => records.map((record) => [record.sheet.type, record.sheet.difficulty]))).toEqual([
      [['dx', 'expert']],
      [['dx', 'expert']],
      [['utage', 'utage']],
    ])
    expect(read[2]?.records[0]?.play).toEqual({ track: 3, timestamp: '2026-01-17T13:57:00+09:00' })
  })

  it('answers undefined for a record without a form', () => {
    expect(parsePlaylogIdx(parse('<div class="p_10"><div>no form</div></div>').documentElement)).toBeUndefined()
  })
})
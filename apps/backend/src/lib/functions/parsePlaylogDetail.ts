import type { CountOfTotal, JudgementRow, JudgementTable, PlaylogDetail } from './record'

// The playlog detail page of maimai DX NET (`/maimai-mobile/record/playlogDetail/?idx=…`): the judgement table, FAST
// and LATE, MAX COMBO and MAX SYNC of one recent play (gekichumai/meta#90, research in meta#24).
//
// Written against the real markup (gekichumai/dxrating-ios#245; the pages are in `__fixtures__/pages/`, each naming
// where its structure comes from). What the real page looks like, and what the first, synthetic version got wrong:
// - The table's first row is the header: an empty <th>, then five <td> holding only the judgement images
//   (criticalperfect.png … miss.png), so its cells have no text at all.
// - Each note row is labelled by an image in its <th> (tap.png, hold.png, slide.png, touch.png, break.png), then five
//   <td> counts. A note type the chart does not have (TOUCH on a STD chart) is a row of blank cells (the first holds
//   U+3000).
// - FAST and LATE are images (fast.png, late.png), each followed by its count in a <div>: no words in the text.
// - MAX COMBO and MAX SYNC are "641/1126" next to the maxcombo.png / maxsync.png images; a single play's MAX SYNC is
//   "―".
// - A play without notes (a KALEIDXSCOPE stage) still has the table with its five labelled rows, all blank: that page
//   reads as {@link NO_NOTES}, not as a page that could not be read.
// - An older row shape leaves CRITICAL PERFECT blank on TAP, HOLD, SLIDE and TOUCH and gives it only on BREAK
//   (TonalidadeHidrica/maimai-scraping's `parse_judge_count_row`): the blank cell reads as 0.
// Images are matched on their file name only: a page saved by a browser points them at a local folder.
// Every reader is defensive: a page it cannot read gives `null` (no detail) and never fails the import.

/** A page whose judgement table is there but counts no notes at all (a KALEIDXSCOPE stage): no detail, not a misread */
export const NO_NOTES = 'no-notes'
export type NoNotes = typeof NO_NOTES

/**
 * The `idx` the recent page's detail button submits for one record (`<input type="hidden" name="idx" value="…">` in
 * the record's form). Undefined when the record has none.
 */
export function parsePlaylogIdx(record: Element): string | undefined {
  const value = record.querySelector('input[name="idx"]')?.getAttribute('value')?.trim()
  return value ? value : undefined
}

export const NOTE_KINDS = ['tap', 'hold', 'slide', 'touch', 'break'] as const
export type NoteKind = (typeof NOTE_KINDS)[number]

/** One `<tr>` of `.playlog_notes_detail` */
export interface NotesDetailRow {
  /** The note type its `<th>` image names, when it has one */
  readonly kind?: NoteKind
  /** The text of its `<td>` cells */
  readonly cells: readonly string[]
  /** Every `<td>` holds an image and no text: the header row of judgement icons */
  readonly iconCells?: boolean
}

const ZERO_ROW: JudgementRow = { criticalPerfect: 0, perfect: 0, great: 0, good: 0, miss: 0 }

/** `tap.png`, `./playlog_detail_files/tap.png`, `https://…/img/playlog/tap.png?ver=1.30` */
const imageNamed = (src: string | null | undefined, name: string) =>
  new RegExp(`(?:^|/)${name}\\.png(?:[?#].*)?$`, 'i').test(src ?? '')

const kindOfImage = (src: string | null | undefined): NoteKind | undefined =>
  NOTE_KINDS.find((kind) => imageNamed(src, kind))

const isHeader = (row: NotesDetailRow) =>
  !row.kind &&
  (row.iconCells === true ||
    (row.cells.some((cell) => /[A-Za-z]/.test(cell)) && !row.cells.some((cell) => /\d/.test(cell))))

const BLANK = /^(?:|-|―)$/

/**
 * One note row's last five cells, or null when they are all blank (a note type the chart does not have). Unless
 * `requireCriticalPerfect` (BREAK), a blank CRITICAL PERFECT before four counts reads as 0: the older row shape that
 * shows CRITICAL PERFECT on BREAK only.
 */
function parseRow(cells: readonly string[], requireCriticalPerfect = false): JudgementRow | null {
  const values = cells.slice(-5).map((cell) => cell.replace(/[\s,]/g, ''))
  if (values.every((value) => BLANK.test(value))) return null
  const numbers = values.map((value, index) => {
    if (index === 0 && !requireCriticalPerfect && BLANK.test(value)) return 0
    if (!/^\d{1,5}$/.test(value)) throw new Error(`not a judgement count: ${JSON.stringify(value)}`)
    return Number.parseInt(value, 10)
  })
  const [criticalPerfect, perfect, great, good, miss] = numbers as [number, number, number, number, number]
  return { criticalPerfect, perfect, great, good, miss }
}

/**
 * The judgement table from the rows of `.playlog_notes_detail`. The header row (judgement icons or labels, no counts)
 * is skipped. Rows are taken by the note type their image names when all five are labelled that way, else in
 * on-screen order (TAP, HOLD, SLIDE, TOUCH, BREAK). Each row ends in five counts (CRITICAL PERFECT, PERFECT, GREAT,
 * GOOD, MISS); a blank row is `null` for TOUCH (STD charts) and all zeros for the others (a chart without BREAK
 * notes). A blank CRITICAL PERFECT is 0 on every row but BREAK. Throws when the rows don't have that shape.
 */
export function parseNotesDetailRows(rows: readonly NotesDetailRow[]): JudgementTable {
  const noteRows = rows.filter((row) => row.cells.length >= 5 && !isHeader(row))
  const labelled = new Map(noteRows.flatMap((row) => (row.kind ? [[row.kind, row] as const] : [])))
  let byKind: Record<NoteKind, NotesDetailRow>
  if (labelled.size === NOTE_KINDS.length && noteRows.length === NOTE_KINDS.length) {
    byKind = Object.fromEntries(labelled) as Record<NoteKind, NotesDetailRow>
  } else if (noteRows.length === NOTE_KINDS.length && labelled.size === 0) {
    const [tap, hold, slide, touch, brk] = noteRows as [
      NotesDetailRow,
      NotesDetailRow,
      NotesDetailRow,
      NotesDetailRow,
      NotesDetailRow,
    ]
    byKind = { tap, hold, slide, touch, break: brk }
  } else {
    throw new Error(`expected 5 note rows, got ${noteRows.length} (${labelled.size} labelled)`)
  }
  return {
    tap: parseRow(byKind.tap.cells) ?? ZERO_ROW,
    hold: parseRow(byKind.hold.cells) ?? ZERO_ROW,
    slide: parseRow(byKind.slide.cells) ?? ZERO_ROW,
    touch: parseRow(byKind.touch.cells),
    break: parseRow(byKind.break.cells, true) ?? ZERO_ROW,
  }
}

/** {@link parseNotesDetailRows} on bare cell texts, one array per `<tr>` (rows in on-screen order) */
export const parseNotesDetailCells = (rows: string[][]): JudgementTable =>
  parseNotesDetailRows(rows.map((cells) => ({ cells })))

const rowTotal = (row: JudgementRow) => row.criticalPerfect + row.perfect + row.great + row.good + row.miss

const text = (node: { textContent: string | null } | null | undefined) =>
  node?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

const toNumber = (digits: string) => Number.parseInt(digits.replace(/,/g, ''), 10)

/** The one count in a piece of text ("16", "1,024"), or null */
const countIn = (value: string) => {
  const matches = value.match(/\d[\d,]*/g)
  return matches?.length === 1 ? toNumber(matches[0]!) : null
}

const childElements = (node: Element) =>
  Array.from(node.childNodes).filter((child): child is Element => child.nodeType === 1)

/**
 * FAST and LATE from `.playlog_fl_block`: the count next to the fast.png / late.png image (the real page), else the
 * block's two child elements in order, FAST first
 */
function parseFastLate(page: Document): { fast: number | null; late: number | null } {
  const block = page.querySelector('.playlog_fl_block')
  if (!block) return { fast: null, late: null }
  const byIcon = (name: string) => {
    const icon = Array.from(block.querySelectorAll('img')).find((img) => imageNamed(img.getAttribute('src'), name))
    const holder = icon?.parentNode as Element | null | undefined
    return holder && holder !== block ? countIn(text(holder)) : null
  }
  const fast = byIcon('fast')
  const late = byIcon('late')
  if (fast !== null || late !== null) return { fast, late }
  const [first, second] = childElements(block)
  return { fast: first ? countIn(text(first)) : null, late: second ? countIn(text(second)) : null }
}

/** "612/700" in the `.playlog_score_block` whose image is `maxcombo` / `maxsync`; null when absent or "―" */
function parseCountBlock(page: Document, icon: string): CountOfTotal | null {
  for (const block of Array.from(page.querySelectorAll('.playlog_score_block'))) {
    const isMatch = Array.from(block.querySelectorAll('img')).some((img) => imageNamed(img.getAttribute('src'), icon))
    if (!isMatch) continue
    const match = /(\d[\d,]*)\s*\/\s*(\d[\d,]*)/.exec(text(block))
    if (!match) return null
    const achieved = toNumber(match[1]!)
    const total = toNumber(match[2]!)
    return total > 0 && achieved <= total ? { achieved, total } : null
  }
  return null
}

/** The rows of `.playlog_notes_detail`, read as {@link NotesDetailRow}s */
export function readNotesDetailRows(table: Element): NotesDetailRow[] {
  return Array.from(table.querySelectorAll('tr')).map((tr) => {
    const kind = kindOfImage(tr.querySelector('th img')?.getAttribute('src'))
    const tds = Array.from(tr.querySelectorAll('td'))
    const cells = tds.map((td) => td.textContent?.trim() ?? '')
    const iconCells = tds.length > 0 && tds.every((td, index) => cells[index] === '' && td.querySelector('img'))
    return { ...(kind ? { kind } : {}), cells, iconCells }
  })
}

/**
 * Everything a playlog detail page adds to its recent record; {@link NO_NOTES} when the table reads but counts no
 * notes (a KALEIDXSCOPE stage); `null` when the page has no readable judgement table (a login page, an error page, a
 * changed layout). FAST/LATE, MAX COMBO and MAX SYNC are each `null` when missing; the table alone decides whether
 * there is a detail.
 */
export function parsePlaylogDetailPage(page: Document): PlaylogDetail | NoNotes | null {
  const table = page.querySelector('.playlog_notes_detail')
  if (!table) return null
  let judgements: JudgementTable
  try {
    judgements = parseNotesDetailRows(readNotesDetailRows(table))
  } catch {
    return null
  }
  const total = [judgements.tap, judgements.hold, judgements.slide, judgements.touch, judgements.break].reduce(
    (sum, row) => sum + (row ? rowTotal(row) : 0),
    0,
  )
  if (total === 0) return NO_NOTES
  return {
    judgements,
    ...parseFastLate(page),
    maxCombo: parseCountBlock(page, 'maxcombo'),
    maxSync: parseCountBlock(page, 'maxsync'),
  }
}
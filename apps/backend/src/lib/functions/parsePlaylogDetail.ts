import type { CountOfTotal, JudgementRow, JudgementTable, PlaylogDetail } from './record'

// The playlog detail page of maimai DX NET (`/maimai-mobile/record/playlogDetail/?idx=…`): the judgement table, FAST
// and LATE, MAX COMBO and MAX SYNC of one recent play (gekichumai/meta#90, research in meta#24).
//
// Written against synthetic pages shaped like the selectors the community tools (mai-tools) read; it has not been
// checked against a real account's page. Every reader is defensive: a page it cannot read gives `null` (no detail) and
// never fails the import.

/**
 * The `idx` the recent page's detail button submits for one record (`<input type="hidden" name="idx" value="…">` in
 * the record's form). Undefined when the record has none.
 */
export function parsePlaylogIdx(record: Element): string | undefined {
  const value = record.querySelector('input[name="idx"]')?.getAttribute('value')?.trim()
  return value ? value : undefined
}

const ZERO_ROW: JudgementRow = { criticalPerfect: 0, perfect: 0, great: 0, good: 0, miss: 0 }

/**
 * The judgement table from the text of `.playlog_notes_detail`'s cells, one array per `<tr>`. Expects the five note
 * rows in on-screen order (TAP, HOLD, SLIDE, TOUCH, BREAK), each ending in five cells (CRITICAL PERFECT, PERFECT,
 * GREAT, GOOD, MISS). A header row (labels, no digits) is skipped; a TOUCH row with blank cells (STD charts) is `null`.
 * Throws when the rows don't have that shape. Ported from `parseNotesDetailCells` on `feat/playlog-judgement-inverse`.
 */
export function parseNotesDetailCells(rows: string[][]): JudgementTable {
  const isHeader = (cells: string[]) => cells.some((cell) => /[A-Za-z]/.test(cell)) && !cells.some((c) => /\d/.test(c))
  const noteRows = rows.filter((cells) => cells.length >= 5 && !isHeader(cells))
  if (noteRows.length !== 5) throw new Error(`expected 5 note rows, got ${noteRows.length}`)
  const parse = (cells: string[]): JudgementRow | null => {
    const values = cells.slice(-5).map((cell) => cell.replace(/[\s,]/g, ''))
    if (values.every((value) => value === '' || value === '-' || value === '―')) return null
    const numbers = values.map((value) => {
      if (!/^\d{1,5}$/.test(value)) throw new Error(`not a judgement count: ${JSON.stringify(value)}`)
      return Number.parseInt(value, 10)
    })
    const [criticalPerfect, perfect, great, good, miss] = numbers as [number, number, number, number, number]
    return { criticalPerfect, perfect, great, good, miss }
  }
  const [tap, hold, slide, touch, brk] = noteRows.map(parse)
  return {
    tap: tap ?? ZERO_ROW,
    hold: hold ?? ZERO_ROW,
    slide: slide ?? ZERO_ROW,
    touch: touch ?? null,
    break: brk ?? ZERO_ROW,
  }
}

const rowTotal = (row: JudgementRow) => row.criticalPerfect + row.perfect + row.great + row.good + row.miss

const text = (node: { textContent: string | null } | null | undefined) =>
  node?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

const toNumber = (digits: string) => Number.parseInt(digits.replace(/,/g, ''), 10)

/** FAST and LATE from `.playlog_fl_block`, whatever their nesting: each label followed by its count */
function parseFastLate(page: Document): { fast: number | null; late: number | null } {
  const block = text(page.querySelector('.playlog_fl_block'))
  const count = (label: string) => {
    const match = new RegExp(`${label}\\D{0,20}?(\\d[\\d,]*)`, 'i').exec(block)
    return match ? toNumber(match[1]!) : null
  }
  return { fast: count('FAST'), late: count('LATE') }
}

/** "612/700" in the `.playlog_score_block` whose icon is `maxcombo` / `maxsync`; null when absent or "―" */
function parseCountBlock(page: Document, icon: RegExp): CountOfTotal | null {
  for (const block of Array.from(page.querySelectorAll('.playlog_score_block'))) {
    const isMatch = Array.from(block.querySelectorAll('img')).some((img) => icon.test(img.getAttribute('src') ?? ''))
    if (!isMatch) continue
    const match = /(\d[\d,]*)\s*\/\s*(\d[\d,]*)/.exec(text(block))
    if (!match) return null
    const achieved = toNumber(match[1]!)
    const total = toNumber(match[2]!)
    return total > 0 && achieved <= total ? { achieved, total } : null
  }
  return null
}

/**
 * Everything a playlog detail page adds to its recent record, or `null` when the page has no readable judgement
 * table (a login page, an error page, a changed layout). FAST/LATE, MAX COMBO and MAX SYNC are each `null` when
 * missing; the table alone decides whether there is a detail.
 */
export function parsePlaylogDetailPage(page: Document): PlaylogDetail | null {
  const table = page.querySelector('.playlog_notes_detail')
  if (!table) return null
  const rows = Array.from(table.querySelectorAll('tr')).map((tr) =>
    Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim() ?? ''),
  )
  let judgements: JudgementTable
  try {
    judgements = parseNotesDetailCells(rows)
  } catch {
    return null
  }
  const total = [judgements.tap, judgements.hold, judgements.slide, judgements.touch, judgements.break].reduce(
    (sum, row) => sum + (row ? rowTotal(row) : 0),
    0,
  )
  if (total === 0) return null
  return {
    judgements,
    ...parseFastLate(page),
    maxCombo: parseCountBlock(page, /maxcombo/i),
    maxSync: parseCountBlock(page, /maxsync/i),
  }
}
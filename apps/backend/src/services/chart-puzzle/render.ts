import { createHash } from 'node:crypto'
import sharp from 'sharp'
import type { ChartPuzzleExcerpt, CompactChartNote } from './types'

export type ChartPuzzleStage = 'core' | 'wide'
export type ChartPuzzleTheme = 'light' | 'dark'

interface Palette {
  readonly bg: string
  readonly band: string
  readonly lane: string
  readonly beat: string
  readonly bar: string
  readonly ink: string
  readonly tap: string
  readonly hold: string
  readonly slide: string
  readonly touch: string
  readonly brk: string
  readonly pair: string
}

const PALETTES: Record<ChartPuzzleTheme, Palette> = {
  light: {
    bg: '#fbfaff',
    band: '#f1eef9',
    lane: '#ddd7ea',
    beat: '#e4dff0',
    bar: '#9b91b5',
    ink: '#4a4262',
    tap: '#5b4bb3',
    hold: '#1f8a70',
    slide: '#2b7fc4',
    touch: '#b3610a',
    brk: '#d02f5f',
    pair: '#4a426255',
  },
  dark: {
    bg: '#17141f',
    band: '#1e1a29',
    lane: '#352f46',
    beat: '#2a2538',
    bar: '#7d7399',
    ink: '#cfc7e6',
    tap: '#a99bff',
    hold: '#4fd1ad',
    slide: '#6fb8f2',
    touch: '#f2a65a',
    brk: '#ff7198',
    pair: '#cfc7e655',
  },
}

/** Canonical PNG dimensions shared across web and iOS */
export const CHART_EXCERPT_WIDTH = 1200
export const CHART_EXCERPT_CORE_HEIGHT = 600
export const CHART_EXCERPT_WIDE_HEIGHT = 1160

const PAD_LEFT = 76
const PAD_RIGHT = 32
const TOP = 60
const ROW = 60
const SYSTEM_HEIGHT = TOP * 2 + ROW * 8 // 600
const SYSTEM_OVERLAP = 40 // 600 * 2 - 40 = 1160

/** Font-free vector strokes for button labels 1..8 so sharp requires zero system fonts */
const DIGIT_PATHS: Record<number, string> = {
  1: 'M-5-7L0-11V11',
  2: 'M-7-6Q-6-11 0-11Q7-11 7-5Q7 0-7 11H7',
  3: 'M-7-11H6L-1-2Q7-2 7 4Q7 11 0 11Q-6 11-7 6',
  4: 'M3 11V-11L-8 5H8',
  5: 'M6-11H-5L-6-1Q0-4 4-1Q7 2 6 6Q4 11-1 11Q-5 11-7 8',
  6: 'M5-11Q-7-4-7 4Q-7 11 0 11Q7 11 7 4Q7-2 0-2Q-5-2-7 3',
  7: 'M-7-11H7L-2 11',
  8: 'M0-1Q-6-1-6-6Q-6-11 0-11Q6-11 6-6Q6-1 0-1Q-7-1-7 5Q-7 11 0 11Q7 11 7 5Q7-1 0-1',
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2))

function renderSystem(
  excerpt: ChartPuzzleExcerpt,
  startTick: number,
  endTick: number,
  palette: Palette,
  clipId: string,
): string {
  const spanPx = CHART_EXCERPT_WIDTH - PAD_LEFT - PAD_RIGHT
  const spanTicks = Math.max(1, endTick - startTick)
  const x = (tick: number) => PAD_LEFT + ((tick - startTick) / spanTicks) * spanPx
  const yLane = (key: number) => TOP + ROW * key + ROW / 2
  const centerY = TOP + ROW * 4

  const grid: string[] = []
  for (let k = 0; k < 8; k++) {
    if (k % 2 === 0) {
      grid.push(
        `<rect x="${PAD_LEFT}" y="${yLane(k) - ROW / 2}" width="${spanPx}" height="${ROW}" fill="${palette.band}"/>`,
      )
    }
  }
  for (let k = 0; k < 8; k++) {
    grid.push(
      `<path d="M${PAD_LEFT} ${yLane(k)}H${CHART_EXCERPT_WIDTH - PAD_RIGHT}" stroke="${palette.lane}" stroke-width="2"/>`,
    )
    grid.push(
      `<path transform="translate(34 ${yLane(k)}) scale(1.05)" d="${DIGIT_PATHS[k + 1]}" fill="none" stroke="${palette.ink}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
  }

  const barSet = new Set<number>(excerpt.bars)
  const beatStep = Math.max(1, Math.round(excerpt.resolution / 4))
  for (let t = startTick; t <= endTick; t += beatStep) {
    if (!barSet.has(t)) {
      grid.push(`<path d="M${fmt(x(t))} ${TOP}V${SYSTEM_HEIGHT - TOP}" stroke="${palette.beat}" stroke-width="2"/>`)
    }
  }
  for (const t of barSet) {
    if (t >= startTick && t <= endTick) {
      grid.push(
        `<path d="M${fmt(x(t))} ${TOP - 12}V${SYSTEM_HEIGHT - TOP + 12}" stroke="${palette.bar}" stroke-width="4"/>`,
      )
    }
  }

  const ringClipId = `${clipId}r`
  const body: string[] = []

  // Slides underneath notes
  for (const slide of excerpt.slides) {
    const firstLeg = slide.l[0]
    const lastLeg = slide.l.at(-1)
    if (!firstLeg || !lastLeg) continue
    if (lastLeg.e <= startTick || firstLeg.t >= endTick) continue
    const col = slide.b ? palette.brk : palette.slide
    if (firstLeg.w > 0) {
      body.push(
        `<path d="M${fmt(x(firstLeg.t))} ${yLane(firstLeg.sk)}H${fmt(x(firstLeg.t + firstLeg.w))}" stroke="${col}" stroke-width="5" stroke-dasharray="3 9" stroke-linecap="round" opacity=".8"/>`,
      )
    }
    for (const leg of slide.l) {
      const x0 = x(leg.t + leg.w)
      const x1 = x(leg.e)
      const style = `stroke="${col}" stroke-width="9" fill="none" stroke-linecap="round" opacity=".75"`
      if (leg.s.startsWith('ring')) {
        const dir = leg.s === 'ring_right' ? 1 : -1
        const steps = (dir * (leg.ek - leg.sk) + 8) % 8 || 8
        const y0 = yLane(leg.sk)
        const y1 = y0 + dir * steps * ROW
        const ringPaths = [`<path d="M${fmt(x0)} ${y0}L${fmt(x1)} ${y1}" ${style}/>`]
        // Emit the wrapped copy only when the ring crosses the 8-lane boundary, clipped to exact staff height [TOP, TOP + 8*ROW]
        if (dir === 1 ? leg.sk + steps >= 8 : leg.sk - steps < 0) {
          ringPaths.push(`<path d="M${fmt(x0)} ${y0 - dir * 8 * ROW}L${fmt(x1)} ${y1 - dir * 8 * ROW}" ${style}/>`)
        }
        body.push(`<g clip-path="url(#${ringClipId})">${ringPaths.join('')}</g>`)
      } else if (leg.s === 'fan') {
        for (const offset of [-1, 0, 1]) {
          body.push(`<path d="M${fmt(x0)} ${yLane(leg.sk)}L${fmt(x1)} ${yLane((leg.ek + offset + 8) % 8)}" ${style}/>`)
        }
      } else {
        const midX = (x0 + x1) / 2
        body.push(
          `<path d="M${fmt(x0)} ${yLane(leg.sk)}C${fmt(midX)} ${yLane(leg.sk)} ${fmt(midX)} ${yLane(leg.ek)} ${fmt(x1)} ${yLane(leg.ek)}" ${style}/>`,
        )
      }
    }
    body.push(
      `<circle cx="${fmt(x(lastLeg.e))}" cy="${yLane(lastLeg.ek)}" r="9" fill="${palette.bg}" stroke="${col}" stroke-width="5"/>`,
    )
  }

  const yOfNote = (note: CompactChartNote): number => {
    if (note.p.on === 'button') return yLane(note.p.key)
    if (note.p.area === 'C') return centerY
    return yLane(note.p.index) - (note.p.area === 'D' || note.p.area === 'E' ? ROW / 2 : 0)
  }

  // Keep zero-duration onsets at startTick and holds genuinely overlapping (startTick, endTick); exclude holds ending at startTick
  const visibleNotes = excerpt.notes.filter((note) => note.t < endTick && (note.t >= startTick || note.e > startTick))

  // Chord bars connecting simultaneous onsets (excluding carry-in holds clamped to tick 0)
  const byTick = new Map<number, CompactChartNote[]>()
  for (const note of visibleNotes) {
    if (note.t < startTick || note.ci) continue
    const group = byTick.get(note.t)
    if (group) group.push(note)
    else byTick.set(note.t, [note])
  }
  for (const [tick, group] of byTick) {
    if (group.length > 1) {
      const ys = group.map(yOfNote)
      body.push(
        `<path d="M${fmt(x(tick))} ${Math.min(...ys)}V${Math.max(...ys)}" stroke="${palette.pair}" stroke-width="4"/>`,
      )
    }
  }

  // Notes
  for (const note of visibleNotes) {
    const cx = x(note.t)
    const cy = yOfNote(note)
    const col = note.b
      ? palette.brk
      : note.k.startsWith('touch')
        ? palette.touch
        : note.k === 'hold'
          ? palette.hold
          : note.k === 'star'
            ? palette.slide
            : palette.tap

    if (note.k === 'hold' || note.k === 'touch_hold') {
      const width = Math.max(6, x(note.e) - cx)
      body.push(
        `<rect x="${fmt(cx - 13)}" y="${cy - 13}" width="${fmt(width + 26)}" height="26" rx="13" fill="${col}" fill-opacity=".28" stroke="${col}" stroke-width="5"/>`,
      )
      continue
    }
    if (note.t < startTick) continue

    if (note.x) {
      body.push(`<circle cx="${fmt(cx)}" cy="${cy}" r="20" fill="none" stroke="${col}" stroke-width="3" opacity=".6"/>`)
    }

    if (note.k === 'touch_tap') {
      body.push(
        `<rect x="-10" y="-10" width="20" height="20" rx="3" transform="translate(${fmt(cx)} ${cy}) rotate(45)" fill="${palette.bg}" stroke="${col}" stroke-width="5"/>`,
      )
      if (note.p.on === 'touch' && note.p.area === 'C') {
        body.push(`<circle cx="${fmt(cx)}" cy="${cy}" r="4.5" fill="${col}"/>`)
      }
    } else if (note.k === 'star') {
      body.push(
        `<path transform="translate(${fmt(cx)} ${cy})" d="M0-18L5-5L18 0L5 5L0 18L-5 5L-18 0L-5-5Z" fill="${col}" stroke="${palette.bg}" stroke-width="2"/>`,
      )
    } else if (note.b) {
      body.push(
        `<path transform="translate(${fmt(cx)} ${cy})" d="M-15 0L-7.5-13H7.5L15 0L7.5 13H-7.5Z" fill="${col}" stroke="${palette.bg}" stroke-width="2"/>`,
      )
    } else {
      body.push(`<circle cx="${fmt(cx)}" cy="${cy}" r="13" fill="${col}" stroke="${palette.bg}" stroke-width="2"/>`)
    }
  }

  return `<defs><clipPath id="${clipId}"><rect x="${PAD_LEFT - 24}" y="${TOP - 28}" width="${spanPx + 48}" height="${SYSTEM_HEIGHT - 2 * TOP + 56}"/></clipPath><clipPath id="${ringClipId}"><rect x="${PAD_LEFT}" y="${TOP}" width="${spanPx}" height="${ROW * 8}"/></clipPath></defs>${grid.join('')}<g clip-path="url(#${clipId})">${body.join('')}</g>`
}

/**
 * Renders an abstract horizontal 8-lane SVG for a chart excerpt.
 * Contains zero text elements, zero song/chart IDs, zero measure numbers, and zero BPM markings.
 */
export function renderChartExcerptSvg(
  excerpt: ChartPuzzleExcerpt,
  stage: ChartPuzzleStage,
  theme: ChartPuzzleTheme,
): string {
  const palette = PALETTES[theme]
  const rows: readonly [number, number][] =
    stage === 'core'
      ? [[excerpt.bars[0], excerpt.bars[2]]]
      : [
          [excerpt.bars[0], excerpt.bars[2]],
          [excerpt.bars[2], excerpt.bars[4]],
        ]
  const totalHeight = stage === 'core' ? CHART_EXCERPT_CORE_HEIGHT : CHART_EXCERPT_WIDE_HEIGHT
  const stepY = SYSTEM_HEIGHT - SYSTEM_OVERLAP
  const systems = rows
    .map(
      ([a, b], index) =>
        `<g transform="translate(0 ${index * stepY})">${renderSystem(excerpt, a, b, palette, `cp${index}`)}</g>`,
    )
    .join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CHART_EXCERPT_WIDTH}" height="${totalHeight}" viewBox="0 0 ${CHART_EXCERPT_WIDTH} ${totalHeight}"><rect width="100%" height="100%" fill="${palette.bg}"/>${systems}</svg>`
}

export interface RenderedChartImage {
  readonly png: Buffer
  readonly etag: string
}

/**
 * Rasterizes a chart excerpt SVG into a stripped, metadata-free PNG buffer.
 */
export async function renderChartExcerptPng(
  excerpt: ChartPuzzleExcerpt,
  stage: ChartPuzzleStage,
  theme: ChartPuzzleTheme,
): Promise<RenderedChartImage> {
  const svg = renderChartExcerptSvg(excerpt, stage, theme)
  const png = await sharp(Buffer.from(svg, 'utf8')).png({ palette: true, quality: 90 }).toBuffer()
  const etag = `"${createHash('sha256').update(png).digest('hex').slice(0, 16)}"`
  return { png, etag }
}

/**
 * Bounded LRU cache with in-flight deduplication so concurrent requests for today's chart image render at most once.
 */
export function createChartImageCache(maxEntries = 32) {
  const entries = new Map<string, RenderedChartImage>()
  const inflight = new Map<string, Promise<RenderedChartImage>>()
  let generation = 0

  const getOrRender = async (
    cacheKey: string,
    render: () => Promise<RenderedChartImage>,
  ): Promise<RenderedChartImage> => {
    const hit = entries.get(cacheKey)
    if (hit) {
      // Refresh recency
      entries.delete(cacheKey)
      entries.set(cacheKey, hit)
      return hit
    }

    const pending = inflight.get(cacheKey)
    if (pending) return pending

    const gen = generation
    const work = render()
      .then((image) => {
        if (gen === generation) {
          entries.set(cacheKey, image)
          if (entries.size > maxEntries) {
            const oldest = entries.keys().next().value
            if (oldest !== undefined) entries.delete(oldest)
          }
        }
        return image
      })
      .finally(() => {
        if (inflight.get(cacheKey) === work) inflight.delete(cacheKey)
      })

    inflight.set(cacheKey, work)
    return work
  }

  return {
    getOrRender,
    size: () => entries.size,
    clear: () => {
      generation++
      entries.clear()
      inflight.clear()
    },
  }
}

export type ChartImageCache = ReturnType<typeof createChartImageCache>
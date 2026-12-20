import {
  DEFAULT_EXCERPT_CONFIG,
  type ChartExportDocument,
  type ChartExportNote,
  type ChartExportPlace,
  type ChartPuzzleExcerpt,
  type CompactChartNote,
  type CompactChartSlide,
  type CompactSlideLeg,
  type ExcerptRejectReason,
  type ExcerptSelectionConfig,
} from './types'

export interface NormalizedChartEvent {
  readonly t: number
  readonly end: number
  readonly kind: 'tap' | 'hold' | 'slide' | 'touch'
  readonly place: string
  readonly isBreak: boolean
  readonly isEx: boolean
}

export interface CorpusFrequencyIndex {
  readonly documentCount: number
  /** Number of charts containing each one-beat shape signature */
  readonly beatDf: ReadonlyMap<string, number>
  /** Distinct song IDs containing each 2-bar core signature */
  readonly coreSongIds: ReadonlyMap<string, ReadonlySet<string>>
}

export interface EvaluatedWindow {
  readonly barIndex: number
  readonly a: number
  readonly m1: number
  readonly b: number
  readonly m2: number
  readonly w1: number
  readonly coreCount: number
  readonly wideCount: number
  readonly nps: number
  readonly coreSeconds: number
  readonly wideSeconds: number
  readonly distinctKinds: number
  readonly meanBeatIdf: number
  readonly startFraction: number
  readonly chartShare: number
}

export type WindowEvaluationResult =
  | { readonly accepted: true; readonly window: EvaluatedWindow }
  | { readonly accepted: false; readonly reasons: readonly ExcerptRejectReason[] }

export interface ChartSelectionResult {
  readonly excerpts: readonly ChartPuzzleExcerpt[]
  readonly acceptedWindows: number
  readonly evaluatedWindows: number
  readonly rejectedByReason: Readonly<Partial<Record<ExcerptRejectReason, number>>>
}

const kindOfNote = (note: ChartExportNote): NormalizedChartEvent['kind'] =>
  note.kind === 'touch_tap' || note.kind === 'touch_hold' ? 'touch' : note.kind === 'star' ? 'tap' : note.kind

const placeKeyOf = (place: ChartExportPlace): string =>
  place.on === 'button' ? `k${place.key}` : `${place.area}${place.index}`

export function collectChartEvents(doc: ChartExportDocument): NormalizedChartEvent[] {
  const list: NormalizedChartEvent[] = doc.notes.map((note) => ({
    t: note.tick,
    end: Math.max(note.tick, note.end_tick),
    kind: kindOfNote(note),
    place: placeKeyOf(note.place),
    isBreak: note.is_break,
    isEx: note.is_ex,
  }))

  for (const slide of doc.slides) {
    const firstLeg = slide.legs[0]
    const lastLeg = slide.legs.at(-1)
    if (!firstLeg || !lastLeg) continue
    list.push({
      t: firstLeg.tick,
      end: Math.max(firstLeg.tick, lastLeg.end_tick),
      kind: 'slide',
      place: `s${slide.legs.map((leg) => `${leg.start_key}${leg.code}${leg.end_key}`).join('')}`,
      isBreak: slide.is_break,
      isEx: false,
    })
  }

  return list.sort((a, b) => a.t - b.t || (a.place < b.place ? -1 : a.place > b.place ? 1 : 0))
}

const lowerBound = (events: readonly NormalizedChartEvent[], tick: number): number => {
  let lo = 0
  let hi = events.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (events[mid]!.t < tick) lo = mid + 1
    else hi = mid
  }
  return lo
}

const sliceOnsets = (events: readonly NormalizedChartEvent[], startTick: number, endTick: number) =>
  events.slice(lowerBound(events, startTick), lowerBound(events, endTick))

const eventSignature = (events: readonly NormalizedChartEvent[], originTick: number): string =>
  events.map((e) => `${e.t - originTick}${e.kind.slice(0, 2)}${e.place}`).join(' ')

export function secondsAtTick(doc: ChartExportDocument): (tick: number) => number {
  const { tempos, resolution } = doc.timing
  return (tick: number) => {
    let idx = 0
    for (let i = 0; i < tempos.length && tempos[i]!.tick <= tick; i++) idx = i
    const tempo = tempos[idx]
    if (!tempo || tempo.bpm <= 0) return 0
    return tempo.seconds + ((tick - tempo.tick) * 240) / tempo.bpm / resolution
  }
}

/**
 * Longest interval inside `[startTick, endTick]` with neither an object onset nor an ongoing hold/slide.
 *
 * A hold or slide that starts before or inside the window fills the time while it is active, so sustained holds
 * do not falsely trigger `long_gap`.
 */
export function maxUnfilledGapTicks(
  events: readonly NormalizedChartEvent[],
  startTick: number,
  endTick: number,
): number {
  if (endTick <= startTick) return 0
  const intervals: [number, number][] = [
    [startTick, startTick],
    [endTick, endTick],
  ]

  for (const event of events) {
    if (event.end < startTick || event.t > endTick) continue
    if (event.t >= startTick && event.t <= endTick) {
      intervals.push([event.t, event.t])
    }
    if (event.end > event.t) {
      const clampedStart = Math.max(startTick, event.t)
      const clampedEnd = Math.min(endTick, event.end)
      if (clampedEnd > clampedStart) intervals.push([clampedStart, clampedEnd])
    }
  }

  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let maxGap = 0
  let cursor = startTick
  for (const [s, e] of intervals) {
    if (s > cursor) maxGap = Math.max(maxGap, s - cursor)
    if (e > cursor) cursor = e
  }
  if (endTick > cursor) maxGap = Math.max(maxGap, endTick - cursor)
  return maxGap
}

export function buildCorpusFrequencyIndex(docs: readonly ChartExportDocument[]): CorpusFrequencyIndex {
  const beatDf = new Map<string, number>()
  const coreSongIds = new Map<string, Set<string>>()

  for (const doc of docs) {
    const events = collectChartEvents(doc)
    const beatTicks = Math.max(1, Math.round(doc.timing.resolution / 4))
    const bars = doc.timing.bar_lines
    const seenBeats = new Set<string>()
    const seenCores = new Set<string>()

    // Align beat slices to each bar's start so non-4/4 measures (3/4, 7/8, etc.) match evaluateWindow
    for (let i = 0; i + 1 < bars.length; i++) {
      const barStart = bars[i]!.tick
      const barEnd = bars[i + 1]!.tick
      for (let t = barStart; t < barEnd; t += beatTicks) {
        const beatEvents = sliceOnsets(events, t, Math.min(barEnd, t + beatTicks))
        if (beatEvents.length > 0) seenBeats.add(eventSignature(beatEvents, t))
      }
    }

    // Index 2-bar cores from bar_lines so non-4/4 charts cannot bypass `not_unique`
    for (let i = 0; i + 2 < bars.length; i++) {
      const a = bars[i]!.tick
      const b = bars[i + 2]!.tick
      const coreEvents = sliceOnsets(events, a, b)
      if (coreEvents.length > 0) seenCores.add(eventSignature(coreEvents, a))
    }

    for (const sig of seenBeats) {
      beatDf.set(sig, (beatDf.get(sig) ?? 0) + 1)
    }
    for (const sig of seenCores) {
      let songIds = coreSongIds.get(sig)
      if (!songIds) {
        songIds = new Set()
        coreSongIds.set(sig, songIds)
      }
      songIds.add(doc.sheet.song_id)
    }
  }

  return {
    documentCount: Math.max(1, docs.length),
    beatDf,
    coreSongIds,
  }
}

export function evaluateWindow(
  doc: ChartExportDocument,
  events: readonly NormalizedChartEvent[],
  barIndex: number,
  corpus: CorpusFrequencyIndex,
  config: ExcerptSelectionConfig = DEFAULT_EXCERPT_CONFIG,
): WindowEvaluationResult {
  const bars = doc.timing.bar_lines
  const a = bars[barIndex]!.tick
  const m1 = bars[barIndex + 1]!.tick
  const b = bars[barIndex + 2]!.tick
  const m2 = bars[barIndex + 3]!.tick
  const w1 = bars[barIndex + 4]!.tick

  const sec = secondsAtTick(doc)
  const firstTick = events[0]!.t
  const lastTick = events.at(-1)!.t
  const activeStartSec = sec(firstTick)
  const activeEndSec = sec(lastTick)
  const activeSpanSec = Math.max(0.001, activeEndSec - activeStartSec)
  const chartAverageNps = events.length / activeSpanSec

  const core = sliceOnsets(events, a, b)
  const bar1 = sliceOnsets(events, a, m1)
  const bar2 = sliceOnsets(events, m1, b)
  const bar3 = sliceOnsets(events, b, m2)
  const bar4 = sliceOnsets(events, m2, w1)
  const serialized = extractExcerptObjects(doc, a, w1)
  const serializedCount = serialized.notes.length + serialized.slides.length

  const sa = sec(a)
  const sb = sec(b)
  const sw1 = sec(w1)
  const coreSeconds = sb - sa
  const wideSeconds = sw1 - sa
  const startFraction = (sa - activeStartSec) / activeSpanSec
  const endFraction = (sw1 - activeStartSec) / activeSpanSec

  const reasons: ExcerptRejectReason[] = []

  if (startFraction < config.minStartFraction) reasons.push('intro')
  if (endFraction > config.maxEndFraction) reasons.push('outro')

  if (core.length < config.coreMinObjects) {
    reasons.push('too_few_notes')
  } else if (bar1.length < config.coreBarMinObjects || bar2.length < config.coreBarMinObjects) {
    reasons.push('empty_bar')
  }

  if (bar3.length < config.continuationBarMinObjects || bar4.length < config.continuationBarMinObjects) {
    reasons.push('thin_context')
  }

  if (maxUnfilledGapTicks(events, a, b) > config.maxUnfilledGapTicks) {
    reasons.push('long_gap')
  }

  const nps = coreSeconds > 0 ? core.length / coreSeconds : 0
  if (nps < config.minCoreNps) reasons.push('sparse')
  if (nps < chartAverageNps * config.minRelativeNps) reasons.push('below_average')

  const kinds = new Set<string>(core.map((e) => e.kind))
  if (core.some((e) => e.isBreak)) kinds.add('break')
  if (kinds.size < config.minDistinctKinds) reasons.push('one_kind')

  const places = new Set(core.map((e) => e.place))
  if (places.size < config.minDistinctPlaces) reasons.push('few_places')

  const baseTempo = [...doc.timing.tempos].reverse().find((t) => t.tick <= a)?.bpm ?? doc.timing.tempos[0]?.bpm ?? 0
  const insideTempos = doc.timing.tempos.filter((t) => t.tick > a && t.tick < w1).map((t) => t.bpm)
  if (baseTempo <= 0 || insideTempos.some((bpm) => Math.abs(bpm / baseTempo - 1) > config.maxTempoDeviation)) {
    reasons.push('tempo_change')
  }

  if (coreSeconds < config.minCoreSeconds || coreSeconds > config.maxCoreSeconds) {
    reasons.push('duration')
  }

  const chartShare = serializedCount / Math.max(1, events.length)
  if (chartShare > config.maxChartShare) {
    reasons.push('too_much_of_chart')
  }

  const sharedSongs = corpus.coreSongIds.get(eventSignature(core, a))
  if (sharedSongs && [...sharedSongs].some((songId) => songId !== doc.sheet.song_id)) {
    reasons.push('not_unique')
  }

  if (reasons.length > 0) {
    return { accepted: false, reasons }
  }

  const beatTicks = Math.max(1, Math.round(doc.timing.resolution / 4))
  let idfSum = 0
  let nonEmptyBeats = 0
  for (const [barStart, barEnd] of [
    [a, m1],
    [m1, b],
  ] as const) {
    for (let t = barStart; t < barEnd; t += beatTicks) {
      const beatEvents = sliceOnsets(events, t, Math.min(barEnd, t + beatTicks))
      if (beatEvents.length > 0) {
        const df = corpus.beatDf.get(eventSignature(beatEvents, t)) ?? 1
        idfSum += Math.log(corpus.documentCount / Math.max(1, df))
        nonEmptyBeats++
      }
    }
  }

  return {
    accepted: true,
    window: {
      barIndex,
      a,
      m1,
      b,
      m2,
      w1,
      coreCount: core.length,
      wideCount: serializedCount,
      nps,
      coreSeconds,
      wideSeconds,
      distinctKinds: kinds.size,
      meanBeatIdf: idfSum / Math.max(1, nonEmptyBeats),
      startFraction,
      chartShare,
    },
  }
}

const percentileRank = <T>(items: readonly T[], valueOf: (item: T) => number): ((item: T) => number) => {
  const sorted = items.map(valueOf).sort((x, y) => x - y)
  return (item: T) => {
    if (sorted.length <= 1) return 1
    const v = valueOf(item)
    let lastIdx = 0
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i]! <= v) lastIdx = i
    }
    return lastIdx / (sorted.length - 1)
  }
}

function extractExcerptObjects(
  doc: ChartExportDocument,
  a: number,
  w1: number,
): { readonly notes: CompactChartNote[]; readonly slides: CompactChartSlide[] } {
  const wideSpan = w1 - a
  const notes: CompactChartNote[] = []

  for (const note of doc.notes) {
    const isHold = note.kind === 'hold' || note.kind === 'touch_hold'
    const inWindow = isHold ? (note.tick >= a || note.end_tick > a) && note.tick < w1 : note.tick >= a && note.tick < w1
    if (!inWindow) continue
    const carriedIn = isHold && note.tick < a
    const t = carriedIn ? 0 : note.tick - a
    const e = Math.min(wideSpan, Math.max(t, note.end_tick - a))
    notes.push({
      t,
      e,
      k: note.kind,
      p: note.place,
      ...(note.is_break ? { b: true as const } : {}),
      ...(note.is_ex ? { x: true as const } : {}),
      ...(carriedIn ? { ci: true as const } : {}),
    })
  }

  const slides: CompactChartSlide[] = []
  for (const slide of doc.slides) {
    const keptLegs: CompactSlideLeg[] = []
    for (const leg of slide.legs) {
      const travelStart = leg.tick + leg.wait_ticks
      // Drop legs whose travel starts before bar 0 or finishes past bar 4 so source timing and geometry outside the 4 bars never enter the pool
      if (leg.tick >= w1 || travelStart < a || travelStart >= w1 || leg.end_tick <= a || leg.end_tick > w1) {
        continue
      }
      const t = Math.max(0, leg.tick - a)
      const w = travelStart - a - t
      const e = leg.end_tick - a
      if (w < 0 || e < t + w || e > wideSpan) continue
      keptLegs.push({
        t,
        w,
        e,
        s: leg.shape,
        sk: leg.start_key,
        ek: leg.end_key,
      })
    }
    if (keptLegs.length > 0) {
      slides.push({
        ...(slide.is_break ? { b: true as const } : {}),
        l: keptLegs,
      })
    }
  }

  return { notes, slides }
}

export function extractRebasedExcerpt(doc: ChartExportDocument, window: EvaluatedWindow): ChartPuzzleExcerpt {
  const { a, m1, b, m2, w1 } = window
  const { notes, slides } = extractExcerptObjects(doc, a, w1)

  return {
    resolution: doc.timing.resolution,
    bars: [0, m1 - a, b - a, m2 - a, w1 - a],
    notes,
    slides,
  }
}

export function selectExcerptsForChart(
  doc: ChartExportDocument,
  corpus: CorpusFrequencyIndex,
  config: ExcerptSelectionConfig = DEFAULT_EXCERPT_CONFIG,
): ChartSelectionResult {
  const events = collectChartEvents(doc)
  const bars = doc.timing.bar_lines
  const rejectedByReason: Partial<Record<ExcerptRejectReason, number>> = {}
  const accepted: EvaluatedWindow[] = []
  let evaluatedWindows = 0

  if (events.length === 0 || bars.length < 5) {
    return { excerpts: [], acceptedWindows: 0, evaluatedWindows: 0, rejectedByReason }
  }

  const firstTick = events[0]!.t
  const lastTick = events.at(-1)!.t

  for (let i = 0; i + 4 < bars.length; i++) {
    const a = bars[i]!.tick
    const w1 = bars[i + 4]!.tick
    if (a < firstTick || w1 > lastTick) continue
    evaluatedWindows++
    const result = evaluateWindow(doc, events, i, corpus, config)
    if (result.accepted) {
      accepted.push(result.window)
    } else {
      for (const reason of result.reasons) {
        rejectedByReason[reason] = (rejectedByReason[reason] ?? 0) + 1
      }
    }
  }

  const npsRank = percentileRank(accepted, (w) => w.nps)
  const idfRank = percentileRank(accepted, (w) => w.meanBeatIdf)

  const scored = accepted
    .map((window) => ({
      window,
      score: 0.45 * npsRank(window) + 0.35 * idfRank(window) + (0.2 * (Math.min(window.distinctKinds, 4) - 1)) / 3,
    }))
    .sort((x, y) => y.score - x.score || x.window.barIndex - y.window.barIndex)

  const picked: EvaluatedWindow[] = []
  for (const { window } of scored) {
    if (picked.length >= config.maxExcerptsPerSong) break
    if (picked.every((other) => Math.abs(other.barIndex - window.barIndex) >= config.minBarSeparation)) {
      picked.push(window)
    }
  }

  return {
    excerpts: picked.map((window) => extractRebasedExcerpt(doc, window)),
    acceptedWindows: accepted.length,
    evaluatedWindows,
    rejectedByReason,
  }
}
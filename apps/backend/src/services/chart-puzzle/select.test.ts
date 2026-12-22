import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vite-plus/test'
import { computePoolHash, decryptChartPuzzlePool, encryptChartPuzzlePool, parsePoolKey } from './pool'
import {
  buildCorpusFrequencyIndex,
  collectChartEvents,
  evaluateWindow,
  extractRebasedExcerpt,
  maxUnfilledGapTicks,
  selectExcerptsForChart,
} from './select'
import {
  DEFAULT_EXCERPT_CONFIG,
  type ChartExportDocument,
  type ChartExportNote,
  type ChartExportSlide,
  type ChartPuzzlePool,
  type ExcerptRejectReason,
} from './types'

const RES = 384

/**
 * Helper to synthesize a realistic multi-bar chart completely from scratch (zero official chart data).
 * Builds `totalBars` bars at `bpm`, placing filler notes across the chart so active duration and chart average density
 * are well-defined, then lets each test inject a custom 4-bar target region at `targetBar`.
 */
function buildSyntheticChart({
  songId = 'dsng_synth00001',
  totalBars = 60,
  bpm = 150,
  fillerPerBar = 8,
  extraTempos = [],
  notes = [],
  slides = [],
  clearBars = [],
}: {
  songId?: string
  totalBars?: number
  bpm?: number
  fillerPerBar?: number
  extraTempos?: { tick: number; bpm: number }[]
  notes?: ChartExportNote[]
  slides?: ChartExportSlide[]
  clearBars?: number[]
} = {}): ChartExportDocument {
  const clearSet = new Set(clearBars)
  const rawTempos = [{ tick: 0, bpm }, ...extraTempos].sort((a, b) => a.tick - b.tick)
  const tempos: { tick: number; seconds: number; bpm: number }[] = []
  let accSec = 0
  for (let i = 0; i < rawTempos.length; i++) {
    const cur = rawTempos[i]!
    if (i > 0) {
      const prev = rawTempos[i - 1]!
      accSec += ((cur.tick - prev.tick) * 240) / prev.bpm / RES
    }
    tempos.push({ tick: cur.tick, seconds: accSec, bpm: cur.bpm })
  }

  const secAt = (tick: number) => {
    let idx = 0
    for (let i = 0; i < tempos.length && tempos[i]!.tick <= tick; i++) idx = i
    const t = tempos[idx]!
    return t.seconds + ((tick - t.tick) * 240) / t.bpm / RES
  }

  const bar_lines = Array.from({ length: totalBars + 1 }, (_, bar) => {
    const tick = bar * RES
    return { measure: bar + 1, tick, seconds: secAt(tick) }
  })

  const allNotes: ChartExportNote[] = []
  for (let bar = 0; bar < totalBars; bar++) {
    if (clearSet.has(bar)) continue
    const step = Math.max(24, Math.floor(RES / Math.max(1, fillerPerBar)))
    for (let k = 0; k < fillerPerBar; k++) {
      const tick = bar * RES + k * step
      allNotes.push({
        tick,
        end_tick: tick,
        kind: 'tap',
        place: { on: 'button', key: (bar + k) % 8 },
        is_break: false,
        is_ex: false,
      })
    }
  }

  allNotes.push(...notes)
  allNotes.sort((a, b) => a.tick - b.tick)

  const allSlides = [...slides].sort((a, b) => a.legs[0]!.tick - b.legs[0]!.tick)
  const endTick = Math.max(
    totalBars * RES,
    ...allNotes.map((n) => n.end_tick),
    ...allSlides.map((s) => s.legs.at(-1)!.end_tick),
  )

  return {
    schema_version: 1,
    sheet: {
      song_id: songId,
      type: 'dx',
      difficulty: 'master',
      level: '13+',
      internal_level_value: 13.7,
    },
    timing: {
      resolution: RES,
      tempos,
      bar_lines,
      end_tick: endTick,
    },
    notes: allNotes,
    slides: allSlides,
  }
}

/** Builds a rich 2-bar core + 2-bar continuation starting at `startBar` that passes every check. */
function makePassingSegment(startBar: number, keyOffset = 0): { notes: ChartExportNote[]; slides: ChartExportSlide[] } {
  const base = startBar * RES
  const notes: ChartExportNote[] = []
  // Bar 1 & Bar 2 (core): 16 notes across 6+ buttons with taps, holds, break, EX
  for (let i = 0; i < 16; i++) {
    const tick = base + i * 48
    const isHold = i === 2 || i === 10
    const endTick = isHold ? tick + 96 : tick
    notes.push({
      tick,
      end_tick: endTick,
      kind: isHold ? 'hold' : 'tap',
      place: { on: 'button', key: (i + keyOffset) % 8 },
      is_break: i === 7 || i === 15,
      is_ex: i === 4,
    })
  }
  // Bar 3 & Bar 4 (continuation): 8 notes (4 per bar)
  for (let i = 0; i < 8; i++) {
    const tick = base + 2 * RES + i * 96
    notes.push({
      tick,
      end_tick: tick,
      kind: 'tap',
      place: { on: 'button', key: (i * 2 + keyOffset) % 8 },
      is_break: false,
      is_ex: false,
    })
  }
  const slides: ChartExportSlide[] = [
    {
      is_break: false,
      legs: [
        {
          tick: base + 96,
          wait_ticks: 48,
          end_tick: base + 240,
          shape: 'straight',
          code: 'SI_',
          start_key: keyOffset % 8,
          end_key: (keyOffset + 4) % 8,
        },
      ],
    },
  ]
  return { notes, slides }
}

const evaluateAt = (doc: ChartExportDocument, barIndex: number, extraCorpus: ChartExportDocument[] = []) => {
  const corpus = buildCorpusFrequencyIndex([doc, ...extraCorpus])
  const events = collectChartEvents(doc)
  return evaluateWindow(doc, events, barIndex, corpus, DEFAULT_EXCERPT_CONFIG)
}

const expectRejectedFor = (
  doc: ChartExportDocument,
  barIndex: number,
  expectedReason: ExcerptRejectReason,
  extraCorpus: ChartExportDocument[] = [],
) => {
  const result = evaluateAt(doc, barIndex, extraCorpus)
  expect(result.accepted).toBe(false)
  const reasons = result.accepted ? [] : result.reasons
  expect(reasons).toContain(expectedReason)
}

describe('chart-puzzle excerpt selection — synthetic accept corpus (5 cases)', () => {
  it('accept_dense_mixed_climax: accepts a mid-chart high-density mixed segment', () => {
    const seg = makePassingSegment(25)
    const doc = buildSyntheticChart({ clearBars: [25, 26, 27, 28], ...seg })
    const result = evaluateAt(doc, 25)
    expect(result.accepted).toBe(true)
  })

  it('accept_touch_waterfall: accepts a DX touch waterfall spanning areas A/B/C/D/E', () => {
    const base = 24 * RES
    const areas = ['A', 'B', 'C', 'D', 'E'] as const
    const notes: ChartExportNote[] = []
    for (let i = 0; i < 16; i++) {
      const tick = base + i * 48
      const isTouch = i % 2 === 1
      notes.push({
        tick,
        end_tick: tick,
        kind: isTouch ? 'touch_tap' : 'tap',
        place: isTouch ? { on: 'touch', area: areas[i % areas.length]!, index: i % 8 } : { on: 'button', key: i % 8 },
        is_break: i === 14,
        is_ex: false,
      })
    }
    for (let i = 0; i < 8; i++) {
      const tick = base + 2 * RES + i * 96
      notes.push({
        tick,
        end_tick: tick,
        kind: 'tap',
        place: { on: 'button', key: i % 8 },
        is_break: false,
        is_ex: false,
      })
    }
    const doc = buildSyntheticChart({ clearBars: [24, 25, 26, 27], notes })
    const result = evaluateAt(doc, 24)
    expect(result.accepted).toBe(true)
  })

  it('accept_hold_bridged_gap: accepts >192-tick onset gap when an ongoing hold spans it', () => {
    const base = 24 * RES
    const notes: ChartExportNote[] = [
      // Dense opening in bar 1, then a long hold spanning 288 ticks (> 192) across the middle
      ...Array.from({ length: 6 }, (_, i) => ({
        tick: base + i * 24,
        end_tick: base + i * 24,
        kind: 'tap' as const,
        place: { on: 'button' as const, key: i % 8 },
        is_break: false,
        is_ex: false,
      })),
      {
        tick: base + 144,
        end_tick: base + 480,
        kind: 'hold' as const,
        place: { on: 'button' as const, key: 6 },
        is_break: false,
        is_ex: false,
      },
      // Dense finish in bar 2 after tick 480 (gap between onsets 144..480 is 336 > 192, but fully held!)
      ...Array.from({ length: 8 }, (_, i) => ({
        tick: base + 480 + i * 32,
        end_tick: base + 480 + i * 32,
        kind: 'tap' as const,
        place: { on: 'button' as const, key: (i + 2) % 8 },
        is_break: i === 7,
        is_ex: false,
      })),
      // Continuation bars 3 & 4
      ...Array.from({ length: 8 }, (_, i) => ({
        tick: base + 2 * RES + i * 96,
        end_tick: base + 2 * RES + i * 96,
        kind: 'tap' as const,
        place: { on: 'button' as const, key: i % 8 },
        is_break: false,
        is_ex: false,
      })),
    ]
    const doc = buildSyntheticChart({ clearBars: [24, 25, 26, 27], notes })
    const events = collectChartEvents(doc)
    expect(maxUnfilledGapTicks(events, base, base + 2 * RES)).toBeLessThanOrEqual(192)
    expect(evaluateAt(doc, 24).accepted).toBe(true)
  })

  it('accept_slide_bridged_gap: accepts >192-tick onset gap when an active slide travels across it', () => {
    const base = 24 * RES
    const notes: ChartExportNote[] = [
      ...Array.from({ length: 6 }, (_, i) => ({
        tick: base + i * 24,
        end_tick: base + i * 24,
        kind: 'tap' as const,
        place: { on: 'button' as const, key: i % 8 },
        is_break: false,
        is_ex: false,
      })),
      {
        tick: base + 144,
        end_tick: base + 144,
        kind: 'star' as const,
        place: { on: 'button' as const, key: 0 },
        is_break: false,
        is_ex: false,
      },
      ...Array.from({ length: 8 }, (_, i) => ({
        tick: base + 480 + i * 32,
        end_tick: base + 480 + i * 32,
        kind: 'tap' as const,
        place: { on: 'button' as const, key: (i + 1) % 8 },
        is_break: false,
        is_ex: false,
      })),
      ...Array.from({ length: 8 }, (_, i) => ({
        tick: base + 2 * RES + i * 96,
        end_tick: base + 2 * RES + i * 96,
        kind: 'tap' as const,
        place: { on: 'button' as const, key: i % 8 },
        is_break: false,
        is_ex: false,
      })),
    ]
    const slides: ChartExportSlide[] = [
      {
        is_break: false,
        legs: [
          {
            tick: base + 144,
            wait_ticks: 48,
            end_tick: base + 480,
            shape: 'ring_right',
            code: 'SCR',
            start_key: 0,
            end_key: 6,
          },
        ],
      },
    ]
    const doc = buildSyntheticChart({ clearBars: [24, 25, 26, 27], notes, slides })
    const events = collectChartEvents(doc)
    expect(maxUnfilledGapTicks(events, base, base + 2 * RES)).toBeLessThanOrEqual(192)
    expect(evaluateAt(doc, 24).accepted).toBe(true)
  })

  it('accept_multi_excerpt_spaced: selects up to 3 rebased excerpts spaced >= 8 bars apart and drops closer neighbors', () => {
    const s1 = makePassingSegment(12, 0)
    const s2 = makePassingSegment(26, 3)
    const s3 = makePassingSegment(40, 5)
    const doc = buildSyntheticChart({
      totalBars: 60,
      clearBars: [12, 13, 14, 15, 26, 27, 28, 29, 40, 41, 42, 43],
      notes: [...s1.notes, ...s2.notes, ...s3.notes],
      slides: [...s1.slides, ...s2.slides, ...s3.slides],
    })
    const corpus = buildCorpusFrequencyIndex([doc])
    const selected = selectExcerptsForChart(doc, corpus, DEFAULT_EXCERPT_CONFIG)
    expect(selected.excerpts).toHaveLength(3)
    for (const excerpt of selected.excerpts) {
      expect(excerpt.bars[0]).toBe(0)
      expect(excerpt.bars[4]).toBe(4 * RES)
      expect(excerpt.notes.length).toBeGreaterThanOrEqual(12)
    }

    // Two qualifying segments only 4 bars apart (< minBarSeparation = 8) must yield only 1 excerpt,
    // and tick rebasing keeps pre-window active holds (t < 0, e > 0) while dropping holds ending at e === 0.
    const closeA = makePassingSegment(20, 1)
    const closeB = makePassingSegment(24, 2)
    const preEndedHold: ChartExportNote = {
      tick: 20 * RES - 96,
      end_tick: 20 * RES,
      kind: 'hold',
      place: { on: 'button', key: 7 },
      is_break: false,
      is_ex: false,
    }
    const overlappingHold: ChartExportNote = {
      tick: 20 * RES - 48,
      end_tick: 20 * RES + 48,
      kind: 'hold',
      place: { on: 'button', key: 6 },
      is_break: false,
      is_ex: false,
    }
    const closeDoc = buildSyntheticChart({
      totalBars: 60,
      fillerPerBar: 4,
      clearBars: [20, 21, 22, 23, 24, 25, 26, 27],
      notes: [preEndedHold, overlappingHold, ...closeA.notes, ...closeB.notes],
      slides: [...closeA.slides, ...closeB.slides],
    })
    const closeCorpus = buildCorpusFrequencyIndex([closeDoc])
    const closeSelected = selectExcerptsForChart(closeDoc, closeCorpus, {
      ...DEFAULT_EXCERPT_CONFIG,
      // Limit to one segment window pair by checking separation directly
      minBarSeparation: 8,
    })
    const closeExcerpts = closeSelected.excerpts
    expect(closeExcerpts).toHaveLength(1)
    // Verify the kept excerpt never contains negative ticks or zero-overlap pre-window holds
    expect(closeExcerpts[0]!.notes.every((n) => n.t >= 0 && n.e <= 4 * RES)).toBe(true)
    // Verify extractRebasedExcerpt clamps overlapping pre-window holds to t=0 with ci=true and drops holds ending at bar 0
    const evalBar20 = evaluateWindow(closeDoc, collectChartEvents(closeDoc), 20, closeCorpus, DEFAULT_EXCERPT_CONFIG)
    expect(evalBar20.accepted).toBe(true)
    const rebased = evalBar20.accepted ? extractRebasedExcerpt(closeDoc, evalBar20.window) : null
    expect(
      rebased?.notes.some((n) => n.t === 0 && n.e === 48 && n.ci === true && n.p.on === 'button' && n.p.key === 6),
    ).toBe(true)
    expect(rebased?.notes.some((n) => n.p.on === 'button' && n.p.key === 7 && n.k === 'hold')).toBe(false)
  })

  it('clamps carry-in/carry-out holds and drops out-of-window slide legs through the default selector', () => {
    const startBar = 24
    const base = startBar * RES
    const wideEnd = (startBar + 4) * RES
    const seg = makePassingSegment(startBar, 0)
    const carryInHold: ChartExportNote = {
      tick: base - 192,
      end_tick: base + 64,
      kind: 'hold',
      place: { on: 'button', key: 5 },
      is_break: false,
      is_ex: false,
    }
    const carryOutHold: ChartExportNote = {
      tick: wideEnd - 96,
      end_tick: wideEnd + 240,
      kind: 'hold',
      place: { on: 'button', key: 7 },
      is_break: false,
      is_ex: false,
    }
    const crossingChain: ChartExportSlide = {
      is_break: true,
      legs: [
        // Leg 1: wholly inside bar 4 — must be preserved
        {
          tick: base + 3 * RES + 48,
          wait_ticks: 48,
          end_tick: base + 3 * RES + 288,
          shape: 'straight',
          code: 'SI_',
          start_key: 1,
          end_key: 5,
        },
        // Leg 2: crosses bar 4 boundary — must be dropped so post-window timing/geometry stay out of pool
        {
          tick: base + 3 * RES + 288,
          wait_ticks: 0,
          end_tick: wideEnd + 96,
          shape: 'straight',
          code: 'SI_',
          start_key: 5,
          end_key: 2,
        },
        // Leg 3: wholly beyond bar 4 — must be dropped
        {
          tick: wideEnd + 96,
          wait_ticks: 0,
          end_tick: wideEnd + 288,
          shape: 'ring_right',
          code: 'SCR',
          start_key: 2,
          end_key: 6,
        },
      ],
    }

    const doc = buildSyntheticChart({
      totalBars: 60,
      fillerPerBar: 6,
      clearBars: [startBar, startBar + 1, startBar + 2, startBar + 3],
      notes: [carryInHold, carryOutHold, ...seg.notes],
      slides: [...seg.slides, crossingChain],
    })
    const corpus = buildCorpusFrequencyIndex([doc])
    const result = evaluateWindow(doc, collectChartEvents(doc), startBar, corpus, DEFAULT_EXCERPT_CONFIG)
    expect(result.accepted).toBe(true)
    const excerpt = result.accepted ? extractRebasedExcerpt(doc, result.window) : null
    expect(excerpt).not.toBeNull()
    expect(excerpt!.notes.length + excerpt!.slides.length).toBe(result.accepted ? result.window.wideCount : -1)

    // Carry-in hold clamped to t=0 with ci=true; original -192 tick stripped
    expect(
      excerpt!.notes.some((n) => n.t === 0 && n.e === 64 && n.ci === true && n.p.on === 'button' && n.p.key === 5),
    ).toBe(true)
    // Carry-out hold clamped to e=4*RES; original +240 overshoot stripped
    expect(
      excerpt!.notes.some((n) => n.t === 4 * RES - 96 && n.e === 4 * RES && n.p.on === 'button' && n.p.key === 7),
    ).toBe(true)
    // Crossing chain keeps only the in-window first leg
    const chain = excerpt!.slides.find((s) => s.b === true)
    expect(chain?.l).toHaveLength(1)
    expect(chain?.l[0]).toEqual({
      t: 3 * RES + 48,
      w: 48,
      e: 3 * RES + 288,
      s: 'straight',
      sk: 1,
      ek: 5,
    })

    // Also verify through selectExcerptsForChart that every selected excerpt obeys [0, bars[4]]
    const selected = selectExcerptsForChart(doc, corpus, DEFAULT_EXCERPT_CONFIG)
    expect(selected.excerpts.length).toBeGreaterThanOrEqual(1)
    for (const ex of selected.excerpts) {
      const span = ex.bars[4]
      expect(ex.notes.every((n) => n.t >= 0 && n.t <= n.e && n.e <= span)).toBe(true)
      expect(ex.slides.every((s) => s.l.every((l) => l.t >= 0 && l.w >= 0 && l.t + l.w <= l.e && l.e <= span))).toBe(
        true,
      )
    }
  })
})

describe('chart-puzzle excerpt selection — synthetic reject corpus (15 cases)', () => {
  it('reject_intro: rejects window starting in the first 10% of the chart', () => {
    const seg = makePassingSegment(2)
    const doc = buildSyntheticChart({ clearBars: [2, 3, 4, 5], ...seg })
    expectRejectedFor(doc, 2, 'intro')
  })

  it('reject_outro: rejects 4-bar wide window ending in the last 5% of the chart', () => {
    const seg = makePassingSegment(55)
    const doc = buildSyntheticChart({ totalBars: 60, clearBars: [55, 56, 57, 58], ...seg })
    expectRejectedFor(doc, 55, 'outro')
  })

  it('reject_too_few_notes: rejects core with fewer than 12 objects', () => {
    const base = 24 * RES
    const notes: ChartExportNote[] = Array.from({ length: 10 }, (_, i) => ({
      tick: base + i * 72,
      end_tick: base + i * 72,
      kind: i % 2 === 0 ? 'tap' : 'hold',
      place: { on: 'button', key: i % 8 },
      is_break: false,
      is_ex: false,
    }))
    const doc = buildSyntheticChart({ clearBars: [24, 25], notes })
    expectRejectedFor(doc, 24, 'too_few_notes')
  })

  it('reject_empty_bar: rejects core with >= 12 objects total but < 4 in bar 2', () => {
    const base = 24 * RES
    const notes: ChartExportNote[] = [
      ...Array.from({ length: 12 }, (_, i) => ({
        tick: base + i * 32,
        end_tick: base + i * 32,
        kind: i % 2 === 0 ? ('tap' as const) : ('hold' as const),
        place: { on: 'button' as const, key: i % 8 },
        is_break: false,
        is_ex: false,
      })),
      ...Array.from({ length: 2 }, (_, i) => ({
        tick: base + RES + i * 128,
        end_tick: base + RES + i * 128,
        kind: 'tap' as const,
        place: { on: 'button' as const, key: i },
        is_break: false,
        is_ex: false,
      })),
    ]
    const doc = buildSyntheticChart({ clearBars: [24, 25], notes })
    expectRejectedFor(doc, 24, 'empty_bar')
  })

  it('reject_thin_context: rejects when continuation bar 4 has fewer than 2 objects', () => {
    const seg = makePassingSegment(24)
    const notesWithoutBar4 = seg.notes.filter((n) => n.tick < 27 * RES)
    notesWithoutBar4.push({
      tick: 27 * RES + 96,
      end_tick: 27 * RES + 96,
      kind: 'tap',
      place: { on: 'button', key: 0 },
      is_break: false,
      is_ex: false,
    })
    const doc = buildSyntheticChart({ clearBars: [24, 25, 26, 27], notes: notesWithoutBar4, slides: seg.slides })
    expectRejectedFor(doc, 24, 'thin_context')
  })

  it('reject_long_gap: rejects unfilled gap > 192 ticks inside core', () => {
    const base = 24 * RES
    const notes: ChartExportNote[] = [
      ...Array.from({ length: 8 }, (_, i) => ({
        tick: base + i * 16,
        end_tick: base + i * 16,
        kind: 'tap' as const,
        place: { on: 'button' as const, key: i % 8 },
        is_break: false,
        is_ex: false,
      })),
      // Dead gap from tick 112 to 480 (368 ticks > 192, no hold/slide)
      ...Array.from({ length: 8 }, (_, i) => ({
        tick: base + 480 + i * 32,
        end_tick: base + 480 + i * 32,
        kind: i === 0 ? ('hold' as const) : ('tap' as const),
        place: { on: 'button' as const, key: i % 8 },
        is_break: false,
        is_ex: false,
      })),
    ]
    const doc = buildSyntheticChart({ clearBars: [24, 25], notes })
    expectRejectedFor(doc, 24, 'long_gap')
  })

  it('reject_sparse: rejects slow chart whose core density is < 2.5 objects/sec', () => {
    const base = 24 * RES
    // At 70 BPM, 2 bars = 6.86 s. 12 notes / 6.86 s = 1.75 nps < 2.5
    const notes: ChartExportNote[] = Array.from({ length: 12 }, (_, i) => ({
      tick: base + i * 64,
      end_tick: base + i * 64,
      kind: i % 3 === 0 ? 'hold' : 'tap',
      place: { on: 'button', key: i % 8 },
      is_break: false,
      is_ex: false,
    }))
    const doc = buildSyntheticChart({ bpm: 70, fillerPerBar: 4, clearBars: [24, 25], notes })
    expectRejectedFor(doc, 24, 'sparse')
  })

  it('reject_below_average: rejects core sparser than 0.9x the chart average density', () => {
    const base = 24 * RES
    // Filler is 16 notes/bar (~10 nps at 150 BPM); core has 12 notes / 3.2 s = 3.75 nps < 9.0
    const notes: ChartExportNote[] = Array.from({ length: 12 }, (_, i) => ({
      tick: base + i * 64,
      end_tick: base + i * 64,
      kind: i % 2 === 0 ? 'hold' : 'tap',
      place: { on: 'button', key: i % 8 },
      is_break: false,
      is_ex: false,
    }))
    const doc = buildSyntheticChart({ bpm: 150, fillerPerBar: 16, clearBars: [24, 25], notes })
    expectRejectedFor(doc, 24, 'below_average')
  })

  it('reject_one_kind: rejects core with only plain taps (zero holds/slides/touches/breaks)', () => {
    const base = 24 * RES
    const notes: ChartExportNote[] = Array.from({ length: 16 }, (_, i) => ({
      tick: base + i * 48,
      end_tick: base + i * 48,
      kind: 'tap',
      place: { on: 'button', key: i % 8 },
      is_break: false,
      is_ex: false,
    }))
    const doc = buildSyntheticChart({ clearBars: [24, 25], notes })
    expectRejectedFor(doc, 24, 'one_kind')
  })

  it('reject_few_places: rejects core using fewer than 4 distinct button/touch placements', () => {
    const base = 24 * RES
    const notes: ChartExportNote[] = Array.from({ length: 16 }, (_, i) => ({
      tick: base + i * 48,
      end_tick: base + i * 48,
      kind: i % 3 === 0 ? 'hold' : 'tap',
      place: { on: 'button', key: i % 3 },
      is_break: false,
      is_ex: false,
    }))
    const doc = buildSyntheticChart({ clearBars: [24, 25], notes })
    expectRejectedFor(doc, 24, 'few_places')
  })

  it('reject_tempo_change: rejects > 5% BPM shift inside the 4-bar window', () => {
    const seg = makePassingSegment(24)
    const doc = buildSyntheticChart({
      bpm: 150,
      extraTempos: [{ tick: 25 * RES, bpm: 170 }],
      clearBars: [24, 25, 26, 27],
      ...seg,
    })
    expectRejectedFor(doc, 24, 'tempo_change')
  })

  it('reject_duration_too_short: rejects 2-bar core lasting < 1.5 seconds (high BPM)', () => {
    const seg = makePassingSegment(24)
    // At 340 BPM, 2 bars = 480 / 340 = 1.41 s < 1.5 s
    const doc = buildSyntheticChart({ bpm: 340, clearBars: [24, 25, 26, 27], ...seg })
    expectRejectedFor(doc, 24, 'duration')
  })

  it('reject_duration_too_long: rejects 2-bar core lasting > 7.0 seconds (very slow BPM)', () => {
    const seg = makePassingSegment(24)
    // At 60 BPM, 2 bars = 8.0 s > 7.0 s
    const doc = buildSyntheticChart({ bpm: 60, clearBars: [24, 25, 26, 27], ...seg })
    expectRejectedFor(doc, 24, 'duration')
  })

  it('reject_too_much_of_chart: rejects 4-bar wide window holding > 10% of total chart objects, including carry-in holds', () => {
    const seg = makePassingSegment(10)
    // Total bars = 24 with 4 filler notes/bar (~80 filler + 25 in seg = ~105 total; 25/105 = 23.8% > 10%)
    const doc = buildSyntheticChart({
      totalBars: 24,
      fillerPerBar: 4,
      clearBars: [10, 11, 12, 13],
      ...seg,
    })
    expectRejectedFor(doc, 10, 'too_much_of_chart')

    // Regression: 321 total objects with 32 in-window onsets (9.97%) + 1 carry-in hold = 33 serialized objects (10.28% > 10%)
    const targetBar = 24
    const base = targetBar * RES
    const inWindowNotes: ChartExportNote[] = [
      // 20 notes in bars 1-2 (core) + 12 notes in bars 3-4 (continuation) = 32 onsets inside [a, w1)
      ...Array.from({ length: 20 }, (_, i) => ({
        tick: base + i * 36,
        end_tick: i === 2 ? base + i * 36 + 96 : base + i * 36,
        kind: i === 2 ? ('hold' as const) : ('tap' as const),
        place: { on: 'button' as const, key: i % 8 },
        is_break: i === 19,
        is_ex: false,
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        tick: base + 2 * RES + i * 64,
        end_tick: base + 2 * RES + i * 64,
        kind: 'tap' as const,
        place: { on: 'button' as const, key: i % 8 },
        is_break: false,
        is_ex: false,
      })),
    ]
    const carryInHold: ChartExportNote = {
      tick: base - 48,
      end_tick: base + 48,
      kind: 'hold',
      place: { on: 'button', key: 7 },
      is_break: false,
      is_ex: false,
    }
    // 60 total bars: clear 4 target bars + bar 23 (where we place 1 carry-in hold + 4 normal taps = 5 notes).
    // Remaining 55 bars × 5 filler = 275 + 13 extra taps in bar 50 + 1 carry-in hold + 32 in-window = 321 total objects.
    const extraFiller: ChartExportNote[] = Array.from({ length: 13 }, (_, i) => ({
      tick: 50 * RES + 12 + i * 24,
      end_tick: 50 * RES + 12 + i * 24,
      kind: 'tap',
      place: { on: 'button', key: i % 8 },
      is_break: false,
      is_ex: false,
    }))
    const boundaryDoc = buildSyntheticChart({
      totalBars: 60,
      fillerPerBar: 5,
      clearBars: [targetBar, targetBar + 1, targetBar + 2, targetBar + 3, targetBar - 1],
      notes: [carryInHold, ...inWindowNotes, ...extraFiller],
    })
    expect(collectChartEvents(boundaryDoc)).toHaveLength(321)
    expectRejectedFor(boundaryDoc, targetBar, 'too_much_of_chart')
  })

  it('reject_not_unique: rejects core whose exact 2-bar signature appears in another song, including after a 3/4 bar', () => {
    const seg = makePassingSegment(24, 1)
    const docA = buildSyntheticChart({ songId: 'dsng_synth0000a', clearBars: [24, 25, 26, 27], ...seg })
    const docB = buildSyntheticChart({ songId: 'dsng_synth0000b', clearBars: [24, 25, 26, 27], ...seg })
    expectRejectedFor(docA, 24, 'not_unique', [docB])

    // Shift every bar_line from bar 2 onward by -96 ticks (a 3/4 measure at bar 1) so bar 24 is no longer a multiple of 384
    const shiftBar = (doc: ChartExportDocument): ChartExportDocument => ({
      ...doc,
      timing: {
        ...doc.timing,
        bar_lines: doc.timing.bar_lines.map((bl, idx) =>
          idx >= 2 ? { ...bl, tick: bl.tick - 96, seconds: (bl.tick - 96) * (240 / 150 / RES) } : bl,
        ),
      },
      notes: doc.notes.map((n) => (n.tick >= 2 * RES ? { ...n, tick: n.tick - 96, end_tick: n.end_tick - 96 } : n)),
      slides: doc.slides.map((s) => ({
        ...s,
        legs: s.legs.map((l) => (l.tick >= 2 * RES ? { ...l, tick: l.tick - 96, end_tick: l.end_tick - 96 } : l)),
      })),
    })
    const oddA = shiftBar(docA)
    const oddB = shiftBar(docB)
    expect(oddA.timing.bar_lines[24]!.tick % RES).not.toBe(0)
    expectRejectedFor(oddA, 24, 'not_unique', [oddB])
  })
})

describe('chart-puzzle encrypted pool codec', () => {
  const samplePool: ChartPuzzlePool = {
    schemaVersion: 1,
    generatedAt: '2026-12-20T00:00:00.000Z',
    songs: {
      dsng_synth00001: {
        type: 'dx',
        difficulty: 'master',
        level: '13+',
        internalLevel: 13.7,
        excerpts: [
          {
            resolution: 384,
            bars: [0, 384, 768, 1152, 1536],
            notes: [
              { t: 0, e: 0, k: 'tap', p: { on: 'button', key: 0 } },
              { t: 96, e: 192, k: 'hold', p: { on: 'button', key: 3 }, b: true },
              { t: 288, e: 288, k: 'touch_tap', p: { on: 'touch', area: 'C', index: 0 }, x: true },
            ],
            slides: [
              {
                l: [{ t: 384, w: 48, e: 576, s: 'straight', sk: 1, ek: 5 }],
              },
            ],
          },
        ],
      },
    },
  }

  it('parses 64-char hex and strict 32-byte base64 keys and rejects malformed or non-canonical keys', () => {
    const raw = randomBytes(32)
    expect(parsePoolKey(raw.toString('hex')).equals(raw)).toBe(true)
    expect(parsePoolKey(raw.toString('base64')).equals(raw)).toBe(true)
    expect(() => parsePoolKey('too-short')).toThrow()
    // Non-base64 punctuation / whitespace that Node's permissive decoder would silently ignore
    expect(() =>
      parsePoolKey(`${raw.toString('base64').slice(0, 10)}!@# ${raw.toString('base64').slice(10)}`),
    ).toThrow()
    // Non-zero padding bits in final base64 char ('B' has bit 0 set in 2-bit padding)
    const zeroBytesB64 = Buffer.alloc(32).toString('base64')
    expect(parsePoolKey(zeroBytesB64).equals(Buffer.alloc(32))).toBe(true)
    const badPadding = `${zeroBytesB64.slice(0, 42)}B=`
    expect(() => parsePoolKey(badPadding)).toThrow()
  })

  it('round-trips gzip + AES-256-GCM encryption and rejects wrong keys, bad headers, truncation, tampering, and non-monotonic bars', () => {
    const key = randomBytes(32)
    const wrongKey = randomBytes(32)
    const encrypted = encryptChartPuzzlePool(samplePool, key)
    expect(encrypted.subarray(0, 4).toString('ascii')).toBe('DXCP')

    const decrypted = decryptChartPuzzlePool(encrypted, key)
    expect(decrypted).toEqual(samplePool)
    expect(computePoolHash(decrypted)).toBe(computePoolHash(samplePool))

    expect(() => decryptChartPuzzlePool(encrypted, wrongKey)).toThrow()
    expect(() => encryptChartPuzzlePool(samplePool, Buffer.alloc(16))).toThrow()
    expect(() => encryptChartPuzzlePool(samplePool, key, Buffer.alloc(8))).toThrow()
    expect(() => decryptChartPuzzlePool(encrypted, Buffer.alloc(16))).toThrow()
    expect(() => decryptChartPuzzlePool(encrypted.subarray(0, 10), key)).toThrow()

    const badMagic = Buffer.from(encrypted)
    badMagic[0] = 0x00
    expect(() => decryptChartPuzzlePool(badMagic, key)).toThrow(/header/i)

    const badVersion = Buffer.from(encrypted)
    badVersion[4] = 2
    expect(() => decryptChartPuzzlePool(badVersion, key)).toThrow(/version/i)

    const tamperedCiphertext = Buffer.from(encrypted)
    tamperedCiphertext[20] = tamperedCiphertext[20]! ^ 0xff
    expect(() => decryptChartPuzzlePool(tamperedCiphertext, key)).toThrow()

    const tamperedTag = Buffer.from(encrypted)
    tamperedTag[tamperedTag.length - 1] = tamperedTag[tamperedTag.length - 1]! ^ 0xff
    expect(() => decryptChartPuzzlePool(tamperedTag, key)).toThrow()

    const badBarsPool: ChartPuzzlePool = {
      ...samplePool,
      songs: {
        dsng_synth00001: {
          ...samplePool.songs.dsng_synth00001!,
          excerpts: [
            {
              ...samplePool.songs.dsng_synth00001!.excerpts[0]!,
              bars: [0, 384, 384, 768, 1152],
            },
          ],
        },
      },
    }
    expect(() => encryptChartPuzzlePool(badBarsPool, key)).toThrow(/strictly increasing/i)

    const outOfRangeNotePool: ChartPuzzlePool = {
      ...samplePool,
      songs: {
        dsng_synth00001: {
          ...samplePool.songs.dsng_synth00001!,
          excerpts: [
            {
              ...samplePool.songs.dsng_synth00001!.excerpts[0]!,
              notes: [{ t: -48, e: 48, k: 'hold', p: { on: 'button', key: 0 } }],
            },
          ],
        },
      },
    }
    expect(() => encryptChartPuzzlePool(outOfRangeNotePool, key)).toThrow()

    const outOfRangeSlidePool: ChartPuzzlePool = {
      ...samplePool,
      songs: {
        dsng_synth00001: {
          ...samplePool.songs.dsng_synth00001!,
          excerpts: [
            {
              ...samplePool.songs.dsng_synth00001!.excerpts[0]!,
              slides: [{ l: [{ t: 1440, w: 0, e: 1632, s: 'straight', sk: 0, ek: 4 }] }],
            },
          ],
        },
      },
    }
    expect(() => encryptChartPuzzlePool(outOfRangeSlidePool, key)).toThrow(/bars\[4\]/i)
  })
})
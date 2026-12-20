/**
 * Domain types for the daily "guess the chart" puzzle (gekichumai/meta#144).
 *
 * `ChartExportDocument` matches the schema emitted by `dxdata-assembly-line`'s `chart-export` tool (schema v1).
 * `ChartPuzzlePool` is the compact, rebased, excerpt-only representation stored encrypted at rest; full charts never
 * enter the pool or leave the operator's machine.
 */

export type ChartNoteKind = 'tap' | 'hold' | 'star' | 'touch_tap' | 'touch_hold'
export type TouchArea = 'A' | 'B' | 'C' | 'D' | 'E'

export type ChartExportPlace =
  | { readonly on: 'button'; readonly key: number }
  | { readonly on: 'touch'; readonly area: TouchArea; readonly index: number }

export interface ChartExportNote {
  readonly tick: number
  readonly end_tick: number
  readonly kind: ChartNoteKind
  readonly place: ChartExportPlace
  readonly is_break: boolean
  readonly is_ex: boolean
}

export interface ChartExportSlideLeg {
  readonly tick: number
  readonly wait_ticks: number
  readonly end_tick: number
  readonly shape: string
  readonly code: string
  readonly start_key: number
  readonly end_key: number
}

export interface ChartExportSlide {
  readonly is_break: boolean
  readonly legs: readonly ChartExportSlideLeg[]
}

export interface ChartExportTiming {
  readonly resolution: number
  readonly tempos: readonly { readonly tick: number; readonly seconds: number; readonly bpm: number }[]
  readonly bar_lines: readonly { readonly measure: number; readonly tick: number; readonly seconds: number }[]
  readonly end_tick: number
}

export interface ChartExportDocument {
  readonly schema_version: number
  readonly sheet: {
    readonly song_id: string
    readonly type: 'std' | 'dx' | 'utage' | 'utage2p'
    readonly difficulty: string
    readonly level: string
    readonly internal_level_value: number
  }
  readonly timing: ChartExportTiming
  readonly notes: readonly ChartExportNote[]
  readonly slides: readonly ChartExportSlide[]
}

export interface CompactChartNote {
  /** Onset tick relative to excerpt bar 0 (`0 <= t <= e <= bars[4]`) */
  readonly t: number
  /** End tick relative to excerpt bar 0 (`0 <= t <= e <= bars[4]`) */
  readonly e: number
  readonly k: ChartNoteKind
  readonly p: ChartExportPlace
  readonly b?: true
  readonly x?: true
  /** True when a hold started before bar 0 and its onset was clamped to `0` */
  readonly ci?: true
}

export interface CompactSlideLeg {
  readonly t: number
  readonly w: number
  readonly e: number
  readonly s: string
  readonly sk: number
  readonly ek: number
}

export interface CompactChartSlide {
  readonly b?: true
  readonly l: readonly CompactSlideLeg[]
}

/**
 * One 4-bar excerpt with all ticks rebased so bar 0 starts at tick 0.
 *
 * `bars` holds the 5 bar-line ticks `[0, bar1, bar2, bar3, bar4]`:
 * - Core stage (2 bars): `[bars[0], bars[2]]`
 * - Wide stage (4 bars): row 1 `[bars[0], bars[2]]`, row 2 `[bars[2], bars[4]]`
 */
export interface ChartPuzzleExcerpt {
  readonly resolution: number
  readonly bars: readonly [number, number, number, number, number]
  readonly notes: readonly CompactChartNote[]
  readonly slides: readonly CompactChartSlide[]
}

export interface ChartPuzzleSongEntry {
  readonly type: 'std' | 'dx'
  readonly difficulty: 'master'
  readonly level: string
  readonly internalLevel: number
  readonly excerpts: readonly ChartPuzzleExcerpt[]
}

export interface ChartPuzzlePool {
  readonly schemaVersion: 1
  readonly generatedAt: string
  readonly songs: Readonly<Record<string, ChartPuzzleSongEntry>>
}

export type ExcerptRejectReason =
  | 'intro'
  | 'outro'
  | 'too_few_notes'
  | 'empty_bar'
  | 'thin_context'
  | 'long_gap'
  | 'sparse'
  | 'below_average'
  | 'one_kind'
  | 'few_places'
  | 'tempo_change'
  | 'duration'
  | 'too_much_of_chart'
  | 'not_unique'

export interface ExcerptSelectionConfig {
  /** Minimum objects in the 2-bar core */
  readonly coreMinObjects: number
  /** Minimum objects in each bar of the 2-bar core */
  readonly coreBarMinObjects: number
  /** Minimum objects in each bar of the 2-bar continuation */
  readonly continuationBarMinObjects: number
  /** Maximum unfilled gap in ticks inside the core (ongoing holds/slides bridge gaps) */
  readonly maxUnfilledGapTicks: number
  /** Minimum absolute density in objects/second inside the core */
  readonly minCoreNps: number
  /** Minimum ratio of core density to the chart's overall active average density */
  readonly minRelativeNps: number
  /** Minimum distinct note kinds (tap, hold, slide, touch, break) in the core */
  readonly minDistinctKinds: number
  /** Minimum distinct button/touch placements in the core */
  readonly minDistinctPlaces: number
  /** Earliest start position in the chart as fraction of active duration */
  readonly minStartFraction: number
  /** Latest end position of the 4-bar wide window as fraction of active duration */
  readonly maxEndFraction: number
  /** Minimum and maximum duration of the 2-bar core in seconds */
  readonly minCoreSeconds: number
  readonly maxCoreSeconds: number
  /** Maximum fraction of total chart objects that the 4-bar wide window may contain */
  readonly maxChartShare: number
  /** Maximum relative BPM deviation allowed inside the 4-bar window */
  readonly maxTempoDeviation: number
  /** Maximum excerpts kept per song */
  readonly maxExcerptsPerSong: number
  /** Minimum separation in bars between kept excerpts of the same song */
  readonly minBarSeparation: number
}

export const DEFAULT_EXCERPT_CONFIG: ExcerptSelectionConfig = {
  coreMinObjects: 12,
  coreBarMinObjects: 4,
  continuationBarMinObjects: 2,
  maxUnfilledGapTicks: 192,
  minCoreNps: 2.5,
  minRelativeNps: 0.9,
  minDistinctKinds: 2,
  minDistinctPlaces: 4,
  minStartFraction: 0.1,
  maxEndFraction: 0.95,
  minCoreSeconds: 1.5,
  maxCoreSeconds: 7.0,
  maxChartShare: 0.1,
  maxTempoDeviation: 0.05,
  maxExcerptsPerSong: 3,
  minBarSeparation: 8,
}
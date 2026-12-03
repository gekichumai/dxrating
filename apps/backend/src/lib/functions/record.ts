export type Flag =
  | 'fullCombo'
  | 'fullCombo+'
  | 'allPerfect'
  | 'allPerfect+'
  | 'syncPlay'
  | 'fullSync'
  | 'fullSync+'
  | 'fullSyncDX'
  | 'fullSyncDX+'

export interface AchievementRecord {
  sheet: {
    songId: string
    type: string
    difficulty: string
  }
  achievement: {
    rate: number
    dxScore: {
      achieved: number
      total: number
    }
    flags: Flag[]
  }
}

export type MusicRecord = AchievementRecord
export type RecentRecord = AchievementRecord & {
  play: {
    track: number
    timestamp?: string
  }
  /**
   * The play's judgement table and counters from its playlog detail page (gekichumai/meta#90). Only when the caller
   * asked for details and the page was fetched and read; absent otherwise.
   */
  playlogDetail?: PlaylogDetail
}

/** A record of the recent page with the `idx` its detail button submits (undefined when it has none) */
export interface RecentPlay {
  readonly record: RecentRecord
  readonly playlogIdx?: string
}

/** One row of a playlog judgement table: how many notes of a type got each judgement */
export interface JudgementRow {
  criticalPerfect: number
  perfect: number
  great: number
  good: number
  miss: number
}

/** The TAP / HOLD / SLIDE / TOUCH / BREAK rows of a playlog detail page. STD charts have no TOUCH row (`null`). */
export interface JudgementTable {
  tap: JudgementRow
  hold: JudgementRow
  slide: JudgementRow
  touch: JudgementRow | null
  break: JudgementRow
}

/** A count out of a chart's maximum, as maimai NET prints it ("612/700") */
export interface CountOfTotal {
  achieved: number
  total: number
}

/** What a playlog detail page adds to a recent record */
export interface PlaylogDetail {
  judgements: JudgementTable
  fast: number | null
  late: number | null
  maxCombo: CountOfTotal | null
  /** A single play shows no sync ("―"): `null` */
  maxSync: CountOfTotal | null
}
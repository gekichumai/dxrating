import { CategoryEnum, DifficultyEnum, ServerEnum, TypeEnum, VersionEnum } from '@gekichumai/dxdata'
import { describe, expect, it } from 'vite-plus/test'
import {
  normalizeAquaDxRows,
  normalizeAquaSqliteRows,
  normalizeDivingFishRows,
  normalizeKamaitachiPbs,
  normalizeLxnsScores,
  normalizeMaimaiNetRecords,
  normalizeMaishiftRecords,
  normalizeMuNetRows,
  difficultyFromLevelIndex,
  ratingEntryAchievementInt,
  withAchievementInt,
} from '../import-normalizers'
import { mintRatingEntry } from '../rating-entries'
import { buildSongCatalog, type SongCatalogSource } from '../song-catalog'

const SONG_A_MASTER = 'dsht_23456789ab'

const data: SongCatalogSource = {
  versions: [],
  songs: [
    {
      id: 'dsng_23456789ab',
      title: 'Song A',
      version: VersionEnum.CiRCLEPLUS,
      artist: 'Artist',
      bpm: 120,
      category: CategoryEnum.Maimai,
      imageName: 'song-a',
      isNew: false,
      isLocked: false,
      searchAcronyms: [],
      sheets: [
        {
          id: SONG_A_MASTER,
          internalId: 10001,
          type: TypeEnum.DX,
          difficulty: DifficultyEnum.Master,
          level: '13',
          internalLevelValue: 13,
          noteCounts: { tap: 600, hold: 100, slide: 100, touch: 100, break: 100, total: 1000 },
          serverIds: [ServerEnum.JP, ServerEnum.INTL, ServerEnum.USA, ServerEnum.CN],
          isSpecial: false,
          version: VersionEnum.CiRCLEPLUS,
        },
      ],
    },
  ],
}

const catalog = buildSongCatalog(data, VersionEnum.CiRCLEPLUS)

describe('Rating Import normalizers', () => {
  it('normalizes LXNS scores and warns on UTAGE or missing sheets', () => {
    const result = normalizeLxnsScores(catalog, [
      {
        id: 1,
        songName: 'Song A',
        level: '13',
        levelIndex: 3,
        achievements: 100.5,
        fc: 'ap',
        fs: 'fsdp',
        type: 'dx',
        dxScore: 2500,
      },
      {
        id: 2,
        songName: 'Missing',
        level: '13',
        levelIndex: 3,
        achievements: 99,
        fc: null,
        fs: null,
        type: 'dx',
      },
    ])

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.sheetId).toBe(SONG_A_MASTER)
    expect(result.entries[0]!.comboFlag).toBe('ap')
    expect(result.entries[0]!.syncFlag).toBe('fsdp')
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]!.code).toBe('sheet-not-found')
  })

  it('dedupes by Sheet Identity and keeps highest achievement', () => {
    const result = normalizeMaimaiNetRecords(catalog, [
      {
        sheet: { songId: 'Song A', type: 'dx', difficulty: 'master' },
        achievement: { rate: 990000, dxScore: { achieved: 2400, total: 3000 }, flags: [] },
      },
      {
        sheet: { songId: 'Song A', type: 'dx', difficulty: 'master' },
        achievement: { rate: 1005000, dxScore: { achieved: 2400, total: 3000 }, flags: ['allPerfect'] },
      },
    ])

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.achievementRate).toBe(100.5)
    expect(result.entries[0]!.comboFlag).toBe('ap')
  })

  it('keeps MaimaiNET SSS+ achievements above the rating cap', () => {
    const result = normalizeMaimaiNetRecords(catalog, [
      {
        sheet: { songId: 'Song A', type: 'dx', difficulty: 'master' },
        achievement: { rate: 1008427, dxScore: { achieved: 2400, total: 3000 }, flags: ['allPerfect'] },
      },
    ])

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.achievementRate).toBe(100.8427)
    expect(result.entries[0]!.comboFlag).toBe('ap')
  })

  it('normalizes MaimaiNET visible titles when song id differs from title', () => {
    const titleCatalog = buildSongCatalog(
      {
        ...data,
        songs: [
          {
            ...data.songs[0]!,
            id: 'internal-song-a',
            title: 'Visible Song A',
          },
        ],
      },
      VersionEnum.CiRCLEPLUS,
    )

    const result = normalizeMaimaiNetRecords(titleCatalog, [
      {
        sheet: { songId: 'Visible Song A', type: 'dx', difficulty: 'master' },
        achievement: { rate: 1005000, dxScore: { achieved: 2400, total: 3000 }, flags: [] },
      },
    ])

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.identity.songId).toBe('internal-song-a')
  })

  it('warns when a MaimaiNET visible title is ambiguous', () => {
    const ambiguousCatalog = buildSongCatalog(
      {
        ...data,
        songs: [
          {
            ...data.songs[0]!,
            id: 'song-a-1',
            title: 'Shared Visible Title',
          },
          {
            ...data.songs[0]!,
            id: 'song-a-2',
            title: 'Shared Visible Title',
            sheets: [{ ...data.songs[0]!.sheets[0]!, internalId: 10002 }],
          },
        ],
      },
      VersionEnum.CiRCLEPLUS,
    )

    const result = normalizeMaimaiNetRecords(ambiguousCatalog, [
      {
        sheet: { songId: 'Shared Visible Title', type: 'dx', difficulty: 'master' },
        achievement: { rate: 1005000, dxScore: { achieved: 2400, total: 3000 }, flags: [] },
      },
    ])

    expect(result.entries).toHaveLength(0)
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]!.code).toBe('sheet-not-found')
  })

  it('dedupes equal achievements by better combo and sync flags regardless of order', () => {
    const fcThenAp = normalizeLxnsScores(catalog, [
      {
        id: 1,
        songName: 'Song A',
        level: '13',
        levelIndex: 3,
        achievements: 100.5,
        fc: 'fc',
        fs: 'fs',
        type: 'dx',
      },
      {
        id: 2,
        songName: 'Song A',
        level: '13',
        levelIndex: 3,
        achievements: 100.5,
        fc: 'ap',
        fs: 'fsdp',
        type: 'dx',
      },
    ])
    const apThenFc = normalizeLxnsScores(catalog, [
      {
        id: 1,
        songName: 'Song A',
        level: '13',
        levelIndex: 3,
        achievements: 100.5,
        fc: 'ap',
        fs: 'fsdp',
        type: 'dx',
      },
      {
        id: 2,
        songName: 'Song A',
        level: '13',
        levelIndex: 3,
        achievements: 100.5,
        fc: 'fc',
        fs: 'fs',
        type: 'dx',
      },
    ])

    expect(fcThenAp.entries).toHaveLength(1)
    expect(fcThenAp.entries[0]!.comboFlag).toBe('ap')
    expect(fcThenAp.entries[0]!.syncFlag).toBe('fsdp')
    expect(apThenFc.entries).toHaveLength(1)
    expect(apThenFc.entries[0]!.comboFlag).toBe('ap')
    expect(apThenFc.entries[0]!.syncFlag).toBe('fsdp')
  })

  it('preserves Diving Fish bucket hints when a better duplicate lacks the hint', () => {
    const result = normalizeDivingFishRows(catalog, [
      {
        bucket: 'b35',
        achievements: 100,
        fc: 'fc',
        fs: null,
        level_index: 3,
        title: 'Song A',
        type: 'dx',
        song_id: 123,
      },
      {
        achievements: 100.5,
        fc: 'ap',
        fs: 'fsdp',
        level_index: 3,
        title: 'Song A',
        type: 'dx',
        song_id: 123,
      },
    ])

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.achievementRate).toBe(100.5)
    expect(result.entries[0]!.comboFlag).toBe('ap')
    expect(result.entries[0]!.syncFlag).toBe('fsdp')
    expect(result.entries[0]!.source?.best50Bucket).toBe('b35')
  })

  it('warns and skips invalid achievements across providers', () => {
    const lxns = normalizeLxnsScores(catalog, [
      {
        id: 1,
        songName: 'Song A',
        level: '13',
        levelIndex: 3,
        achievements: Infinity,
        fc: null,
        fs: null,
        type: 'dx',
      },
    ])
    const maimaiNet = normalizeMaimaiNetRecords(catalog, [
      {
        sheet: { songId: 'Song A', type: 'dx', difficulty: 'master' },
        achievement: { rate: 1011000, dxScore: { achieved: 2400, total: 3000 }, flags: [] },
      },
    ])
    const divingFish = normalizeDivingFishRows(catalog, [
      {
        bucket: 'b15',
        achievements: -1,
        fc: null,
        fs: null,
        level_index: 3,
        title: 'Song A',
        type: 'dx',
        song_id: 123,
      },
    ])
    const aquaDx = normalizeAquaDxRows(catalog, [{ musicId: '99999', level: 3, achievement: Number.NaN }], {
      '99999': { name: 'Song A' },
    })

    for (const result of [lxns, maimaiNet, divingFish, aquaDx]) {
      expect(result.entries).toHaveLength(0)
      expect(result.warnings).toHaveLength(1)
    }
    // 101.1% is a number, but not a possible one: rejected as R1 (meta#82)
    expect(maimaiNet.warnings[0]).toMatchObject({ code: 'impossible-score', rules: ['R1'] })
    for (const result of [lxns, divingFish, aquaDx]) expect(result.warnings[0]!.code).toBe('invalid-achievement')
  })

  it('keeps Diving Fish Best 50 Bucket hints', () => {
    const result = normalizeDivingFishRows(catalog, [
      {
        bucket: 'b15',
        achievements: 100.5,
        fc: 'ap',
        fs: null,
        level_index: 3,
        title: 'Song A',
        type: 'dx',
        song_id: 123,
      },
    ])

    expect(result.entries[0]!.source?.best50Bucket).toBe('b15')
  })

  it('resolves Diving Fish ambiguous titles by provider song id before title fallback', () => {
    const ambiguousCatalog = buildSongCatalog(
      {
        ...data,
        songs: [
          {
            ...data.songs[0]!,
            id: 'link-original',
            title: 'Link',
            sheets: [{ ...data.songs[0]!.sheets[0]!, internalId: 383, type: TypeEnum.STD }],
          },
          {
            ...data.songs[0]!,
            id: 'link-cover',
            title: 'Link',
            sheets: [{ ...data.songs[0]!.sheets[0]!, internalId: 384, type: TypeEnum.STD }],
          },
        ],
      },
      VersionEnum.CiRCLEPLUS,
    )

    const result = normalizeDivingFishRows(ambiguousCatalog, [
      {
        bucket: 'b35',
        achievements: 100.5,
        fc: null,
        fs: null,
        level_index: 3,
        title: 'Link',
        type: 'SD',
        song_id: 383,
      },
    ])

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.identity.songId).toBe('link-original')
    expect(result.warnings).toHaveLength(0)
  })

  it('normalizes AquaDX rows through provider music id maps', () => {
    const result = normalizeAquaDxRows(catalog, [{ musicId: '99999', level: 3, achievement: 1005000 }], {
      '99999': { name: 'Song A' },
    })

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.achievementRate).toBe(100.5)
  })

  it('normalizes MuNET rows through zero-based level indexes', () => {
    const result = normalizeMuNetRows(catalog, [{ musicId: 99999, level: 3, achievement: 1005000 }], {
      '99999': { name: 'Song A' },
    })

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.identity.difficulty).toBe(DifficultyEnum.Master)
  })

  it('resolves provider map names of songs sharing a title through their legacy song ID', () => {
    const linkCatalog = buildSongCatalog(
      {
        ...data,
        songs: [
          {
            ...data.songs[0]!,
            id: 'dsng_linkoriginl',
            title: 'Link',
            sheets: [
              { ...data.songs[0]!.sheets[0]!, id: 'dsht_linkoriginl', type: TypeEnum.STD, internalId: undefined },
            ],
          },
          {
            ...data.songs[0]!,
            id: 'dsng_linkcoverxx',
            title: 'Link',
            sheets: [
              { ...data.songs[0]!.sheets[0]!, id: 'dsht_linkcoverxx', type: TypeEnum.STD, internalId: undefined },
            ],
          },
        ],
      },
      VersionEnum.CiRCLEPLUS,
    )
    const map = { 'not-numeric': { name: 'Link' } }
    const rows = [{ musicId: 'not-numeric', level: 3, achievement: 1005000 }]

    expect(normalizeAquaDxRows(linkCatalog, rows, map).entries).toHaveLength(0)
    expect(
      normalizeAquaDxRows(linkCatalog, rows, map, { Link: 'dsng_linkoriginl', 'Link (2)': 'dsng_linkcoverxx' })
        .entries[0]?.sheetId,
    ).toBe('dsht_linkoriginl')
  })

  it('skips AquaDX rows with provider map version 24000 before internal id fallback', () => {
    const result = normalizeAquaDxRows(catalog, [{ musicId: 10001, level: 3, achievement: 1005000 }], {
      '10001': { name: 'Song A', ver: '24000' },
    })

    expect(result.entries).toHaveLength(0)
    expect(result.warnings).toHaveLength(0)
  })

  it('skips MuNET rows with provider map version 24000 before internal id fallback', () => {
    const result = normalizeMuNetRows(catalog, [{ musicId: 10001, level: 3, achievement: 1005000 }], {
      '10001': { name: 'Song A', ver: '24000' },
    })

    expect(result.entries).toHaveLength(0)
    expect(result.warnings).toHaveLength(0)
  })

  it('normalizes Aqua SQLite rows by selected user and internal id', () => {
    const result = normalizeAquaSqliteRows(catalog, {
      selectedUserId: 10,
      gameplays: [
        {
          id: 1,
          music_id: 10001,
          level: DifficultyEnum.Master,
          achievement: 1005000,
          user_id: 10,
          type: TypeEnum.DX,
        },
        {
          id: 2,
          music_id: 10001,
          level: DifficultyEnum.Master,
          achievement: 990000,
          user_id: 11,
          type: TypeEnum.DX,
        },
      ],
    })

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.achievementRate).toBe(100.5)
  })

  it('normalizes Aqua SQLite combo and sync statuses when present', () => {
    const result = normalizeAquaSqliteRows(catalog, {
      selectedUserId: 10,
      gameplays: [
        {
          id: 1,
          music_id: 10001,
          level: DifficultyEnum.Master,
          achievement: 1010000,
          user_id: 10,
          type: TypeEnum.DX,
          combo_status: 4,
          sync_status: 4,
        },
      ],
    })

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.comboFlag).toBe('app')
    expect(result.entries[0]!.syncFlag).toBe('fsdp')
  })

  it('adds integer achievements without changing the normalizer output', () => {
    const lxns = normalizeLxnsScores(catalog, [
      { id: 1, songName: 'Song A', level: '13', levelIndex: 3, achievements: 97.12345, fc: null, fs: null, type: 'dx' },
    ])
    expect(lxns.entries[0]).not.toHaveProperty('achievementInt')
    expect(lxns.entries[0]!.achievementRate).toBe(97.12345)

    const withInt = withAchievementInt(lxns)
    expect(withInt.entries).toEqual([{ ...lxns.entries[0], achievementInt: 971234 }])
    expect(withInt.warnings).toEqual(lxns.warnings)

    const net = normalizeMaimaiNetRecords(catalog, [
      {
        sheet: { songId: 'Song A', type: 'dx', difficulty: 'master' },
        achievement: { rate: 1008427, dxScore: { achieved: 2400, total: 3000 }, flags: [] },
      },
    ])
    expect(withAchievementInt(net).entries[0]!.achievementInt).toBe(1008427)
    expect(ratingEntryAchievementInt({ achievementRate: 100.5432 })).toBe(1005432)
  })

  it('turns entries without a valid integer achievement into warnings', () => {
    const result = withAchievementInt({
      entries: [
        mintRatingEntry({
          sheetId: SONG_A_MASTER,
          identity: { songId: 'dsng_23456789ab', type: TypeEnum.DX, difficulty: DifficultyEnum.Master },
          achievementRate: 101.5,
          source: { provider: 'lxns' },
        }),
      ],
      warnings: [],
    })
    expect(result.entries).toEqual([])
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]!.code).toBe('invalid-achievement')
  })

  it('keeps the DX score a provider reports, and leaves it out when there is none', () => {
    const divingFish = normalizeDivingFishRows(catalog, [
      {
        achievements: 100.5,
        fc: null,
        fs: null,
        level_index: 3,
        title: 'Song A',
        type: 'dx',
        song_id: 123,
        dxScore: 1234,
      },
    ])
    const lxns = normalizeLxnsScores(catalog, [
      {
        id: 1,
        songName: 'Song A',
        level: '13',
        levelIndex: 3,
        achievements: 100.5,
        fc: null,
        fs: null,
        type: 'dx',
        dxScore: 1000,
      },
    ])
    const net = normalizeMaimaiNetRecords(catalog, [
      {
        sheet: { songId: 'Song A', type: 'dx', difficulty: 'master' },
        achievement: { rate: 1005000, dxScore: { achieved: 987, total: 1200 }, flags: [] },
      },
    ])
    const withoutDxScore = normalizeDivingFishRows(catalog, [
      { achievements: 100.5, fc: null, fs: null, level_index: 3, title: 'Song A', type: 'dx', song_id: 123 },
    ])
    const invalidDxScore = normalizeDivingFishRows(catalog, [
      {
        achievements: 100.5,
        fc: null,
        fs: null,
        level_index: 3,
        title: 'Song A',
        type: 'dx',
        song_id: 123,
        dxScore: -1,
      },
    ])

    expect(divingFish.entries[0]!.dxScore).toBe(1234)
    expect(lxns.entries[0]!.dxScore).toBe(1000)
    expect(net.entries[0]!.dxScore).toBe(987)
    expect(withoutDxScore.entries[0]).not.toHaveProperty('dxScore')
    expect(invalidDxScore.entries[0]).not.toHaveProperty('dxScore')
  })
})
// Level indexes and lamp statuses, see gekichumai/meta#54 and gekichumai/meta#55
const LEVEL_INDEXES: [number, DifficultyEnum][] = [
  [0, DifficultyEnum.Basic],
  [1, DifficultyEnum.Advanced],
  [2, DifficultyEnum.Expert],
  [3, DifficultyEnum.Master],
  [4, DifficultyEnum.ReMaster],
]
const COMBO_STATUSES: [number, string | null][] = [
  [0, null],
  [1, 'fc'],
  [2, 'fcp'],
  [3, 'ap'],
  [4, 'app'],
]
// SYNC PLAY is 5, not 1
const SYNC_STATUSES: [number, string | null][] = [
  [0, null],
  [1, 'fs'],
  [2, 'fsp'],
  [3, 'fsd'],
  [4, 'fsdp'],
  [5, 'sync'],
]

const allDifficultiesCatalog = buildSongCatalog(
  {
    ...data,
    songs: [
      {
        ...data.songs[0]!,
        sheets: LEVEL_INDEXES.map(([level, difficulty]) => ({
          ...data.songs[0]!.sheets[0]!,
          id: `dsht_level${level}xxxx`,
          difficulty,
        })),
      },
    ],
  },
  VersionEnum.CiRCLEPLUS,
)
const musicIdMap = { '10001': { name: 'Song A' } }

describe('Aqua level and lamp mappings (gekichumai/meta#54, gekichumai/meta#55)', () => {
  it.each(LEVEL_INDEXES)('maps level index %i to %s', (level, difficulty) => {
    expect(difficultyFromLevelIndex(level)).toBe(difficulty)
  })

  it.each([-1, 5, 6, 1.5, Number.NaN])('maps no difficulty to level %s (5 and up is UTAGE)', (level) => {
    expect(difficultyFromLevelIndex(level)).toBeUndefined()
  })

  it.each(LEVEL_INDEXES)('imports AquaDX level %i onto the %s chart', (level, difficulty) => {
    const result = normalizeAquaDxRows(
      allDifficultiesCatalog,
      [{ musicId: 10001, level, achievement: 1005000 }],
      musicIdMap,
    )

    expect(result.warnings).toEqual([])
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.identity.difficulty).toBe(difficulty)
    expect(result.entries[0]!.sheetId).toBe(`dsht_level${level}xxxx`)
  })

  it('imports every AquaDX difficulty of one song as its own entry', () => {
    const result = normalizeAquaDxRows(
      allDifficultiesCatalog,
      LEVEL_INDEXES.map(([level]) => ({ musicId: 10001, level, achievement: 1000000 + level })),
      musicIdMap,
    )

    expect(result.entries.map((entry) => entry.identity.difficulty).sort()).toEqual(
      LEVEL_INDEXES.map(([, difficulty]) => difficulty).sort(),
    )
  })

  it('warns on an AquaDX UTAGE level instead of mapping it to a chart', () => {
    const result = normalizeAquaDxRows(
      allDifficultiesCatalog,
      [{ musicId: 10001, level: 5, achievement: 1005000 }],
      musicIdMap,
    )

    expect(result.entries).toEqual([])
    expect(result.warnings.map((warning) => warning.code)).toEqual(['invalid-difficulty'])
  })

  it.each(LEVEL_INDEXES)('imports MuNET level %i onto the %s chart', (level, difficulty) => {
    const result = normalizeMuNetRows(
      allDifficultiesCatalog,
      [{ musicId: 10001, level, achievement: 1005000 }],
      musicIdMap,
    )

    expect(result.entries[0]?.identity.difficulty).toBe(difficulty)
  })

  it.each(COMBO_STATUSES)('maps AquaDX comboStatus %i to %s', (comboStatus, flag) => {
    const result = normalizeAquaDxRows(
      allDifficultiesCatalog,
      // 101%: AP+ below it is impossible (R5)
      [{ musicId: 10001, level: 3, achievement: 1010000, comboStatus }],
      musicIdMap,
    )

    expect(result.entries[0]!.comboFlag).toBe(flag)
  })

  it.each(SYNC_STATUSES)('maps AquaDX syncStatus %i to %s', (syncStatus, flag) => {
    const result = normalizeAquaDxRows(
      allDifficultiesCatalog,
      [{ musicId: 10001, level: 3, achievement: 1005000, syncStatus }],
      musicIdMap,
    )

    expect(result.entries[0]!.syncFlag).toBe(flag)
  })

  it('leaves AquaDX lamps empty when the export has no combo or sync status', () => {
    const result = normalizeAquaDxRows(
      allDifficultiesCatalog,
      [{ musicId: 10001, level: 3, achievement: 1005000 }],
      musicIdMap,
    )

    expect(result.entries[0]!.comboFlag).toBeNull()
    expect(result.entries[0]!.syncFlag).toBeNull()
  })

  const aquaSqliteRow = (overrides: { combo_status?: number; sync_status?: number }) =>
    normalizeAquaSqliteRows(allDifficultiesCatalog, {
      selectedUserId: 10,
      gameplays: [
        {
          id: 1,
          music_id: 10001,
          level: DifficultyEnum.Master,
          // 101%: AP+ below it is impossible (R5)
          achievement: 1010000,
          user_id: 10,
          type: TypeEnum.DX,
          ...overrides,
        },
      ],
    }).entries[0]!

  it.each(COMBO_STATUSES)('maps Aqua SQLite combo_status %i to %s', (combo_status, flag) => {
    expect(aquaSqliteRow({ combo_status }).comboFlag).toBe(flag)
  })

  it.each(SYNC_STATUSES)('maps Aqua SQLite sync_status %i to %s', (sync_status, flag) => {
    expect(aquaSqliteRow({ sync_status }).syncFlag).toBe(flag)
  })

  it.each([-1, 6, 7])('rejects an unknown status %i (R2) rather than reading it as no lamp', (status) => {
    const result = normalizeAquaSqliteRows(allDifficultiesCatalog, {
      selectedUserId: 10,
      gameplays: [
        {
          id: 1,
          music_id: 10001,
          level: DifficultyEnum.Master,
          achievement: 1010000,
          user_id: 10,
          type: TypeEnum.DX,
          combo_status: status,
          sync_status: status,
        },
      ],
    })
    expect(result.entries).toEqual([])
    expect(result.warnings).toMatchObject([{ code: 'impossible-score', rules: ['R2'] }])
  })

  it('keeps a SYNC PLAY record below FDX+ when merging duplicates', () => {
    const result = normalizeAquaSqliteRows(allDifficultiesCatalog, {
      selectedUserId: 10,
      gameplays: [5, 4].map((sync_status, index) => ({
        id: index,
        music_id: 10001,
        level: DifficultyEnum.Master,
        achievement: 1005000,
        user_id: 10,
        type: TypeEnum.DX,
        sync_status,
      })),
    })

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.syncFlag).toBe('fsdp')
  })
})

describe('maishift normalizer', () => {
  const maishiftRow = (overrides: Partial<Parameters<typeof normalizeMaishiftRecords>[1][number]> = {}) => ({
    chartId: 101,
    title: 'Song A',
    type: 'DX',
    difficulty: 'MASTER',
    level: '13',
    internalLevel: 130,
    achievement: 1005000,
    combo: 'ALL_PERFECT',
    sync: 'FULL_SYNC_DX_PLUS',
    dxScore: 2400,
    dxScoreMax: 2500,
    ...overrides,
  })

  it('maps achievement, lamps, DX score and B15/B35 buckets', () => {
    const result = normalizeMaishiftRecords(catalog, [maishiftRow()], { new: [101], old: [] })

    expect(result.warnings).toEqual([])
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]).toMatchObject({
      sheetId: SONG_A_MASTER,
      achievementRate: 100.5,
      comboFlag: 'ap',
      syncFlag: 'fsdp',
      dxScore: 2400,
      source: {
        provider: 'maishift',
        providerId: 101,
        providerSongName: 'Song A',
        best50Bucket: 'b15',
      },
    })
  })

  it('maps PLAYED lamps to null and all standard/DX difficulties and combo/sync flags', () => {
    const result = normalizeMaishiftRecords(
      allDifficultiesCatalog,
      [
        maishiftRow({
          chartId: 1,
          difficulty: 'BASIC',
          achievement: 990000,
          combo: 'PLAYED',
          sync: 'PLAYED',
          dxScore: 1000,
        }),
        maishiftRow({
          chartId: 2,
          difficulty: 'ADVANCED',
          achievement: 990000,
          combo: 'FULL_COMBO',
          sync: 'SYNC_PLAY',
          dxScore: 1000,
        }),
        maishiftRow({
          chartId: 3,
          difficulty: 'EXPERT',
          achievement: 990000,
          combo: 'FULL_COMBO_PLUS',
          sync: 'FULL_SYNC',
          dxScore: 1000,
        }),
        maishiftRow({
          chartId: 4,
          difficulty: 'MASTER',
          achievement: 1010000,
          combo: 'ALL_PERFECT_PLUS',
          sync: 'FULL_SYNC_PLUS',
          dxScore: 2400,
        }),
        maishiftRow({
          chartId: 5,
          difficulty: 'RE_MASTER',
          achievement: 1006000,
          combo: 'ALL_PERFECT',
          sync: 'FULL_SYNC_DX',
          dxScore: 2400,
        }),
      ],
      { new: [], old: [1, 4] },
    )

    expect(result.warnings).toEqual([])
    expect(result.entries).toHaveLength(5)
    expect(
      result.entries.map((entry) => [
        entry.identity.difficulty,
        entry.comboFlag,
        entry.syncFlag,
        entry.source?.best50Bucket,
      ]),
    ).toEqual([
      [DifficultyEnum.Basic, null, null, 'b35'],
      [DifficultyEnum.Advanced, 'fc', 'sync', undefined],
      [DifficultyEnum.Expert, 'fcp', 'fs', undefined],
      [DifficultyEnum.Master, 'app', 'fsp', 'b35'],
      [DifficultyEnum.ReMaster, 'ap', 'fsd', undefined],
    ])
  })

  it('resolves same-titled songs using level -> artist -> internalLevel tie-breakers', () => {
    const multiCatalog = buildSongCatalog(
      {
        ...data,
        songs: [
          {
            ...data.songs[0]!,
            id: 'dsng_linka00000',
            title: 'Link',
            artist: 'Circle A',
            sheets: [
              {
                ...data.songs[0]!.sheets[0]!,
                id: 'dsht_linka00000',
                type: TypeEnum.STD,
                level: '12',
                internalLevelValue: 12.4,
              },
            ],
          },
          {
            ...data.songs[0]!,
            id: 'dsng_linkb00000',
            title: 'Link',
            artist: 'Circle B',
            sheets: [
              {
                ...data.songs[0]!.sheets[0]!,
                id: 'dsht_linkb00000',
                type: TypeEnum.STD,
                level: '13+',
                internalLevelValue: 13.7,
              },
            ],
          },
          {
            ...data.songs[0]!,
            id: 'dsng_linkc00000',
            title: 'Link',
            artist: 'Circle C',
            sheets: [
              {
                ...data.songs[0]!.sheets[0]!,
                id: 'dsht_linkc00000',
                type: TypeEnum.STD,
                level: '13+',
                internalLevelValue: 13.9,
              },
            ],
          },
        ],
      },
      VersionEnum.CiRCLEPLUS,
    )

    // 1) Disambiguated by display level alone
    const byLevel = normalizeMaishiftRecords(
      multiCatalog,
      [maishiftRow({ chartId: 10, title: 'Link', type: 'STANDARD', level: '12', internalLevel: 124 })],
      { new: [], old: [] },
    )
    expect(byLevel.entries.map((entry) => entry.sheetId)).toEqual(['dsht_linka00000'])

    // 2) Disambiguated by artist from maishiftSongs when level ties
    const byArtist = normalizeMaishiftRecords(
      multiCatalog,
      [maishiftRow({ chartId: 42, title: 'Link', type: 'STANDARD', level: '13+', internalLevel: 137 })],
      { new: [], old: [42] },
      [{ id: 9, title: 'Link', artist: 'Circle B', type: 'STANDARD', charts: [{ id: 42 }] }],
    )
    expect(byArtist.entries.map((entry) => entry.sheetId)).toEqual(['dsht_linkb00000'])
    expect(byArtist.entries[0]!.source?.best50Bucket).toBe('b35')

    // 3) Disambiguated by internalLevel when level ties and maishiftSongs is absent
    const byConstant = normalizeMaishiftRecords(
      multiCatalog,
      [maishiftRow({ chartId: 43, title: 'Link', type: 'STANDARD', level: '13+', internalLevel: 139 })],
      { new: [], old: [] },
    )
    expect(byConstant.entries.map((entry) => entry.sheetId)).toEqual(['dsht_linkc00000'])
  })

  it('matches titles loosely across width and whitespace differences', () => {
    const wideCatalog = buildSongCatalog(
      {
        ...data,
        songs: [{ ...data.songs[0]!, title: 'ＡＢＣ　Song' }],
      },
      VersionEnum.CiRCLEPLUS,
    )
    const result = normalizeMaishiftRecords(wideCatalog, [maishiftRow({ title: 'ABC Song' })], { new: [], old: [] })
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0]!.sheetId).toBe(SONG_A_MASTER)
  })

  it('skips UTAGE, warns on missing/invalid fields, and enforces validateScore impossible-score rules', () => {
    const result = normalizeMaishiftRecords(
      catalog,
      [
        maishiftRow({ chartId: 1, title: 'Missing' }),
        maishiftRow({ chartId: 2, type: 'UTAGE' }),
        maishiftRow({ chartId: 3, difficulty: 'WORLDS_END' }),
        maishiftRow({ chartId: 4, achievement: -1 }),
        maishiftRow({ chartId: 5, achievement: 1020000 }),
        maishiftRow({ chartId: 6, achievement: 1000000, combo: 'ALL_PERFECT' }),
        maishiftRow({ chartId: 7, achievement: 1005000, combo: 'UNKNOWN_LAMP' }),
        maishiftRow({ chartId: 8, achievement: 1006000, combo: 'ALL_PERFECT', dxScore: 2600, dxScoreMax: 2500 }),
      ],
      { new: [], old: [] },
    )

    expect(result.entries).toEqual([])
    expect(result.warnings.map((w) => ({ code: w.code, rules: w.rules }))).toEqual([
      { code: 'sheet-not-found', rules: undefined },
      { code: 'invalid-type', rules: undefined },
      { code: 'invalid-difficulty', rules: undefined },
      { code: 'invalid-achievement', rules: undefined },
      { code: 'impossible-score', rules: ['R1'] },
      { code: 'impossible-score', rules: ['R6'] },
      { code: 'impossible-score', rules: ['R2'] },
      { code: 'impossible-score', rules: ['R3'] },
    ])
  })
})

describe('Diving-Fish full-catalog B50 hint overlay and masked rows', () => {
  it('overlays b15/b35 buckets onto full records and counts masked rows cleanly when skipMasked is enabled', () => {
    const stdCatalog = buildSongCatalog(
      {
        ...data,
        songs: [
          {
            ...data.songs[0]!,
            sheets: [
              { ...data.songs[0]!.sheets[0]!, id: SONG_A_MASTER, internalId: 10001, type: TypeEnum.DX },
              {
                ...data.songs[0]!.sheets[0]!,
                id: 'dsht_stdmasterx',
                internalId: 8,
                type: TypeEnum.STD,
                difficulty: DifficultyEnum.Master,
              },
            ],
          },
        ],
      },
      VersionEnum.CiRCLEPLUS,
    )

    const result = normalizeDivingFishRows(
      stdCatalog,
      [
        {
          achievements: 100.5,
          fc: 'ap',
          fs: null,
          level_index: 3,
          title: 'Song A',
          type: 'DX',
          song_id: 10001,
          dxScore: 1500,
        },
        {
          achievements: 99.1234,
          fc: null,
          fs: 'fs',
          level_index: 3,
          title: 'Song A',
          type: 'SD',
          song_id: 8,
          dxScore: 1200,
        },
        {
          achievements: 101,
          fc: 'ap',
          fs: null,
          level_index: 2,
          title: 'Song A',
          type: 'DX',
          song_id: 10001,
          dxScore: 0,
        },
      ],
      {
        b50: {
          dx: [{ song_id: 10001, title: 'Song A', type: 'DX', level_index: 3 }],
          sd: [{ song_id: 8, title: 'Song A', type: 'SD', level_index: 3 }],
        },
        skipMasked: true,
      },
    )

    expect(result.entries).toHaveLength(2)
    expect(result.entries[0]).toMatchObject({
      sheetId: SONG_A_MASTER,
      source: { best50Bucket: 'b15' },
    })
    expect(result.entries[1]).toMatchObject({
      sheetId: 'dsht_stdmasterx',
      source: { best50Bucket: 'b35' },
    })
    expect(result.warnings).toEqual([
      expect.objectContaining({
        provider: 'diving-fish',
        code: 'masked-score',
      }),
    ])
  })
})

describe('Kamaitachi PB normalizer', () => {
  const stdAndDxCatalog = buildSongCatalog(
    {
      ...data,
      songs: [
        {
          ...data.songs[0]!,
          id: 'dsng_std_and_dx0',
          title: 'Song StdDx',
          artist: 'Artist One',
          sheets: [
            ...[
              DifficultyEnum.Basic,
              DifficultyEnum.Advanced,
              DifficultyEnum.Expert,
              DifficultyEnum.Master,
              DifficultyEnum.ReMaster,
            ].map((difficulty, idx) => ({
              ...data.songs[0]!.sheets[0]!,
              id: `dsht_std_${idx}xxxxx`,
              internalId: 8,
              type: TypeEnum.STD,
              difficulty,
            })),
            ...[
              DifficultyEnum.Basic,
              DifficultyEnum.Advanced,
              DifficultyEnum.Expert,
              DifficultyEnum.Master,
              DifficultyEnum.ReMaster,
            ].map((difficulty, idx) => ({
              ...data.songs[0]!.sheets[0]!,
              id: `dsht_dx_${idx}xxxxxx`,
              internalId: 10030,
              type: TypeEnum.DX,
              difficulty,
            })),
          ],
        },
      ],
    },
    VersionEnum.CiRCLEPLUS,
  )

  it('matches primary charts by inGameID + type + difficulty and maps lamps, dxScore, and percent', () => {
    const result = normalizeKamaitachiPbs(stdAndDxCatalog, {
      songs: [{ id: 1, title: 'Different Title', artist: 'Someone' }],
      charts: [
        {
          chartID: 'c-std-basic',
          songID: 1,
          difficulty: 'Basic',
          level: '5',
          levelNum: 5.0,
          isPrimary: true,
          data: { inGameID: 8 },
        },
        {
          chartID: 'c-std-adv',
          songID: 1,
          difficulty: 'Advanced',
          isPrimary: true,
          data: { inGameID: 8 },
        },
        {
          chartID: 'c-std-exp',
          songID: 1,
          difficulty: 'Expert',
          isPrimary: true,
          data: { inGameID: 8 },
        },
        {
          chartID: 'c-std-mas',
          songID: 1,
          difficulty: 'Master',
          isPrimary: true,
          data: { inGameID: 8 },
        },
        {
          chartID: 'c-std-remas',
          songID: 1,
          difficulty: 'Re:Master',
          isPrimary: true,
          data: { inGameID: 8 },
        },
        {
          chartID: 'c-dx-mas',
          songID: 1,
          difficulty: 'DX Master',
          isPrimary: true,
          data: { inGameID: 10030 },
        },
        {
          chartID: 'c-dx-remas',
          songID: 1,
          difficulty: 'DX Re:Master',
          isPrimary: true,
          data: { inGameID: 10030 },
        },
      ],
      pbs: [
        {
          chartID: 'c-std-basic',
          songID: 1,
          scoreData: { percent: 75.5, lamp: 'FAILED' },
        },
        {
          chartID: 'c-std-adv',
          songID: 1,
          scoreData: { percent: 95.1234, lamp: 'CLEAR' },
        },
        {
          chartID: 'c-std-exp',
          songID: 1,
          scoreData: { percent: 99.0, lamp: 'FULL COMBO' },
        },
        {
          chartID: 'c-std-mas',
          songID: 1,
          scoreData: { percent: 100.1, lamp: 'FULL COMBO+' },
        },
        {
          chartID: 'c-std-remas',
          songID: 1,
          scoreData: { percent: 100.6, lamp: 'ALL PERFECT', optional: { dxScore: 2400 } },
        },
        {
          chartID: 'c-dx-mas',
          songID: 1,
          scoreData: { percent: 101.0, lamp: 'ALL PERFECT+', dxScore: 2500 },
        },
        {
          chartID: 'c-dx-remas',
          songID: 1,
          scoreData: { percent: 100.5, lamp: 'ALL PERFECT' },
        },
      ],
    })

    expect(result.warnings).toEqual([])
    expect(result.entries).toHaveLength(7)
    expect(result.entries[0]).toMatchObject({
      sheetId: 'dsht_std_0xxxxx',
      achievementRate: 75.5,
      comboFlag: null,
      syncFlag: null,
      source: { provider: 'kamaitachi', providerId: 'c-std-basic' },
    })
    expect(result.entries[0]).not.toHaveProperty('dxScore')
    expect(result.entries[1]!.comboFlag).toBeNull()
    expect(result.entries[2]!.comboFlag).toBe('fc')
    expect(result.entries[3]!.comboFlag).toBe('fcp')
    expect(result.entries[4]).toMatchObject({ comboFlag: 'ap', dxScore: 2400 })
    expect(result.entries[5]).toMatchObject({ sheetId: 'dsht_dx_3xxxxxx', comboFlag: 'app', dxScore: 2500 })
    expect(result.entries[6]).toMatchObject({ sheetId: 'dsht_dx_4xxxxxx', comboFlag: 'ap' })
  })

  it('skips non-primary PBs/charts and unknown difficulties', () => {
    const result = normalizeKamaitachiPbs(stdAndDxCatalog, {
      songs: [{ id: 1, title: 'Song StdDx' }],
      charts: [
        { chartID: 'c-non-primary', songID: 1, difficulty: 'DX Master', isPrimary: false, data: { inGameID: 10030 } },
        { chartID: 'c-unknown-diff', songID: 1, difficulty: 'UTAGE', isPrimary: true, data: { inGameID: 10030 } },
        { chartID: 'c-ok', songID: 1, difficulty: 'DX Basic', isPrimary: true, data: { inGameID: 10030 } },
      ],
      pbs: [
        { chartID: 'c-non-primary', songID: 1, scoreData: { percent: 100, lamp: 'CLEAR' } },
        { chartID: 'c-unknown-diff', songID: 1, scoreData: { percent: 100, lamp: 'CLEAR' } },
        { chartID: 'c-ok', songID: 1, isPrimary: false, scoreData: { percent: 100, lamp: 'CLEAR' } },
      ],
    })

    expect(result.entries).toEqual([])
    expect(result.warnings).toEqual([])
  })

  it('falls back to song title / altTitles disambiguated by artist, level, and levelNum', () => {
    const multiCatalog = buildSongCatalog(
      {
        ...data,
        songs: [
          {
            ...data.songs[0]!,
            id: 'dsng_linka00000',
            title: 'Link',
            artist: 'Circle A',
            sheets: [
              {
                ...data.songs[0]!.sheets[0]!,
                id: 'dsht_linka00000',
                internalId: undefined,
                type: TypeEnum.STD,
                level: '12',
                internalLevelValue: 12.4,
              },
            ],
          },
          {
            ...data.songs[0]!,
            id: 'dsng_linkb00000',
            title: 'Link',
            artist: 'Circle B',
            sheets: [
              {
                ...data.songs[0]!.sheets[0]!,
                id: 'dsht_linkb00000',
                internalId: undefined,
                type: TypeEnum.STD,
                level: '13+',
                internalLevelValue: 13.7,
              },
            ],
          },
          {
            ...data.songs[0]!,
            id: 'dsng_alt0000000',
            title: 'Canonical Title',
            artist: 'Alt Artist',
            sheets: [
              {
                ...data.songs[0]!.sheets[0]!,
                id: 'dsht_alt0000000',
                internalId: undefined,
                type: TypeEnum.DX,
                level: '14',
                internalLevelValue: 14.2,
              },
            ],
          },
        ],
      },
      VersionEnum.CiRCLEPLUS,
    )

    const result = normalizeKamaitachiPbs(multiCatalog, {
      songs: [
        { id: 1, title: 'Link', artist: 'Circle B' },
        { id: 2, title: 'Romanized Title', altTitles: ['Canonical Title'], artist: 'Alt Artist' },
      ],
      charts: [
        { chartID: 'c1', songID: 1, difficulty: 'Master', level: '13+', levelNum: 13.7, data: {} },
        { chartID: 'c2', songID: 2, difficulty: 'DX Master', level: '14', levelNum: 14.2, data: {} },
      ],
      pbs: [
        { chartID: 'c1', songID: 1, scoreData: { percent: 100.2, lamp: 'FULL COMBO+' } },
        { chartID: 'c2', songID: 2, scoreData: { percent: 99.8, lamp: 'CLEAR' } },
      ],
    })

    expect(result.warnings).toEqual([])
    expect(result.entries.map((entry) => entry.sheetId)).toEqual(['dsht_linkb00000', 'dsht_alt0000000'])
  })

  it('rejects impossible Kamaitachi scores via validateScore', () => {
    const result = normalizeKamaitachiPbs(stdAndDxCatalog, {
      songs: [{ id: 1, title: 'Song StdDx' }],
      charts: [{ chartID: 'c1', songID: 1, difficulty: 'DX Master', data: { inGameID: 10030 } }],
      pbs: [
        { chartID: 'c1', songID: 1, scoreData: { percent: 101.5, lamp: 'ALL PERFECT+' } },
        { chartID: 'c1', songID: 1, scoreData: { percent: 100.2, lamp: 'ALL PERFECT' } },
        { chartID: 'c1', songID: 1, scoreData: { percent: 100.0, lamp: 'UNKNOWN_LAMP' } },
        { chartID: 'c1', songID: 1, scoreData: { percent: 100.5, lamp: 'ALL PERFECT', dxScore: 3500 } },
      ],
    })

    expect(result.entries).toEqual([])
    expect(result.warnings.map((w) => ({ code: w.code, rules: w.rules }))).toEqual([
      { code: 'impossible-score', rules: ['R1'] },
      { code: 'impossible-score', rules: ['R6'] },
      { code: 'impossible-score', rules: ['R2'] },
      { code: 'impossible-score', rules: ['R3'] },
    ])
  })

  it('normalizes live Kamaitachi v3 payloads with opaque string songIDs and embedded chart.song', () => {
    const song = {
      id: 'S19d35e0d483de1de978',
      title: 'Song StdDx',
      artist: 'Artist One',
      altTitles: [] as string[],
    }
    const result = normalizeKamaitachiPbs(stdAndDxCatalog, {
      songs: [song],
      charts: [
        {
          chartID: 'c-v3-dx-master',
          song,
          difficulty: 'DX Master',
          level: '13+',
          levelNum: 13.7,
          isPrimary: true,
          data: { inGameID: 10030 },
        },
        {
          chartID: 'c-v3-title-fallback',
          song: { id: 'S999', title: 'Song StdDx', artist: 'Artist One', altTitles: [] },
          difficulty: 'Basic',
          level: '7',
          levelNum: 7.0,
          isPrimary: true,
          data: {},
        },
      ],
      pbs: [
        {
          chartID: 'c-v3-dx-master',
          songID: 'S19d35e0d483de1de978',
          scoreData: { percent: 101.0, lamp: 'ALL PERFECT+', dxScore: 2500 },
          isPrimary: true,
        },
        {
          chartID: 'c-v3-title-fallback',
          songID: 'S-not-in-songs-array',
          scoreData: { percent: 99.5, lamp: 'FULL COMBO' },
          isPrimary: true,
        },
      ],
    })

    expect(result.warnings).toEqual([])
    expect(result.entries).toMatchObject([
      { sheetId: 'dsht_dx_3xxxxxx', achievementRate: 101.0, comboFlag: 'app', dxScore: 2500 },
      { sheetId: 'dsht_std_0xxxxx', achievementRate: 99.5, comboFlag: 'fc' },
    ])
  })
})
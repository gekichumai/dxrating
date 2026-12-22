import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { VERSION_ID_MAP, VersionEnum } from '@gekichumai/dxdata'
import {
  compareDailyGuess,
  dailyPuzzleLevelSheet,
  getSongCatalog,
  isDailyAnswerCandidate,
  LATEST_REGION_VERSIONS,
  type Region,
  type SheetIdentity,
  type SongCatalog,
} from '@gekichumai/maimai-domain'
import { describe, expect, it } from 'vite-plus/test'
import { parseSheetFilterLink, sheetFilterLinkSearch } from '@/components/sheet/sheetFilterLink'
import { DXVersionToDXDataVersionEnumMap } from '@/models/context/AppContext'
import { sheetMatchesDifficultyFilter } from '@/pages/sheetDifficultyFilter'
import {
  chartPuzzleCombinedSearchPreset,
  chartPuzzleSheetSearchPreset,
  chartPuzzleSongSearchPreset,
  dailyPuzzleHints,
  dailyPuzzleSearchPreset,
  hasDailyPuzzleHints,
  levelLabelBounds,
} from './dailyPuzzleHints'

const feedback = (overrides: Partial<DailyGuessFeedbackDto> = {}): DailyGuessFeedbackDto => ({
  songId: 'dsng_aaaaaaaaaa',
  solved: false,
  genre: { value: 'maimai', verdict: 'miss' },
  version: { value: 'FiNALE', verdict: 'miss', direction: null },
  bpm: { value: null, verdict: 'miss', direction: null },
  level: { value: null, internalLevel: null, verdict: 'miss', direction: null },
  artist: { value: 'Someone', verdict: 'miss' },
  ...overrides,
})

describe('dailyPuzzleHints', () => {
  it('knows nothing from misses without a direction', () => {
    const hints = dailyPuzzleHints([feedback()])
    expect(hints).toEqual({ genre: null, versions: null, bpm: null, level: null, artist: null })
    expect(hasDailyPuzzleHints(hints)).toBe(false)
  })

  it('reads near and miss with a direction as ranges, and narrows them across guesses', () => {
    const hints = dailyPuzzleHints([
      // Near and newer: one or two versions after Splash PLUS
      feedback({ version: { value: 'Splash PLUS', verdict: 'near', direction: 'higher' } }),
      // A miss and lower: more than 15 BPM below 257, so 241 at most
      feedback({ bpm: { value: 257, verdict: 'miss', direction: 'lower' } }),
      // Near and lower: 0.1 to 0.5 below 14.5
      feedback({ level: { value: '14', internalLevel: 14.5, verdict: 'near', direction: 'lower' } }),
      // A miss and higher: more than 0.5 above 13.3
      feedback({ level: { value: '13', internalLevel: 13.3, verdict: 'miss', direction: 'higher' } }),
    ])
    expect(hints.versions).toEqual(['UNiVERSE', 'UNiVERSE PLUS'])
    expect(hints.bpm).toEqual({ min: null, max: 241 })
    expect(hints.level).toEqual({ min: 14, max: 14.4, tables: ['14'] })
  })

  it('names a matched genre, artist and exact values', () => {
    const hints = dailyPuzzleHints([
      feedback({
        genre: { value: 'POPS＆アニメ', verdict: 'match' },
        bpm: { value: 180, verdict: 'match', direction: null },
        level: { value: '13+', internalLevel: 13.7, verdict: 'match', direction: null },
        artist: { value: 'Demo artist', verdict: 'match' },
      }),
    ])
    expect(hints).toMatchObject({
      genre: 'POPS＆アニメ',
      bpm: { min: 180, max: 180 },
      level: { min: 13.7, max: 13.7, tables: ['13+'] },
      artist: 'Demo artist',
    })
  })

  it('lists the 13 and 13+ tables for a range across 13.6', () => {
    const hints = dailyPuzzleHints([
      feedback({ level: { value: '13', internalLevel: 13.3, verdict: 'near', direction: 'higher' } }),
    ])
    expect(hints.level).toEqual({ min: 13.4, max: 13.8, tables: ['13+', '13'] })
  })

  it('never rules out the real answer, for any guess against any answer in the catalog', () => {
    const songs = catalogSnapshot.songs.filter((song) => song.bpm && song.category !== '宴会場')
    const pick = (seed: number) => songs[(seed * 7919) % songs.length]!
    // What each round's hints claim that the answer contradicts; collected, so every round is asserted at once
    const ruledOut: string[] = []
    for (let round = 0; round < 200; round++) {
      const answer = pick(round)
      const guesses = [1, 2, 3, 4, 5].map((offset) => compareDailyGuess(pick(round * 31 + offset), answer))
      const hints = dailyPuzzleHints(guesses)
      const truth = compareDailyGuess(answer, answer)
      const where = `${answer.title} (round ${round})`
      if (hints.versions && !(hints.versions as string[]).includes(truth.version.value))
        ruledOut.push(`${where}: version`)
      const bpm = truth.bpm.value
      if (hints.bpm && bpm !== null && (bpm < (hints.bpm.min ?? -Infinity) || bpm > (hints.bpm.max ?? Infinity))) {
        ruledOut.push(`${where}: bpm`)
      }
      const level = truth.level.internalLevel
      if (hints.level && level !== null && (level < hints.level.min || level > hints.level.max)) {
        ruledOut.push(`${where}: level`)
      }
      if (hints.genre && hints.genre !== truth.genre.value) ruledOut.push(`${where}: genre`)
      if (hints.artist && hints.artist !== truth.artist.value) ruledOut.push(`${where}: artist`)
    }
    expect(ruledOut).toEqual([])
  })

  describe('dailyPuzzleSearchPreset', () => {
    type Song = (typeof catalogSnapshot.songs)[number]
    /** Every game version and region a visitor can pick: the catalogs the chart list can show */
    const visitors = (['jp', 'intl', 'cn', '_generic'] as const).flatMap((region) =>
      Object.values(DXVersionToDXDataVersionEnumMap).map((version) => ({ region, version })),
    )
    const catalogOf = (visitor: { region: Region; version: VersionEnum }) =>
      getSongCatalog(catalogSnapshot, visitor.version, visitor.region)
    const latest = (region: 'jp' | 'intl' | 'cn') => catalogOf({ region, version: LATEST_REGION_VERSIONS[region] })

    /**
     * Whether the chart search, after following the link, lists any chart of the song: the list's filters over the
     * visitor's catalog (computeSortFilteredSheets in SheetList.tsx). The list starts from the default filters, whose
     * version filter holds every version, and keeps only the versions up to the visitor's: a chart newer than the
     * visitor's game version is never listed, whatever the link sets.
     */
    const sheetsBySong = new WeakMap<SongCatalog, Map<string, SongCatalog['sheets'][number][]>>()
    const sheetsOf = (catalog: SongCatalog, songId: string) => {
      let bySong = sheetsBySong.get(catalog)
      if (!bySong) {
        bySong = new Map()
        for (const sheet of catalog.sheets) bySong.set(sheet.songId, [...(bySong.get(sheet.songId) ?? []), sheet])
        sheetsBySong.set(catalog, bySong)
      }
      return bySong.get(songId) ?? []
    }
    const searchListsSong = (song: Song, search: ReturnType<typeof sheetFilterLinkSearch>, catalog: SongCatalog) => {
      // The list shows the link's preset with the URL genre laid over it
      const preset = { ...parseSheetFilterLink(search), ...(search.genre && { categories: [search.genre] }) }
      const visitorVersionId = VERSION_ID_MAP.get(catalog.version)!
      const versions = (preset.versions ?? Object.values(VersionEnum)).filter(
        (version) => VERSION_ID_MAP.get(version)! <= visitorVersionId,
      )
      return sheetsOf(catalog, song.id).some(
        (sheet) =>
          (!preset.categories || preset.categories.includes(song.category)) &&
          versions.includes(sheet.version as VersionEnum) &&
          (!preset.internalLevelValue ||
            (sheet.internalLevelValue >= preset.internalLevelValue.min &&
              sheet.internalLevelValue <= preset.internalLevelValue.max)) &&
          sheetMatchesDifficultyFilter(sheet, preset.difficulties),
      )
    }
    const songNamed = (title: string) => catalogSnapshot.songs.find((song) => song.title === title)!
    const exactLevel = (song: Song) =>
      feedback({
        genre: { value: song.category, verdict: 'match' },
        level: {
          value: '13',
          internalLevel: dailyPuzzleLevelSheet(song)!.internalLevelValue,
          verdict: 'match',
          direction: null,
        },
      })

    it('leaves the versions out when the level is known: the level chart can be from a later version', () => {
      const answer = songNamed('ネコ日和。')
      const hints = dailyPuzzleHints([
        feedback({
          genre: { value: answer.category, verdict: 'match' },
          version: { value: answer.version!, verdict: 'match', direction: null },
          level: { value: '13+', internalLevel: 13.7, verdict: 'match', direction: null },
        }),
      ])
      expect(hints.versions).toEqual([answer.version])
      const catalog = latest('jp')
      const search = sheetFilterLinkSearch(dailyPuzzleSearchPreset(hints, { version: catalog.version, catalog })!)
      expect(search).toEqual({ genre: answer.category, constant: '13.7-13.7', difficulties: 'master' })
      expect(searchListsSong(answer, search, catalog)).toBe(true)
    })

    it("widens the level to the visitor's own values: a chart CN rates otherwise stays in the list", () => {
      const answer = songNamed('前前前世')
      const raw = dailyPuzzleLevelSheet(answer)!
      const catalog = latest('cn')
      const listed = catalog.getByIdentity({
        songId: answer.id,
        type: raw.type,
        difficulty: raw.difficulty,
      } as SheetIdentity)!
      // The clue's value and CN's differ for this chart
      expect(listed.internalLevelValue).not.toBe(raw.internalLevelValue)
      const hints = dailyPuzzleHints([exactLevel(answer)])
      const preset = dailyPuzzleSearchPreset(hints, { version: catalog.version, catalog })!
      expect(preset.internalLevelValue!.min).toBeLessThanOrEqual(listed.internalLevelValue)
      expect(preset.internalLevelValue!.max).toBeGreaterThanOrEqual(raw.internalLevelValue)
      expect(searchListsSong(answer, sheetFilterLinkSearch(preset), catalog)).toBe(true)
      // Where the visitor's catalog agrees with the clue, the range is the clue's own
      const generic = latest('jp')
      expect(generic.getByIdentity(listed.identity)!.internalLevelValue).toBe(raw.internalLevelValue)
      expect(
        dailyPuzzleSearchPreset(hints, { version: generic.version, catalog: generic })!.internalLevelValue,
      ).toEqual({ min: raw.internalLevelValue, max: raw.internalLevelValue })
    })

    it('widens the level by the MASTER charts the visitor sees when the level chart is newer than their version', () => {
      // The level chart is DX MASTER 13.2 from CiRCLE, which CN's PRiSM PLUS does not list; its STD MASTER is there
      const answer = songNamed('怪盗Rのテーマ')
      const raw = dailyPuzzleLevelSheet(answer)!
      expect(raw.version).toBe(VersionEnum.CiRCLE)
      const hints = dailyPuzzleHints([exactLevel(answer)])
      for (const catalog of [latest('cn'), catalogOf({ region: 'jp', version: VersionEnum.PRiSMPLUS })]) {
        expect(VERSION_ID_MAP.get(catalog.version)!).toBeLessThan(VERSION_ID_MAP.get(raw.version as VersionEnum)!)
        const preset = dailyPuzzleSearchPreset(hints, { version: catalog.version, catalog })!
        expect(preset.internalLevelValue!.min).toBeLessThan(raw.internalLevelValue)
        expect(searchListsSong(answer, sheetFilterLinkSearch(preset), catalog), catalog.version).toBe(true)
      }
    })

    it('leaves the level out until the catalog has loaded', () => {
      const answer = songNamed('前前前世')
      const hints = dailyPuzzleHints([exactLevel(answer)])
      expect(dailyPuzzleSearchPreset(hints, { version: VersionEnum.PRiSMPLUS, catalog: null })).toEqual({
        categories: [answer.category],
      })
    })

    it("filters by version when nothing is known about the level, unless a version is newer than the visitor's", () => {
      const hints = dailyPuzzleHints([
        feedback({ version: { value: 'Splash PLUS', verdict: 'near', direction: 'higher' } }),
      ])
      expect(
        sheetFilterLinkSearch(dailyPuzzleSearchPreset(hints, { version: VersionEnum.MAGiCAL, catalog: null })!),
      ).toEqual({ versions: 'universe,universe-plus' })
      const newest = dailyPuzzleHints([
        feedback({ version: { value: VersionEnum.CiRCLE, verdict: 'near', direction: 'higher' } }),
      ])
      expect(newest.versions).toContain(VersionEnum.MAGiCAL)
      expect(dailyPuzzleSearchPreset(newest, { version: VersionEnum.CiRCLEPLUS, catalog: null })).toBeNull()
    })

    it("always lists the answer, for any guesses against every answer candidate, in every visitor's catalog", () => {
      const songs = catalogSnapshot.songs.filter((song) => song.bpm && song.category !== '宴会場')
      const answers = catalogSnapshot.songs.filter((song) => isDailyAnswerCandidate(song, '2099-01-01'))
      expect(answers.length).toBeGreaterThan(1000)
      const pick = (seed: number) => songs[(seed * 7919) % songs.length]!
      const rounds = answers.map((answer, index) => {
        // A guess with the answer's level and one with its version, so both clues are known together
        const guesses = [
          ...[1, 2, 3].map((offset) => compareDailyGuess(pick(index * 31 + offset), answer)),
          compareDailyGuess(answer, answer),
        ]
        const withoutLevel = guesses.map((guess) => ({ ...guess, level: { ...guess.level, internalLevel: null } }))
        return { answer, hints: dailyPuzzleHints(guesses), versionHints: dailyPuzzleHints(withoutLevel) }
      })
      let regional = 0
      // The links that would not list the answer; collected, so every visitor and answer is asserted at once
      const missed: string[] = []
      for (const visitor of visitors) {
        const catalog = catalogOf(visitor)
        for (const { answer, hints, versionHints } of rounds) {
          // An answer newer than the visitor's game version is in no list of theirs, whatever the link
          if (!searchListsSong(answer, {}, catalog)) continue
          const where = `${answer.title} on ${visitor.region} ${visitor.version}`
          const preset = dailyPuzzleSearchPreset(hints, { version: visitor.version, catalog })
          if (preset && !searchListsSong(answer, sheetFilterLinkSearch(preset), catalog)) missed.push(where)
          if (preset?.internalLevelValue && hints.level) {
            const { min, max } = preset.internalLevelValue
            if (min !== hints.level.min || max !== hints.level.max) regional++
          }
          // The version clue alone also keeps the answer, and before the catalog has loaded
          for (const [label, known] of [
            ['level unknown', versionHints],
            ['every clue', hints],
          ] as const) {
            const versionsOnly = dailyPuzzleSearchPreset(known, { version: visitor.version, catalog: null })
            if (versionsOnly && !searchListsSong(answer, sheetFilterLinkSearch(versionsOnly), catalog)) {
              missed.push(`${where} (${label})`)
            }
          }
        }
      }
      expect(missed).toEqual([])
      // The catalogs differ from the clue's values for some charts, so some ranges were widened
      expect(regional).toBeGreaterThan(0)
    })

    describe('chart puzzle one-click search presets', () => {
      it('maps maimai DX level labels to internal level bounds', () => {
        expect(levelLabelBounds('12+')).toEqual({ min: 12.6, max: 12.9 })
        expect(levelLabelBounds('12')).toEqual({ min: 12.0, max: 12.5 })
        expect(levelLabelBounds('6')).toEqual({ min: 6.0, max: 6.9 })
        expect(levelLabelBounds('15')).toEqual({ min: 15.0, max: 15.0 })
        expect(levelLabelBounds('6+')).toBeNull()
        expect(levelLabelBounds('15+')).toBeNull()
        expect(levelLabelBounds('07')).toBeNull()
        expect(levelLabelBounds('13?')).toBeNull()
      })

      it('drops contradicting level bounds consistently across null and loaded catalogs', () => {
        const guesses = [
          feedback({
            level: { value: '14', internalLevel: 14.0, verdict: 'match', direction: null },
          }),
        ]
        const hints = {
          wideAvailable: true,
          sheet: { type: 'std' as const, level: '12+' },
          song: { genre: 'maimai', bpmBand: '160–179' },
        }
        const loadedCatalog = catalogOf({ region: 'jp', version: VersionEnum.MAGiCAL })
        expect(
          sheetFilterLinkSearch(
            chartPuzzleCombinedSearchPreset(guesses, hints, { version: VersionEnum.MAGiCAL, catalog: null })!,
          ),
        ).toEqual({ genre: 'maimai', filters: 'default' })
        expect(
          sheetFilterLinkSearch(
            chartPuzzleCombinedSearchPreset(guesses, hints, { version: VersionEnum.MAGiCAL, catalog: loadedCatalog })!,
          ),
        ).toEqual({ genre: 'maimai', filters: 'default' })
      })

      it('builds valid search presets for sheet, song, and combined clues', () => {
        const sheetPreset = chartPuzzleSheetSearchPreset(
          { type: 'std', level: '12+' },
          { version: VersionEnum.MAGiCAL, catalog: null },
        )
        expect(sheetFilterLinkSearch(sheetPreset!)).toEqual({
          constant: '12.6-12.9',
          difficulties: 'master',
        })

        expect(sheetFilterLinkSearch(chartPuzzleSongSearchPreset({ genre: 'maimai', bpmBand: '160–179' })!)).toEqual({
          genre: 'maimai',
          filters: 'default',
        })
        expect(chartPuzzleSongSearchPreset({ genre: 'UnknownGenre', bpmBand: '160–179' })).toBeNull()

        const combined = chartPuzzleCombinedSearchPreset(
          [
            feedback({
              level: { value: '12+', internalLevel: 12.7, verdict: 'near', direction: 'higher' },
            }),
          ],
          {
            wideAvailable: true,
            sheet: { type: 'std', level: '12+' },
            song: { genre: 'maimai', bpmBand: '160–179' },
          },
          { version: VersionEnum.MAGiCAL, catalog: null },
        )
        expect(sheetFilterLinkSearch(combined!)).toEqual({
          genre: 'maimai',
          constant: '12.8-12.9',
          difficulties: 'master',
        })
      })

      it("always lists the answer from sheet and combined presets in every visitor's catalog", () => {
        const answers = catalogSnapshot.songs.filter((song) => isDailyAnswerCandidate(song, '2099-01-01'))
        const missed: string[] = []
        for (const visitor of visitors) {
          const catalog = catalogOf(visitor)
          const sheetCache = new Map<string, ReturnType<typeof sheetFilterLinkSearch> | null>()
          const combinedCache = new Map<string, ReturnType<typeof sheetFilterLinkSearch> | null>()
          for (const answer of answers) {
            if (!searchListsSong(answer, {}, catalog)) continue
            const sheet = dailyPuzzleLevelSheet(answer)
            if (!sheet) continue
            let sheetSearch = sheetCache.get(sheet.level)
            if (sheetSearch === undefined) {
              const preset = chartPuzzleSheetSearchPreset(
                { type: sheet.type === 'dx' ? 'dx' : 'std', level: sheet.level },
                { version: visitor.version, catalog },
              )
              sheetSearch = preset ? sheetFilterLinkSearch(preset) : null
              sheetCache.set(sheet.level, sheetSearch)
            }
            if (sheetSearch && !searchListsSong(answer, sheetSearch, catalog)) {
              missed.push(`${answer.title} sheet on ${visitor.region} ${visitor.version}`)
            }
            const combinedKey = `${sheet.level}|${answer.category}`
            let combinedSearch = combinedCache.get(combinedKey)
            if (combinedSearch === undefined) {
              const preset = chartPuzzleCombinedSearchPreset(
                [],
                {
                  wideAvailable: true,
                  sheet: { type: sheet.type === 'dx' ? 'dx' : 'std', level: sheet.level },
                  song: { genre: answer.category, bpmBand: '160–179' },
                },
                { version: visitor.version, catalog },
              )
              combinedSearch = preset ? sheetFilterLinkSearch(preset) : null
              combinedCache.set(combinedKey, combinedSearch)
            }
            if (combinedSearch && !searchListsSong(answer, combinedSearch, catalog)) {
              missed.push(`${answer.title} combined on ${visitor.region} ${visitor.version}`)
            }
          }
        }
        expect(missed).toEqual([])
      })
    })
  })
})
import { DifficultyEnum, TypeEnum, VersionEnum } from '@gekichumai/dxdata'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { describe, expect, it } from 'vite-plus/test'
import { buildSongHubLinks, SONG_HUB_NEIGHBOURS_PER_SIDE } from '../songHubLinks'

const songs = catalogSnapshot.songs

/** A current song whose Master sits in the middle of a busy internal level table */
const midTableSong = songs.find((song) =>
  song.sheets.some(
    (sheet) =>
      sheet.difficulty === DifficultyEnum.Master &&
      sheet.type === TypeEnum.DX &&
      sheet.level === '13+' &&
      sheet.serverIds.includes('jp') &&
      sheet.internalLevelValue > 13.7 &&
      sheet.internalLevelValue < 13.9,
  ),
)!

describe('buildSongHubLinks', () => {
  it('links the tables, version pages and plates of the song’s charts', () => {
    const links = buildSongHubLinks(catalogSnapshot, midTableSong)

    expect(links.constantLevels).toContain('13+')
    expect(links.versions.length).toBeGreaterThan(0)
    expect(links.versions.length).toBeLessThanOrEqual(3)
    expect(links.mainChart).toMatchObject({ difficulty: DifficultyEnum.Master })
    expect(links.mainChart!.ratingSssPlus).toBeGreaterThan(290)
  })

  it('lists other songs beside the main chart, highest internal level first, each song once', () => {
    const links = buildSongHubLinks(catalogSnapshot, midTableSong)
    const ids = links.neighbours.map((neighbour) => neighbour.songId)

    expect(links.neighbours).toHaveLength(SONG_HUB_NEIGHBOURS_PER_SIDE * 2)
    expect(ids).not.toContain(midTableSong.id)
    expect(new Set(ids).size).toBe(ids.length)
    const constants = links.neighbours.map((neighbour) => Number(neighbour.constant))
    expect(constants).toEqual([...constants].sort((a, b) => b - a))
    // Neighbours, not the whole table: every one is within a few tenths of the main chart
    for (const constant of constants) {
      expect(Math.abs(constant - Number(links.mainChart!.constant))).toBeLessThanOrEqual(0.3)
    }
  })

  it('links an SD-era song to its version plate and to 舞', () => {
    const sdSong = songs.find(
      (song) =>
        song.version === VersionEnum.MaimaiPLUS &&
        song.sheets.some((sheet) => sheet.type === TypeEnum.STD && sheet.serverIds.includes('jp')),
    )!
    const plateIds = buildSongHubLinks(catalogSnapshot, sdSong).plates.map((plate) => plate.id)

    // 真 has no 将, so its 極 stands in; 覇者 repeats 舞's songs and is left out
    expect(plateIds).toContain('shin-ver-kiwami')
    expect(plateIds).toContain('mai-sho')
    expect(plateIds).not.toContain('ha-hasha')
  })

  it('has no rating line or neighbours for a song without a tabled chart', () => {
    const utageOnly = songs.find((song) => song.sheets.every((sheet) => sheet.type === TypeEnum.UTAGE))!
    const links = buildSongHubLinks(catalogSnapshot, utageOnly)

    expect(links.mainChart).toBeNull()
    expect(links.neighbours).toEqual([])
    expect(links.constantLevels).toEqual([])
  })
})
import type { ServerEnum } from '@gekichumai/dxdata'
import { CategoryEnum, DifficultyEnum, TypeEnum, VersionEnum } from '@gekichumai/dxdata'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { FlattenedSheet } from '@/songs'
import { SheetListItem, SheetListItemContent } from '../SheetListItem'
import { buildSongHubChartPath } from '../sheetLinks'

vi.mock('posthog-js/react', () => ({
  usePostHog: () => null,
}))

vi.mock('web-haptics/react', () => ({
  useWebHaptics: () => ({
    trigger: vi.fn(),
  }),
}))

function makeSheet(type: TypeEnum): FlattenedSheet {
  return {
    id: `song-1:${type}:master`,
    songId: 'song-1',
    identity: {
      songId: 'song-1',
      type,
      difficulty: DifficultyEnum.Master,
    },
    title: 'Song Title',
    artist: 'Artist',
    category: CategoryEnum.Maimai,
    bpm: 120,
    imageName: 'song-image',
    isNew: false,
    type,
    difficulty: DifficultyEnum.Master,
    level: '13',
    internalLevelValue: 13,
    noteCounts: {},
    serverIds: ['jp', 'intl', 'usa', 'cn'] as ServerEnum[],
    version: VersionEnum.CiRCLEPLUS,
    isSpecial: false,
    isLocked: false,
    isTypeUtage: type === TypeEnum.UTAGE || type === TypeEnum.UTAGE2P,
    isRatingEligible: type !== TypeEnum.UTAGE && type !== TypeEnum.UTAGE2P,
    comment: '',
    searchAcronyms: [],
    releaseDateTimestamp: 0,
    tags: [],
  }
}

const getFocusableElements = (container: HTMLElement) =>
  Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.hasAttribute('disabled') && element.getAttribute('aria-hidden') !== 'true')

describe('SheetListItem', () => {
  it('renders the row as a single focusable link', () => {
    const { container } = render(<SheetListItem sheet={makeSheet(TypeEnum.DX)} />)

    const sheetLink = screen.getByRole('link', { name: /Song Title/ })
    const focusableElements = getFocusableElements(container)

    expect(focusableElements).toHaveLength(1)
    expect(focusableElements[0]).toBe(sheetLink)
  })
})

/** Xaleid◆scopiX's DX EXPERT, as dxdata.json lists it: a song id that needs percent-encoding in a path */
const xaleidscopixDxExpert: FlattenedSheet = {
  id: 'Xaleid◆scopiX:dx:expert',
  songId: 'Xaleid◆scopiX',
  identity: { songId: 'Xaleid◆scopiX', type: TypeEnum.DX, difficulty: DifficultyEnum.Expert },
  title: 'Xaleid◆scopiX',
  artist: 'xi',
  category: CategoryEnum.Maimai,
  bpm: 180,
  imageName: 'e84a9114bdc2482c819aa18ab8e1114ba007ee207a3c53405fd3f41a063faaef',
  isNew: false,
  type: TypeEnum.DX,
  difficulty: DifficultyEnum.Expert,
  level: '13+',
  internalLevelValue: 13.7,
  noteCounts: {},
  serverIds: ['jp', 'intl', 'usa', 'cn'] as ServerEnum[],
  version: VersionEnum.PRiSMPLUS,
  isSpecial: false,
  isLocked: false,
  isTypeUtage: false,
  isRatingEligible: true,
  comment: '',
  searchAcronyms: [],
  releaseDateTimestamp: Date.UTC(2025, 6, 11),
  tags: [],
}

describe('SheetListItem links', () => {
  it('links to the chart page by default', () => {
    render(<SheetListItem sheet={xaleidscopixDxExpert} />)

    expect(screen.getByRole('link', { name: /Xaleid◆scopiX/ }).getAttribute('href')).toBe(
      '/songs/Xaleid%E2%97%86scopiX/dx/expert',
    )
  })

  it('links to the href it is given, such as the chart on its song hub', () => {
    render(<SheetListItem sheet={xaleidscopixDxExpert} href={buildSongHubChartPath(xaleidscopixDxExpert)} />)

    expect(screen.getByRole('link', { name: /Xaleid◆scopiX/ }).getAttribute('href')).toBe(
      '/songs/Xaleid%E2%97%86scopiX#chart-dx-expert',
    )
  })
})

describe('SheetListItemContent', () => {
  it('uses the song title for cover art alt text', () => {
    render(<SheetListItemContent sheet={makeSheet(TypeEnum.DX)} />)

    expect(screen.getByRole('img', { name: 'Cover art for Song Title' })).toBeTruthy()
    expect(screen.queryByRole('img', { name: 'song-image' })).toBeNull()
  })

  it('uses descriptive alt text for the DX type badge', () => {
    render(<SheetListItemContent sheet={makeSheet(TypeEnum.DX)} enableSheetImage={false} />)

    expect(screen.getByRole('img', { name: 'DX chart' }).getAttribute('src')).toBe(
      'https://shama.dxrating.net/images/type_dx.png',
    )
  })

  it('uses one descriptive accessible label for the Utage 2P badge artwork', () => {
    render(<SheetListItemContent sheet={makeSheet(TypeEnum.UTAGE2P)} enableSheetImage={false} />)

    expect(screen.getByRole('img', { name: 'Buddy chart' })).toBeTruthy()
    expect(screen.queryByRole('img', { name: 'utage2p' })).toBeNull()
  })
})
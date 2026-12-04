import { parseFriendCode } from './parseFriendCode'
import { parseMusicRecordNode } from './parseMusicRecordNode'
import { parsePlaylogDetailPage, parsePlaylogIdx } from './parsePlaylogDetail'
import { parseHomePlayerProfile } from './parsePlayerProfile'
import { parseRecentRecordNode } from './parseRecentRecordNode'
import type { RecentPlay } from './record'

// Every maimai NET page the backend reads, with the parser that reads it and the real pages it is held to
// (gekichumai/meta#79). Parsers written against invented markup failed on real pages (#704's nameplate page, #705's
// playlog detail page, fixed in #707), so a parser is registered here with at least one recording of its own kind in
// `__fixtures__/pages/`, and `net-pages.test.ts` reads every recording with it. The client reads pages only through
// `readNetPage`; nothing else in the backend imports a parser or queries a NET page.

export type NetRegion = 'jp' | 'intl'

export type NetPageKind = 'playlog-detail' | 'player-block' | 'friend-code' | 'record-recent' | 'record-music'

/** A recorded real page of a kind: `__fixtures__/pages/<kind>-<variant>.html`, its source named in its header comment */
export type NetPageRecording<K extends string = NetPageKind> = `${K}-${string}.html`

export interface NetPage<K extends string, A> {
  /** Reads the page; null, an empty list or an empty object when it does not have the markup */
  readonly read: (page: Document, region: NetRegion) => A
  /** At least one recorded page of this kind: a parser with no recording of its page cannot be registered */
  readonly recordings: readonly [NetPageRecording<K>, ...NetPageRecording<K>[]]
  /** Recordings of other kinds that show this markup too (the player block tops every player page) */
  readonly alsoIn?: readonly NetPageRecording[]
}

export const NET_PAGES = {
  'playlog-detail': {
    read: (page: Document) => parsePlaylogDetailPage(page),
    recordings: [
      'playlog-detail-jp-dx.html',
      'playlog-detail-jp-std.html',
      'playlog-detail-intl-dx.html',
      'playlog-detail-intl-utage.html',
    ],
  },
  'player-block': {
    read: (page: Document, region: NetRegion) => parseHomePlayerProfile(page, region),
    recordings: ['player-block-intl.html'],
    alsoIn: ['friend-code-cn.html'],
  },
  'friend-code': {
    read: (page: Document) => parseFriendCode(page),
    recordings: ['friend-code-cn.html'],
  },
  'record-recent': {
    /** Each play of the recent page with the `idx` its detail button submits */
    read: (page: Document) =>
      Array.from(page.querySelectorAll('.wrapper > div.p_10')).flatMap((node): RecentPlay[] => {
        const playlogIdx = parsePlaylogIdx(node)
        return parseRecentRecordNode(node).map((record) => (playlogIdx ? { record, playlogIdx } : { record }))
      }),
    recordings: ['record-recent-jp.html', 'record-recent-intl.html'],
  },
  'record-music': {
    read: (page: Document) => Array.from(page.querySelectorAll('.w_450.m_15.p_r.f_0')).flatMap(parseMusicRecordNode),
    recordings: ['record-music-intl.html'],
  },
} as const satisfies { readonly [K in NetPageKind]: NetPage<K, unknown> }

type ReaderOf<K extends NetPageKind> = (typeof NET_PAGES)[K]['read']

/** Reads a maimai NET page with the parser registered for its kind */
export const readNetPage = <K extends NetPageKind>(
  kind: K,
  ...args: Parameters<ReaderOf<K>>
): ReturnType<ReaderOf<K>> =>
  (NET_PAGES[kind].read as (...read: unknown[]) => unknown)(...args) as ReturnType<ReaderOf<K>>
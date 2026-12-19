import type * as OpenAPI from '@openapi-spec/types/v3.1'

type OperationExamples = {
  parameters?: Readonly<Record<string, unknown>>
  request?: unknown
  response: unknown
  /** One example body per documented error status (the contract's `.errors`) */
  errors?: Readonly<Record<string, unknown>>
}

const songId = 'dsng_d9dbdcaw9v'
const sheetId = 'dsht_jxnmx39rwt'
const sheetType = 'std'
const sheetDifficulty = 'master'
const connectionId = 'primary-maimai-account'

const tagGroup = {
  id: 1,
  localized_name: { en: 'Patterns', ja: 'パターン', 'zh-Hans': '配置' },
  color: '#7dd3fc',
}

const tag = {
  id: 1,
  localized_name: { en: 'Umiyuri', ja: 'ウミユリ配置', 'zh-Hans': '错位' },
  localized_description: {
    en: 'Complete the intervening notes before returning to the star slide.',
    ja: 'ほかのノーツを処理してからスターのスライドに戻る配置です。',
    'zh-Hans': '先完成其他音符，再回来完成星星条的一种配置。',
  },
  group_id: 1,
}

const tagSong = {
  song_id: songId,
  sheet_id: sheetId,
  sheet_type: sheetType,
  sheet_difficulty: sheetDifficulty,
  tag_id: 1,
  score: 4,
}

const tagSongId = 1842

const sheetTagSong = {
  id: tagSongId,
  song_id: songId,
  sheet_id: sheetId,
  sheet_type: sheetType,
  sheet_difficulty: sheetDifficulty,
  tag_id: 1,
  created_at: '2026-08-30T15:04:05.000Z',
  created_by: 'oB6yUYcOJXNb2Ls0KHXk3TkfLgZQ7Sxl',
  upvotes: 5,
  downvotes: 1,
  score: 4,
}

const arcadeInstallation = {
  id: 'dins_mtd92acetd',
  gameId: 'maimai',
  gameName: 'maimai DX',
  status: 'online',
  region: 'JP',
  network: 'ALL.Net',
  confidence: 0.9,
  observedAt: '2026-07-30T02:38:49.063Z',
}

const arcadeVenue = {
  id: 'dven_ctwf8yjqy6',
  name: 'ＧｉＧＯ　ＢＬｉＸ茅ヶ崎',
  chainId: 'gigo',
  countryCode: 'JP',
  address: '神奈川県茅ヶ崎市新栄町１１ー８',
  timezone: 'Asia/Tokyo',
  latitude: 35.3318835481175,
  longitude: 139.405095190352,
  installations: [arcadeInstallation],
}

const lxnsScore = {
  id: 417,
  songName: 'ウミユリ海底譚',
  level: '13',
  levelIndex: 3,
  achievements: 100.5,
  fc: 'ap',
  fs: 'fsd',
  type: 'standard',
  dxScore: 2277,
}

const lxnsScoresResponse = {
  scores: [
    lxnsScore,
    {
      id: 1469,
      songName: '"411Ψ892"',
      level: '14',
      levelIndex: 3,
      achievements: 99.8475,
      fc: 'fc',
      fs: null,
      type: 'dx',
      dxScore: 2784,
    },
  ],
  count: 2,
}

const achievementRecord = {
  sheet: { songId: 'ウミユリ海底譚', type: 'std', difficulty: 'master' },
  achievement: {
    rate: 100.5,
    dxScore: { achieved: 2277, total: 2277 },
    flags: ['allPerfect+', 'fullSyncDX+'],
  },
}

const lxnsAuthorizationUrl =
  'https://maimai.lxns.net/oauth/authorize?response_type=code&client_id=dxrating&scope=read_user_profile%20read_player&state=550e8400-e29b-41d4-a716-446655440000'

const maishiftAuthorizationUrl =
  'https://maimai.shiftpsh.com/oauth/authorize?response_type=code&client_id=dxrating&scope=records%20offline.access&state=550e8400-e29b-41d4-a716-446655440000&code_challenge=example-pkce-challenge&code_challenge_method=S256'

const divingFishAuthorizationUrl =
  'https://auth.diving-fish.com/oauth/authorize?response_type=code&client_id=dxrating&scope=openid%20profile%20prober.records.read&state=550e8400-e29b-41d4-a716-446655440000&code_challenge=example-pkce-challenge&code_challenge_method=S256'

const divingFishRecordExample = {
  achievements: 100.5,
  fc: 'ap',
  fs: 'fsdp',
  level_index: 3,
  title: 'ウミユリ海底譚',
  type: 'SD',
  song_id: 417,
  dxScore: 2277,
}

const divingFishScoresResponse = {
  username: 'example_df_user',
  nickname: 'Example Player',
  rating: 15000,
  additional_rating: 10,
  plate: null,
  records: [divingFishRecordExample],
  charts: {
    dx: [],
    sd: [divingFishRecordExample],
  },
}

const kamaitachiAuthorizationUrl =
  'https://kamai.tachi.ac/oauth/request-auth?clientID=dxrating&context=550e8400-e29b-41d4-a716-446655440000'

const kamaitachiScoresResponse = {
  userId: '42',
  username: 'example_tachi_user',
  pbs: [
    {
      chartID: 'tachi_chart_417_master',
      songID: 417,
      scoreData: {
        percent: 100.5,
        lamp: 'ALL PERFECT',
        optional: { dxScore: 2277 },
      },
      isPrimary: true,
    },
  ],
  charts: [
    {
      chartID: 'tachi_chart_417_master',
      songID: 417,
      difficulty: 'Master',
      level: '13',
      levelNum: 13.4,
      isPrimary: true,
      data: { inGameID: 417 },
    },
  ],
  songs: [
    {
      id: 417,
      title: 'ウミユリ海底譚',
      artist: 'n-buna',
      altTitles: [],
    },
  ],
}

const maishiftScoresResponse = {
  handle: 'example_player',
  region: 'jp',
  syncedAt: '2026-12-01T12:00:00.000Z',
  records: [
    {
      chartId: 4173,
      title: 'ウミユリ海底譚',
      type: 'STANDARD',
      difficulty: 'MASTER',
      level: '13',
      internalLevel: 13.4,
      achievement: 1005000,
      combo: 'AP',
      sync: 'FDX_PLUS',
      dxScore: 2277,
      dxScoreMax: 2277,
    },
  ],
  best: {
    new: [],
    old: [4173],
  },
  songs: [
    {
      id: 417,
      title: 'ウミユリ海底譚',
      artist: 'n-buna',
      type: 'STANDARD',
      charts: [{ id: 4173 }],
    },
  ],
}

export const publicApiOperationExamples = {
  'tags.list': {
    parameters: { idScheme: 'public' },
    response: { tags: [tag], tagGroups: [tagGroup], tagSongs: [tagSong] },
  },
  'tags.attach': {
    request: { songId, sheetId, sheetType, sheetDifficulty, tagId: 1 },
    response: { id: tagSongId },
  },
  'tags.sheetTags': {
    parameters: { songId, sheetId, sheetType, sheetDifficulty },
    response: [sheetTagSong],
  },
  'tags.vote': {
    request: { tagSongId, value: 1 },
    response: { tagSongId, upvotes: 5, downvotes: 1, score: 4, userVote: 1 },
  },
  'tags.userVotes': {
    parameters: { tagSongIds: [tagSongId] },
    response: { [tagSongId]: 1 },
  },
  'tags.detach': {
    request: { tagSongId },
    response: { success: true },
  },
  'comments.report': {
    request: {},
    parameters: { commentId: 1842 },
    response: { success: true },
  },
  'comments.blockAuthor': {
    request: {},
    parameters: { commentId: 1842 },
    response: { success: true, author_id: 'mai-player-user-id' },
  },
  'comments.create': {
    request: {
      songId,
      sheetId,
      sheetType,
      sheetDifficulty,
      content: 'The delayed star slide is the key to this chart.',
    },
    response: { id: 1842, created_at: '2026-08-30T15:04:05.000Z' },
  },
  'comments.list': {
    parameters: { songId, sheetId, sheetType, sheetDifficulty },
    response: [
      {
        id: 1842,
        parent_id: null,
        created_at: '2026-08-30T15:04:05.000Z',
        content: 'The delayed star slide is the key to this chart.',
        author_id: 'mai-player-user-id',
        display_name: 'mai-player',
      },
      {
        id: 1843,
        parent_id: 1842,
        created_at: '2026-08-30T15:08:21.000Z',
        content: 'Slowing the slide down helped me read it consistently.',
        author_id: 'splash-plus-user-id',
        display_name: 'splash-plus',
      },
    ],
  },
  'announcements.list': {
    response: {
      locales: {
        supported: ['en', 'ja', 'zh-Hant'],
        fallbacks: { 'zh-Hant': ['zh-Hans'] },
      },
      announcements: [
        {
          id: 1,
          revision: 1,
          severity: 'warning',
          title: { en: 'Scheduled maintenance', ja: 'メンテナンスのお知らせ' },
          body: {
            en: 'Score imports pause on Sunday from 02:00 to 03:00 UTC.',
            ja: '日曜 02:00〜03:00 (UTC) はスコアのインポートを停止します。',
          },
          link: { url: '/developers', label: { en: 'Details', ja: '詳細' } },
          startsAt: '2026-11-08T00:00:00.000Z',
          endsAt: '2026-11-09T03:00:00.000Z',
          platforms: [],
          regions: ['intl'],
          minAppVersion: null,
          maxAppVersion: null,
          dismissible: true,
        },
      ],
    },
  },
  'appUpdate.get': {
    parameters: { platform: 'ios' },
    response: {
      platform: 'ios',
      latestVersion: '0.6.0',
      minimumVersion: null,
      storeUrl: 'https://apps.apple.com/app/id6797069834',
      summary: {
        en: 'Faster imports and a new play history.',
        ja: 'インポートが速くなり、プレー履歴が新しくなりました。',
      },
      changelogMarkdown: { en: '## 0.6.0\n\n- Faster imports\n- A new play history' },
      locales: {
        supported: ['en', 'ja', 'zh-Hant'],
        fallbacks: { 'zh-Hant': ['zh-Hans'] },
      },
      updatedAt: '2026-12-01T09:00:00.000Z',
    },
  },
  'aliases.list': {
    parameters: { idScheme: 'public' },
    response: [
      { song_id: songId, name: '海底谭你学不会' },
      { song_id: songId, name: '海𠷡' },
    ],
  },
  'aliases.create': {
    request: { songId, name: 'umiyuri' },
    response: { id: 512 },
  },
  'analytics.trending': {
    parameters: { idScheme: 'public' },
    response: {
      results: [{ songId }, { songId: 'dsng_h48zscdxvs' }, { songId: 'dsng_phnye8rsgn' }],
      dateFrom: '2026-08-24',
      dateTo: '2026-08-31',
    },
  },
  'arcades.games': {
    response: {
      items: [
        { id: 'maimai', name: 'maimai DX', manufacturer: 'SEGA' },
        { id: 'chunithm', name: 'CHUNITHM', manufacturer: 'SEGA' },
        { id: 'sdvx', name: 'SOUND VOLTEX', manufacturer: 'KONAMI' },
      ],
    },
  },
  'arcades.venues': {
    parameters: {
      minLatitude: 35.3,
      minLongitude: 139.3,
      maxLatitude: 35.4,
      maxLongitude: 139.5,
      games: 'maimai',
      chains: 'gigo',
      query: 'ＢＬｉＸ茅ヶ崎',
      status: 'online',
    },
    response: {
      items: [arcadeVenue],
      chains: [{ id: 'gigo', name: 'GiGO', countryCodes: ['JP'] }],
    },
  },
  'arcades.venue': {
    parameters: { id: arcadeVenue.id },
    response: arcadeVenue,
  },
  'maimaiNet.status': {
    response: {
      intl: { status: 'maintenance', checkedAt: '2026-11-06T01:30:00.000Z' },
      jp: { status: 'ok', checkedAt: '2026-11-06T01:30:00.000Z' },
    },
  },
  'maimaiNet.resolveIcon': {
    request: { region: 'jp', iconKey: '0123456789abcdef0123456789abcdef' },
    response: { iconUrl: 'https://shama.dxrating.net/assetbundle/net-icon/dpa_exampleicon00001.png' },
  },
  'lxns.authorize': {
    response: { url: lxnsAuthorizationUrl },
  },
  'lxns.complete': {
    request: { code: 'example-authorization-code', state: '550e8400-e29b-41d4-a716-446655440000' },
    response: { success: true },
  },
  'lxns.status': {
    response: { connected: true },
  },
  'lxns.start': {
    response: lxnsScoresResponse,
  },
  'lxns.disconnect': {
    response: { success: true },
  },
  'lxns.authorizeConnection': {
    request: { connectionId },
    response: { url: lxnsAuthorizationUrl },
  },
  'lxns.connectionStatus': {
    parameters: { connectionId },
    response: { connected: true },
  },
  'lxns.startConnection': {
    request: { connectionId },
    response: lxnsScoresResponse,
  },
  'lxns.disconnectConnection': {
    request: { connectionId },
    response: { success: true },
  },
  'maishift.authorize': {
    response: { url: maishiftAuthorizationUrl },
  },
  'maishift.complete': {
    request: { code: 'example-authorization-code', state: '550e8400-e29b-41d4-a716-446655440000' },
    response: { success: true },
  },
  'maishift.status': {
    response: {
      connected: true,
      handle: 'example_player',
      configured: true,
      oauthConfigured: true,
    },
  },
  'maishift.start': {
    request: { region: 'jp' },
    response: maishiftScoresResponse,
  },
  'maishift.disconnect': {
    response: { success: true },
  },
  'maishift.publicRecords': {
    parameters: { handle: 'example_player', region: 'jp' },
    response: maishiftScoresResponse,
  },
  'divingFish.authorize': {
    response: { url: divingFishAuthorizationUrl },
  },
  'divingFish.complete': {
    request: { code: 'example-authorization-code', state: '550e8400-e29b-41d4-a716-446655440000' },
    response: { success: true },
  },
  'divingFish.status': {
    response: {
      connected: true,
      username: 'example_df_user',
      oauthConfigured: true,
    },
  },
  'divingFish.start': {
    response: divingFishScoresResponse,
  },
  'divingFish.disconnect': {
    response: { success: true },
  },
  'kamaitachi.authorize': {
    response: { url: kamaitachiAuthorizationUrl },
  },
  'kamaitachi.complete': {
    request: { code: 'example-authorization-code', state: '550e8400-e29b-41d4-a716-446655440000' },
    response: { success: true },
  },
  'kamaitachi.status': {
    response: {
      connected: true,
      userId: '42',
      username: 'example_tachi_user',
      oauthConfigured: true,
    },
  },
  'kamaitachi.start': {
    response: kamaitachiScoresResponse,
  },
  'kamaitachi.disconnect': {
    response: { success: true },
  },
  'kamaitachi.publicRecords': {
    parameters: { user: 'example_tachi_user' },
    response: kamaitachiScoresResponse,
  },
  'maimai.fetchRecords': {
    request: { id: 'example_sega_id', password: 'not-a-real-password', region: 'jp' },
    response: {
      recentRecords: [
        {
          ...achievementRecord,
          play: { track: 1, timestamp: '2026-08-30T14:52:13.000Z' },
        },
      ],
      musicRecords: [achievementRecord],
    },
    // gekichumai/dxrating-ios#242: maimai NET's failures, each with its reason; the message follows Accept-Language
    errors: {
      '400': {
        defined: true,
        code: 'BAD_REQUEST',
        status: 400,
        message: 'maimai NET did not accept the SEGA ID or password. Check them and try again.',
        data: { code: 'INVALID_CREDENTIALS' },
      },
      '422': {
        defined: true,
        code: 'UNPROCESSABLE_CONTENT',
        status: 422,
        message: 'Signed in to maimai NET, but found no Aime card to use. Check the Aime registered on maimai NET.',
        data: { code: 'AIME_CARD_UNAVAILABLE' },
      },
      '502': {
        defined: true,
        code: 'BAD_GATEWAY',
        status: 502,
        message:
          'maimai NET could not be read. Try again later. The scores you already imported are safe. (ERROR CODE 200004)',
        data: { code: 'UNKNOWN_ERROR', netErrorCode: '200004' },
      },
      '503': {
        defined: true,
        code: 'SERVICE_UNAVAILABLE',
        status: 503,
        message: 'maimai NET is under maintenance until 7:00 (Japan time). Try again after that.',
        data: { code: 'NET_MAINTENANCE', retryAfter: '2026-11-29T22:00:00.000Z', retryAfterSeconds: 5640 },
      },
    },
  },
  'me.saves': {
    response: {
      saves: [
        {
          id: 'dsav_01JExampleSave',
          name: 'Main JP',
          region: 'jp',
          gameVersion: 'circle-plus',
          clientProfileKey: null,
          revision: 42,
          recordCount: 312,
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-12-01T08:00:00.000Z',
          latestSnapshot: null,
        },
      ],
    },
  },
  'me.best50': {
    parameters: { saveId: 'dsav_01JExampleSave', region: 'jp' },
    response: {
      saveId: 'dsav_01JExampleSave',
      region: 'jp',
      version: 'CiRCLE PLUS',
      rating: 15981,
      b15Sum: 4820,
      b35Sum: 11161,
      b50Sum: 15981,
      b15Floor: 318,
      b35Floor: 317,
      b15Count: 15,
      b35Count: 35,
      b15: [],
      b35: [],
    },
  },
  'me.records': {
    parameters: {
      saveId: 'dsav_01JExampleSave',
      region: 'jp',
      query: 'Umiyuri',
      songId,
      sheetId,
      difficulty: 'master',
      type: 'std',
      minInternalLevel: 13.0,
      maxInternalLevel: 14.5,
      version: 'CiRCLE PLUS',
      plate: 'kagami-shin',
      verification: 'verified',
      source: 'lxns',
      limit: 50,
      offset: 0,
    },
    response: {
      saveId: 'dsav_01JExampleSave',
      region: 'jp',
      total: 1,
      limit: 50,
      offset: 0,
      hasMore: false,
      records: [],
    },
  },
  'me.plates': {
    parameters: { saveId: 'dsav_01JExampleSave', region: 'jp', plate: 'kagami-shin' },
    response: {
      saveId: 'dsav_01JExampleSave',
      region: 'jp',
      plates: [],
      detail: null,
    },
  },
  'me.recommendations': {
    parameters: { saveId: 'dsav_01JExampleSave', region: 'jp', targetRating: 16000, limit: 20 },
    response: {
      saveId: 'dsav_01JExampleSave',
      region: 'jp',
      version: 'CiRCLE PLUS',
      currentRating: 15981,
      targetRating: 16000,
      ratingGap: 19,
      b15Floor: 318,
      b35Floor: 317,
      recommendations: [],
    },
  },
  'me.snapshots': {
    parameters: { saveId: 'dsav_01JExampleSave', region: 'jp', limit: 20 },
    response: {
      saveId: 'dsav_01JExampleSave',
      snapshots: [],
    },
  },
  'me.playlogs': {
    parameters: { saveId: 'dsav_01JExampleSave', region: 'jp', sheetId, limit: 20 },
    response: {
      saveId: 'dsav_01JExampleSave',
      playlogs: [],
    },
  },
  'me.triggerImport': {
    request: { saveId: 'dsav_01JExampleSave', provider: 'lxns' },
    response: {
      saveId: 'dsav_01JExampleSave',
      revision: 43,
      job: {
        id: 'dimp_01JExampleJob',
        source: 'lxns',
        status: 'succeeded',
        errorCode: null,
        counts: { upserted: 5 },
        startedAt: '2026-12-01T08:00:00.000Z',
        finishedAt: '2026-12-01T08:00:02.000Z',
      },
    },
  },
  'me.recordScore': {
    request: {
      saveId: 'dsav_01JExampleSave',
      sheetId,
      achievement: 1007543,
      comboFlag: 'fc',
      entryMethod: 'typed',
    },
    response: {
      saveId: 'dsav_01JExampleSave',
      revision: 44,
      status: 'applied',
      record: {
        sheetId,
        songId,
        title: 'Example Song',
        type: 'std',
        difficulty: 'master',
        level: '13',
        internalLevel: 13.4,
        version: 'CiRCLE',
        achievement: 1007543,
        achievementRate: 100.7543,
        comboFlag: 'fc',
        syncFlag: null,
        dxScore: null,
        best50Bucket: null,
        verification: 'client_reported',
        source: 'manual',
        entryMethod: 'typed',
        revision: 44,
        valueChangedAt: '2026-12-01T08:05:00.000Z',
      },
    },
  },
} satisfies Record<string, OperationExamples>

const operationsWithDedicatedExamples = new Set(['getPublishedDxdataCatalog', 'headPublishedDxdataCatalog'])
const httpMethods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const

const isReference = (value: object): value is OpenAPI.ReferenceObject => '$ref' in value

const getJsonContent = (content: Record<string, OpenAPI.MediaTypeObject> | undefined) => {
  if (!content) return undefined
  const entry = Object.entries(content).find(([mediaType]) => /^application\/json(?:;|$)/i.test(mediaType))
  return entry?.[1]
}

const addMediaExample = (media: OpenAPI.MediaTypeObject, summary: string, value: unknown) => {
  media.examples = {
    example: { summary, value },
  }
}

export const addPublicApiExamplesToOpenApi = (document: OpenAPI.OpenAPIObject): OpenAPI.OpenAPIObject => {
  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    if (!pathItem || isReference(pathItem)) continue

    for (const method of httpMethods) {
      const operation = pathItem[method]
      if (!operation) continue

      const operationId = operation.operationId
      if (!operationId) throw new Error(`Public OpenAPI operation ${method.toUpperCase()} ${path} has no operationId`)
      if (operationsWithDedicatedExamples.has(operationId)) continue

      const examples: OperationExamples | undefined =
        publicApiOperationExamples[operationId as keyof typeof publicApiOperationExamples]
      if (!examples) throw new Error(`Public OpenAPI operation ${operationId} has no examples`)

      const parameterExamples = examples.parameters ?? {}
      for (const parameterOrReference of operation.parameters ?? []) {
        if (isReference(parameterOrReference)) continue
        if (!(parameterOrReference.name in parameterExamples)) {
          throw new Error(`Public OpenAPI parameter ${operationId}.${parameterOrReference.name} has no example`)
        }

        const value = parameterExamples[parameterOrReference.name]
        parameterOrReference.example = value
        const parameterSchema = parameterOrReference.schema
        if (parameterSchema && !('$ref' in parameterSchema)) {
          parameterSchema.example = value
        }
      }

      if (operation.requestBody && !isReference(operation.requestBody)) {
        const requestMedia = getJsonContent(operation.requestBody.content)
        if (requestMedia) {
          if (!('request' in examples)) throw new Error(`Public OpenAPI request ${operationId} has no example`)
          addMediaExample(requestMedia, `${operation.summary ?? operationId} request`, examples.request)
        }
      }

      let documentedResponse = false
      for (const status of Object.keys(operation.responses ?? {})) {
        if (/^[45]\d\d$/.test(status)) {
          const errorOrReference = operation.responses?.[status as `${number}`]
          if (!errorOrReference || isReference(errorOrReference)) continue
          const errorMedia = getJsonContent(errorOrReference.content)
          if (!errorMedia) continue
          const errorExample = examples.errors?.[status]
          if (errorExample === undefined)
            throw new Error(`Public OpenAPI error ${operationId} ${status} has no example`)
          addMediaExample(errorMedia, `${operation.summary ?? operationId} error ${status}`, errorExample)
          continue
        }
        if (!/^2\d\d$/.test(status)) continue
        const responseOrReference = operation.responses?.[status as `${number}`]
        if (!responseOrReference || isReference(responseOrReference)) continue
        const responseMedia = getJsonContent(responseOrReference.content)
        if (!responseMedia) continue
        addMediaExample(responseMedia, `${operation.summary ?? operationId} response`, examples.response)
        documentedResponse = true
      }
      if (!documentedResponse) throw new Error(`Public OpenAPI response ${operationId} has no JSON success response`)
    }
  }

  return document
}
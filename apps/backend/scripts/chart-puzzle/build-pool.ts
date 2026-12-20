import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { LEGACY_SONG_IDS } from '@gekichumai/dxdata/legacy-song-ids'
import { computePoolHash, encryptChartPuzzlePool, parsePoolKey } from '../../src/services/chart-puzzle/pool'
import { buildCorpusFrequencyIndex, selectExcerptsForChart } from '../../src/services/chart-puzzle/select'
import {
  DEFAULT_EXCERPT_CONFIG,
  type ChartExportDocument,
  type ChartPuzzlePool,
  type ChartPuzzleSongEntry,
} from '../../src/services/chart-puzzle/types'

interface ExportIndex {
  readonly charts: readonly {
    readonly song_id: string
    readonly type: 'std' | 'dx' | 'utage' | 'utage2p'
    readonly difficulty: string
    readonly file: string
  }[]
}

interface DxDataSheet {
  readonly type: string
  readonly difficulty: string
  readonly level: string
  readonly internalLevelValue: number
  readonly regions: { readonly jp: boolean; readonly intl: boolean; readonly cn: boolean }
}

interface DxDataDocument {
  readonly songs: readonly {
    readonly songId: string
    readonly category: string
    readonly bpm: number | null
    readonly sheets: readonly DxDataSheet[]
  }[]
}

const { values } = parseArgs({
  options: {
    export: { type: 'string' },
    dxdata: { type: 'string' },
    out: { type: 'string' },
    'key-file': { type: 'string' },
  },
})

if (!values.export || !values.dxdata || !values.out) {
  console.error(
    'Usage: pnpm --filter @gekichumai/backend chart-puzzle:build-pool --export <export-dir> --dxdata <dxdata.json> --out <pool.v1.enc> [--key-file <file>]',
  )
  process.exit(1)
}

const rawKey = values['key-file'] ? readFileSync(values['key-file'], 'utf8') : process.env.CHART_PUZZLE_POOL_KEY
if (!rawKey) {
  console.error('Missing key: pass --key-file <file> or set CHART_PUZZLE_POOL_KEY in the environment')
  process.exit(1)
}
const key = parsePoolKey(rawKey)

const dxdata = JSON.parse(readFileSync(values.dxdata, 'utf8')) as DxDataDocument
const index = JSON.parse(readFileSync(`${values.export}/index.json`, 'utf8')) as ExportIndex
const chartByKey = new Map(index.charts.map((entry) => [`${entry.song_id}|${entry.type}|${entry.difficulty}`, entry]))

const isStandard = (sheet: DxDataSheet): sheet is DxDataSheet & { type: 'std' | 'dx' } =>
  sheet.type === 'std' || sheet.type === 'dx'
const onThreeServers = (sheet: DxDataSheet) => sheet.regions.jp && sheet.regions.intl && sheet.regions.cn

const CANONICAL_SONG_ID_RE = /^dsng_[a-z0-9]+$/

const candidates: { songId: string; sheet: DxDataSheet & { type: 'std' | 'dx' }; file: string }[] = []
let unmappedSongs = 0
for (const song of dxdata.songs) {
  if (song.category === '宴会場' || !song.bpm) continue
  const masters = song.sheets.filter(
    (s): s is DxDataSheet & { type: 'std' | 'dx' } => isStandard(s) && s.difficulty === 'master',
  )
  if (!masters.some(onThreeServers)) continue
  const hardest = masters.reduce((best, cur) => (cur.internalLevelValue > best.internalLevelValue ? cur : best))
  if (!onThreeServers(hardest)) continue
  const exported = chartByKey.get(`${song.songId}|${hardest.type}|${hardest.difficulty}`)
  if (!exported) continue
  const canonicalSongId = CANONICAL_SONG_ID_RE.test(song.songId) ? song.songId : LEGACY_SONG_IDS[song.songId]
  if (!canonicalSongId || !CANONICAL_SONG_ID_RE.test(canonicalSongId)) {
    unmappedSongs++
    continue
  }
  candidates.push({ songId: canonicalSongId, sheet: hardest, file: exported.file })
}

const loadDoc = (file: string) => JSON.parse(readFileSync(`${values.export}/${file}`, 'utf8')) as ChartExportDocument

const allMasterDocs: ChartExportDocument[] = []
const docByFile = new Map<string, ChartExportDocument>()
for (const entry of index.charts) {
  if (entry.difficulty !== 'master' && entry.difficulty !== 'remaster') continue
  const doc = loadDoc(entry.file)
  allMasterDocs.push(doc)
  docByFile.set(entry.file, doc)
}

const corpus = buildCorpusFrequencyIndex(allMasterDocs)
const songs: Record<string, ChartPuzzleSongEntry> = {}
let totalExcerpts = 0
let rejectedSongs = 0

for (const candidate of candidates) {
  const doc = docByFile.get(candidate.file)
  if (!doc) continue
  const selected = selectExcerptsForChart(doc, corpus, DEFAULT_EXCERPT_CONFIG)
  if (selected.excerpts.length === 0) {
    rejectedSongs++
    continue
  }
  songs[candidate.songId] = {
    type: candidate.sheet.type,
    difficulty: 'master',
    level: candidate.sheet.level,
    internalLevel: candidate.sheet.internalLevelValue,
    excerpts: selected.excerpts,
  }
  totalExcerpts += selected.excerpts.length
}

const pool: ChartPuzzlePool = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  songs,
}

const encrypted = encryptChartPuzzlePool(pool, key)
writeFileSync(values.out, encrypted)

console.log(
  JSON.stringify(
    {
      candidates: candidates.length,
      unmappedSongs,
      keptSongs: Object.keys(songs).length,
      rejectedSongs,
      totalExcerpts,
      encryptedBytes: encrypted.length,
      poolHash: computePoolHash(pool),
    },
    null,
    2,
  ),
)
import { readFileSync, writeFileSync } from 'node:fs'
const S = process.argv[2]
const dx = JSON.parse(readFileSync(`${S}/dxdata.json`, 'utf8'))
const idx = JSON.parse(readFileSync(`${S}/export/index.json`, 'utf8')).charts
const byKey = new Map(idx.map((c) => [`${c.song_id}|${c.type}|${c.difficulty}`, c]))
const std = (s) => s.type === 'std' || s.type === 'dx'
const funnel = {}
const bump = (o, k, n = 1) => (o[k] = (o[k] ?? 0) + n)
const cands = []
for (const song of dx.songs) {
  if (song.category === '宴会場' || !song.sheets.some(std)) continue
  bump(funnel, 'guessable')
  const masters = song.sheets.filter((s) => std(s) && s.difficulty === 'master')
  const on3 = (s) => s.regions.jp && s.regions.intl && s.regions.cn
  if (!song.bpm || !masters.some(on3)) continue
  bump(funnel, 'songPuzzleCandidate')
  const hardest = masters.reduce((a, b) => (b.internalLevelValue > a.internalLevelValue ? b : a))
  if (!on3(hardest)) {
    bump(funnel, 'hardestNotOn3')
    continue
  }
  const entry = byKey.get(`${song.songId}|${hardest.type}|${hardest.difficulty}`)
  if (!entry) {
    bump(funnel, 'noChartFile')
    continue
  }
  cands.push({ song, sheet: hardest, entry })
}
funnel.withChart = cands.length
const load = (f) => JSON.parse(readFileSync(`${S}/export/${f}`, 'utf8'))
const kindOf = (n) => (n.kind === 'touch_tap' || n.kind === 'touch_hold' ? 'touch' : n.kind === 'star' ? 'tap' : n.kind)
const placeOf = (n) => (n.place.on === 'button' ? `k${n.place.key}` : `${n.place.area}${n.place.index}`)
/** all objects with an onset in [a,b) */
const events = (d) => {
  const e = d.notes.map((n) => ({
    t: n.tick,
    end: n.end_tick,
    kind: kindOf(n),
    place: placeOf(n),
    brk: n.is_break,
    ex: n.is_ex,
  }))
  for (const s of d.slides)
    e.push({
      t: s.legs[0].tick,
      end: s.legs.at(-1).end_tick,
      kind: 'slide',
      place: `s${s.legs.map((l) => l.start_key + l.code + l.end_key).join()}`,
      brk: s.is_break,
      ex: false,
    })
  return e.sort((a, b) => a.t - b.t || (a.place < b.place ? -1 : 1))
}
const secOf = (d) => {
  const T = d.timing.tempos
  return (t) => {
    let k = 0
    for (let i = 0; i < T.length && T[i].tick <= t; i++) k = i
    return T[k].seconds + ((t - T[k].tick) * 240) / T[k].bpm / 384
  }
}
const sig = (es, a) => es.map((e) => `${e.t - a}${e.kind[0]}${e.kind[1]}${e.place}`).join(' ')
const lower = (arr, v) => {
  let l = 0,
    h = arr.length
  while (l < h) {
    const m = (l + h) >> 1
    if (arr[m].t < v) l = m + 1
    else h = m
  }
  return l
}
const slice = (es, a, b) => es.slice(lower(es, a), lower(es, b))
console.time('corpus')
// document frequency of one-beat shapes and two-bar cores over every MASTER and Re:MASTER chart of the corpus
const beatDf = new Map(),
  coreDf = new Map()
const docs = new Map()
for (const c of idx) {
  if (c.difficulty !== 'master' && c.difficulty !== 'remaster') continue
  const d = load(c.file)
  const es = events(d)
  const seenB = new Set(),
    seenC = new Set()
  for (let t = 0; t < d.timing.end_tick; t += 96) {
    const w = slice(es, t, t + 96)
    if (w.length) seenB.add(sig(w, t))
  }
  for (let t = 0; t < d.timing.end_tick; t += 384) {
    const w = slice(es, t, t + 768)
    if (w.length) seenC.add(sig(w, t))
  }
  for (const x of seenB) bump2(beatDf, x)
  for (const x of seenC) {
    const s = coreDf.get(x) ?? new Set()
    s.add(c.song_id)
    coreDf.set(x, s)
  }
  docs.set(c.file, { d, es })
}
function bump2(m, k) {
  m.set(k, (m.get(k) ?? 0) + 1)
}
const N = docs.size
console.timeEnd('corpus')
const reasonsAll = {},
  results = []
const L = {
  coreMin: 12,
  barMin: 4,
  gapMax: 192,
  nps: 2.5,
  rel: 0.9,
  kindsWide: 2,
  places: 4,
  t0: 0.1,
  t1: 0.95,
  cMin: 1.5,
  cMax: 7,
  shareMax: 0.1,
}
for (const { song, sheet, entry } of cands) {
  const { d, es } = docs.get(entry.file)
  const sec = secOf(d)
  const bars = d.timing.bar_lines.map((b) => b.tick)
  const end = d.timing.end_tick
  const first = es[0].t,
    last = es.at(-1).t,
    T0 = sec(first),
    T1 = sec(last)
  const avg = es.length / (T1 - T0)
  const rej = {},
    ok = []
  for (let i = 1; i + 3 < bars.length; i++) {
    const [w0, a, m, b, w1] = [bars[i - 1], bars[i], bars[i + 1], bars[i + 2], bars[i + 3]]
    if (a < first || b > last) continue
    const core = slice(es, a, b),
      wide = slice(es, w0, w1)
    const why = []
    const sa = sec(a),
      sb = sec(b),
      pos0 = (sa - T0) / (T1 - T0),
      pos1 = (sb - T0) / (T1 - T0)
    if (pos0 < L.t0) why.push('intro')
    if (pos1 > L.t1) why.push('outro')
    if (core.length < L.coreMin) why.push('too_few_notes')
    else if (core.filter((e) => e.t < m).length < L.barMin || core.filter((e) => e.t >= m).length < L.barMin)
      why.push('empty_bar')
    const marks = [a, ...core.map((e) => e.t), b]
    let gap = 0
    for (let j = 1; j < marks.length; j++) gap = Math.max(gap, marks[j] - marks[j - 1])
    // a hold or slide in progress fills a gap
    if (gap > L.gapMax) why.push('long_gap')
    const nps = core.length / (sb - sa)
    if (nps < L.nps) why.push('sparse')
    if (nps < avg * L.rel) why.push('below_average')
    if (slice(es, w0, a).length < 2 || slice(es, b, w1).length < 2) why.push('thin_context')
    const kinds = new Set(core.map((e) => e.kind))
    if (core.some((e) => e.brk)) kinds.add('break')
    const kw = new Set(wide.map((e) => e.kind))
    if (wide.some((e) => e.brk)) kw.add('break')
    if (kinds.size < 2) why.push('one_kind')
    if (new Set(core.map((e) => e.place)).size < L.places) why.push('few_places')
    const tempos = d.timing.tempos.filter((t) => t.tick > w0 && t.tick < w1).map((t) => t.bpm)
    const b0 = [...d.timing.tempos].reverse().find((t) => t.tick <= w0).bpm
    if (tempos.some((t) => Math.abs(t / b0 - 1) > 0.05)) why.push('tempo_change')
    if (sb - sa < L.cMin || sb - sa > L.cMax) why.push('duration')
    if (wide.length / es.length > L.shareMax) why.push('too_much_of_chart')
    const s = coreDf.get(sig(core, a))
    if (s && [...s].some((x) => x !== song.songId)) why.push('not_unique')
    for (const w of why) {
      bump(rej, w)
      bump(reasonsAll, w)
    }
    bump(reasonsAll, '_windows')
    if (why.length) continue
    bump(reasonsAll, '_accepted')
    let idf = 0,
      nb = 0
    for (let t = a; t < b; t += 96) {
      const w = slice(es, t, t + 96)
      if (w.length) {
        idf += Math.log(N / (beatDf.get(sig(w, t)) ?? 1))
        nb++
      }
    }
    ok.push({
      bar: i,
      a,
      b,
      w0,
      w1,
      n: core.length,
      nw: wide.length,
      nps,
      sec: sb - sa,
      secw: sec(w1) - sec(w0),
      kinds: kinds.size,
      idf: idf / Math.max(1, nb),
      pos: pos0,
      share: wide.length / es.length,
    })
  }
  const rank = (arr, f) => {
    const v = arr.map(f).sort((x, y) => x - y)
    return (x) => (v.length > 1 ? v.findLastIndex((q) => q <= f(x)) / (v.length - 1) : 1)
  }
  const rn = rank(ok, (x) => x.nps),
    ri = rank(ok, (x) => x.idf)
  for (const x of ok) x.score = 0.45 * rn(x) + 0.35 * ri(x) + (0.2 * (Math.min(x.kinds, 4) - 1)) / 3
  ok.sort((x, y) => y.score - x.score || x.bar - y.bar)
  const top = []
  for (const x of ok) if (top.length < 3 && top.every((y) => Math.abs(y.bar - x.bar) >= 8)) top.push(x)
  results.push({
    title: song.title,
    file: entry.file,
    level: sheet.internalLevelValue,
    type: sheet.type,
    bpm: song.bpm,
    notes: es.length,
    ok: ok.length,
    top,
    rej,
  })
}
const q = (a, p) => {
  const s = [...a].sort((x, y) => x - y)
  return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2)
}
console.log(funnel)
console.log(reasonsAll)
console.log(
  'charts by excerpts kept',
  [0, 1, 2, 3].map((k) => results.filter((r) => r.top.length === k).length),
)
const t = results.flatMap((r) => r.top)
for (const f of ['n', 'nw', 'nps', 'sec', 'secw', 'kinds', 'pos', 'share'])
  console.log(
    f,
    [0, 0.05, 0.25, 0.5, 0.75, 0.95, 0.9999]
      .map((p) =>
        q(
          t.map((x) => x[f]),
          p,
        ),
      )
      .join(' '),
  )
console.log(
  'level split',
  ['<11', '11', '12', '13', '14+']
    .map(
      (k, i) =>
        k +
        ':' +
        results.filter(
          (r) => r.top.length && (i === 0 ? r.level < 11 : i === 4 ? r.level >= 14 : Math.floor(r.level) === 10 + i),
        ).length,
    )
    .join(' '),
)
const none = results.filter((r) => !r.top.length)
console.log('rejected charts:')
for (const r of none.slice(0, 40)) console.log(r.title, r.level, r.file, r.notes, JSON.stringify(r.rej))
writeFileSync(`${S}/proto/results.json`, JSON.stringify(results))
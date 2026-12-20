import { readFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
const sharp = createRequire(process.argv[3] + '/apps/backend/package.json')('sharp')
const S = process.argv[2]
const out = `${S}/proto/img`
mkdirSync(out, { recursive: true })
const results = JSON.parse(readFileSync(`${S}/proto/results.json`, 'utf8'))
const THEME = {
  light: {
    bg: '#fbfaff',
    band: '#f1eef9',
    lane: '#ddd7ea',
    beat: '#e4dff0',
    bar: '#9b91b5',
    ink: '#4a4262',
    tap: '#5b4bb3',
    hold: '#1f8a70',
    slide: '#2b7fc4',
    touch: '#b3610a',
    brk: '#d02f5f',
    pair: '#4a426255',
  },
  dark: {
    bg: '#17141f',
    band: '#1e1a29',
    lane: '#352f46',
    beat: '#2a2538',
    bar: '#7d7399',
    ink: '#cfc7e6',
    tap: '#a99bff',
    hold: '#4fd1ad',
    slide: '#6fb8f2',
    touch: '#f2a65a',
    brk: '#ff7198',
    pair: '#cfc7e655',
  },
}
const W = 1080,
  PADX = 64,
  TOP = 44,
  ROW = 60,
  H = TOP * 2 + ROW * 8
const DIG = {
  1: 'M-5-7L0-11V11',
  2: 'M-7-6Q-6-11 0-11Q7-11 7-5Q7 0-7 11H7',
  3: 'M-7-11H6L-1-2Q7-2 7 4Q7 11 0 11Q-6 11-7 6',
  4: 'M3 11V-11L-8 5H8',
  5: 'M6-11H-5L-6-1Q0-4 4-1Q7 2 6 6Q4 11-1 11Q-5 11-7 8',
  6: 'M5-11Q-7-4-7 4Q-7 11 0 11Q7 11 7 4Q7-2 0-2Q-5-2-7 3',
  7: 'M-7-11H7L-2 11',
  8: 'M0-1Q-6-1-6-6Q-6-11 0-11Q6-11 6-6Q6-1 0-1Q-7-1-7 5Q-7 11 0 11Q7 11 7 5Q7-1 0-1',
}
function system(d, a, b, c, id) {
  const x = (t) => PADX + ((t - a) / (b - a)) * (W - PADX - 24)
  const yk = (k) => TOP + ROW * (k + 0.0) + ROW / 2 - 0 // rows 0..7, then centre
  const CY = TOP + ROW * 4
  const p = []
  for (let k = 0; k < 8; k++) {
    if (k % 2 === 0)
      p.push(`<rect x="${PADX}" y="${yk(k) - ROW / 2}" width="${W - PADX - 24}" height="${ROW}" fill="${c.band}"/>`)
  }
  for (let k = 0; k < 8; k++) {
    p.push(`<path d="M${PADX} ${yk(k)}H${W - 24}" stroke="${c.lane}" stroke-width="2"/>`)
    p.push(
      `<path transform="translate(30 ${yk(k)}) scale(1.05)" d="${DIG[k + 1]}" fill="none" stroke="${c.ink}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
  }
  const bars = new Set(d.timing.bar_lines.map((l) => l.tick).concat(b))
  for (let t = a; t <= b; t += 96)
    if (!bars.has(t)) p.push(`<path d="M${x(t)} ${TOP}V${H - TOP}" stroke="${c.beat}" stroke-width="2"/>`)
  for (const t of bars)
    if (t >= a && t <= b) p.push(`<path d="M${x(t)} ${TOP - 10}V${H - TOP + 10}" stroke="${c.bar}" stroke-width="4"/>`)
  const body = []
  // slides
  for (const s of d.slides) {
    if (s.legs.at(-1).end_tick <= a || s.legs[0].tick >= b) continue
    const col = s.is_break ? c.brk : c.slide
    const l0 = s.legs[0]
    body.push(
      `<path d="M${x(l0.tick)} ${yk(l0.start_key)}H${x(l0.tick + l0.wait_ticks)}" stroke="${col}" stroke-width="5" stroke-dasharray="3 9" stroke-linecap="round" opacity=".8"/>`,
    )
    for (const l of s.legs) {
      const x0 = x(l.tick + l.wait_ticks),
        x1 = x(l.end_tick),
        st = `stroke="${col}" stroke-width="9" fill="none" stroke-linecap="round" opacity=".75"`
      if (l.shape.startsWith('ring')) {
        const dir = l.shape === 'ring_right' ? 1 : -1
        let n = (dir * (l.end_key - l.start_key) + 8) % 8 || 8
        const y0 = yk(l.start_key),
          y1 = y0 + dir * n * ROW
        body.push(`<path d="M${x0} ${y0}L${x1} ${y1}" ${st}/>`)
        body.push(`<path d="M${x0} ${y0 - dir * 8 * ROW}L${x1} ${y1 - dir * 8 * ROW}" ${st}/>`)
      } else if (l.shape === 'fan') {
        for (const e of [-1, 0, 1])
          body.push(`<path d="M${x0} ${yk(l.start_key)}L${x1} ${yk((l.end_key + e + 8) % 8)}" ${st}/>`)
      } else {
        const mx = (x0 + x1) / 2
        body.push(
          `<path d="M${x0} ${yk(l.start_key)}C${mx} ${yk(l.start_key)} ${mx} ${yk(l.end_key)} ${x1} ${yk(l.end_key)}" ${st}/>`,
        )
      }
    }
    const e = s.legs.at(-1)
    body.push(
      `<circle cx="${x(e.end_tick)}" cy="${yk(e.end_key)}" r="9" fill="${c.bg}" stroke="${col}" stroke-width="5"/>`,
    )
  }
  const yOf = (n) =>
    n.place.on === 'button'
      ? yk(n.place.key)
      : n.place.area === 'C'
        ? CY
        : yk(n.place.index) - (n.place.area === 'D' || n.place.area === 'E' ? ROW / 2 : 0)
  const ns = d.notes.filter((n) => n.end_tick >= a && n.tick < b)
  const byT = new Map()
  for (const n of ns) if (n.tick >= a) byT.set(n.tick, [...(byT.get(n.tick) ?? []), n])
  for (const [t, g] of byT)
    if (g.length > 1) {
      const ys = g.map(yOf)
      body.push(`<path d="M${x(t)} ${Math.min(...ys)}V${Math.max(...ys)}" stroke="${c.pair}" stroke-width="4"/>`)
    }
  for (const n of ns) {
    const X = x(n.tick),
      Y = yOf(n),
      col = n.is_break
        ? c.brk
        : n.kind.startsWith('touch')
          ? c.touch
          : n.kind === 'hold'
            ? c.hold
            : n.kind === 'star'
              ? c.slide
              : c.tap
    if (n.kind === 'hold' || n.kind === 'touch_hold') {
      const w = Math.max(6, x(n.end_tick) - X)
      body.push(
        `<rect x="${X - 13}" y="${Y - 13}" width="${w + 26}" height="26" rx="13" fill="${col}" fill-opacity=".28" stroke="${col}" stroke-width="5"/>`,
      )
      continue
    }
    if (n.tick < a) continue
    if (n.is_ex)
      body.push(`<circle cx="${X}" cy="${Y}" r="20" fill="none" stroke="${col}" stroke-width="3" opacity=".6"/>`)
    if (n.kind === 'touch_tap')
      body.push(
        `<rect x="-10" y="-10" width="20" height="20" rx="3" transform="translate(${X} ${Y}) rotate(45)" fill="${c.bg}" stroke="${col}" stroke-width="5"/>`,
      )
    else if (n.kind === 'star')
      body.push(
        `<path transform="translate(${X} ${Y})" d="M0-18L5-5L18 0L5 5L0 18L-5 5L-18 0L-5-5Z" fill="${col}" stroke="${c.bg}" stroke-width="2"/>`,
      )
    else if (n.is_break)
      body.push(
        `<path transform="translate(${X} ${Y})" d="M-15 0L-7.5-13H7.5L15 0L7.5 13H-7.5Z" fill="${col}" stroke="${c.bg}" stroke-width="2"/>`,
      )
    else body.push(`<circle cx="${X}" cy="${Y}" r="13" fill="${col}" stroke="${c.bg}" stroke-width="2"/>`)
  }
  return `<defs><clipPath id="${id}"><rect x="${PADX - 16}" y="${TOP - 18}" width="${W - PADX - 24 + 32}" height="${H - 2 * TOP + 36}"/></clipPath></defs>${p.join('')}<g clip-path="url(#${id})">${body.join('')}</g>`
}
export function svg(d, rows, theme) {
  const c = THEME[theme]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H * rows.length}" viewBox="0 0 ${W} ${H * rows.length}"><rect width="100%" height="100%" fill="${c.bg}"/>${rows.map(([a, b], i) => `<g transform="translate(0 ${i * H})">${system(d, a, b, c, 'c' + i)}</g>`).join('')}</svg>`
}
const picks = process.argv.slice(4)
for (const f of picks) {
  const r = results.find((r) => r.file.includes(f))
  const d = JSON.parse(readFileSync(`${S}/export/${r.file}`, 'utf8'))
  const x = r.top[0]
  const mid = d.timing.bar_lines[x.bar + 1].tick
  console.log(r.title, r.level, x)
  for (const th of ['light', 'dark']) {
    for (const [stage, rows] of [
      ['core', [[x.a, x.b]]],
      [
        'wide',
        [
          [x.w0, mid],
          [mid, x.w1],
        ],
      ],
    ]) {
      const t = performance.now()
      const buf = await sharp(Buffer.from(svg(d, rows, th)))
        .png({ palette: true, quality: 90 })
        .toBuffer()
      const { writeFileSync } = await import('node:fs')
      writeFileSync(`${out}/${f}-${stage}-${th}.png`, buf)
      console.log(th, stage, buf.length, (performance.now() - t).toFixed(0) + 'ms')
    }
  }
}
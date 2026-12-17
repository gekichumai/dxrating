import { scaleBand, scaleLinear, scaleTime } from 'd3'
import { type FC, type ReactNode, useEffect, useRef, useState } from 'react'
import type { DailyCount } from './playHistory'

// Dumb SVG charts: each takes aggregated data and draws it. Colours come from CSS variables, so both themes work.

const AXIS = 'text-fg-2'
const FONT_SIZE = 11
const GRID = 'var(--glass-border)'
const BAR_FILL = 'var(--accent)'

/** The width of the element the chart fills; 0 until it is measured */
function useChartWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    setWidth(element.clientWidth)
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry?.contentRect.width ?? 0)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

const Frame: FC<{
  label: string
  height: number
  children: (width: number) => ReactNode
}> = ({ label, height, children }) => {
  const [ref, width] = useChartWidth()
  return (
    <div ref={ref} className="w-full">
      {width > 0 && (
        <svg role="img" aria-label={label} width={width} height={height} className="block overflow-visible">
          {children(width)}
        </svg>
      )}
    </div>
  )
}

const compact = (locale: string) => new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })

/** Wide (CJK) characters count double, so a label keeps to the width it is given */
export function truncateLabel(text: string, maxUnits: number): string {
  let units = 0
  let out = ''
  for (const char of text) {
    units += /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(char) ? 2 : 1
    if (units > maxUnits) return `${out.trimEnd()}…`
    out += char
  }
  return out
}

const YGrid: FC<{
  ticks: number[]
  y: (value: number) => number
  width: number
  left: number
  format: (value: number) => string
}> = ({ ticks, y, width, left, format }) => (
  <g className={AXIS} fontSize={FONT_SIZE}>
    {ticks.map((tick) => (
      <g key={tick} transform={`translate(0,${y(tick)})`}>
        <line x1={left} x2={width} stroke={GRID} strokeOpacity={0.6} />
        <text x={left - 8} dy="0.32em" textAnchor="end" fill="currentColor">
          {format(tick)}
        </text>
      </g>
    ))}
  </g>
)

const AxisTitle: FC<{ x: number; y: number; rotate?: boolean; children: string }> = ({ x, y, rotate, children }) => (
  <text
    className={AXIS}
    fill="currentColor"
    fontSize={FONT_SIZE}
    textAnchor="middle"
    transform={`translate(${x},${y})${rotate ? ' rotate(-90)' : ''}`}
  >
    {children}
  </text>
)

export interface BarDatum {
  key: string
  label: string
  value: number
  color?: string
}

/** Vertical bars over named categories */
export const BandBarChart: FC<{
  data: readonly BarDatum[]
  locale: string
  label: string
  yTitle: string
  height?: number
}> = ({ data, locale, label, yTitle, height = 260 }) => (
  <Frame label={label} height={height}>
    {(width) => {
      const step = (width - 60) / data.length
      // A label wider than its band wraps at its spaces
      const wraps = data.some((d) => d.label.length * FONT_SIZE * 0.6 > step && d.label.includes(' '))
      const margin = { top: 8, right: 8, bottom: wraps ? 44 : 28, left: 52 }
      const max = Math.max(1, ...data.map((d) => d.value))
      const y = scaleLinear()
        .domain([0, max])
        .nice(4)
        .range([height - margin.bottom, margin.top])
      const x = scaleBand()
        .domain(data.map((d) => d.key))
        .range([margin.left, width - margin.right])
        .padding(0.25)
      const format = compact(locale)
      return (
        <>
          <YGrid ticks={y.ticks(4)} y={y} width={width - margin.right} left={margin.left} format={format.format} />
          {data.map((d) => (
            <g key={d.key}>
              <rect
                x={x(d.key)}
                y={y(d.value)}
                width={x.bandwidth()}
                height={Math.max(0, y(0) - y(d.value))}
                rx={3}
                fill={d.color ?? BAR_FILL}
              >
                <title>{`${d.label}: ${d.value.toLocaleString(locale)}`}</title>
              </rect>
              <text
                className={AXIS}
                fill="currentColor"
                fontSize={FONT_SIZE}
                textAnchor="middle"
                x={(x(d.key) ?? 0) + x.bandwidth() / 2}
                y={height - margin.bottom + 16}
              >
                {(d.label.length * FONT_SIZE * 0.6 > x.step() ? d.label.split(' ') : [d.label]).map((line, index) => (
                  <tspan key={line} x={(x(d.key) ?? 0) + x.bandwidth() / 2} dy={index === 0 ? 0 : 13}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          ))}
          <AxisTitle x={12} y={(height - margin.bottom + margin.top) / 2} rotate>
            {yTitle}
          </AxisTitle>
        </>
      )
    }}
  </Frame>
)

/** Vertical bars per local calendar day over a time axis; days without plays stay empty */
export const DailyBarChart: FC<{
  data: readonly DailyCount[]
  locale: string
  label: string
  yTitle: string
  height?: number
}> = ({ data, locale, label, yTitle, height = 260 }) => (
  <Frame label={label} height={height}>
    {(width) => {
      const margin = { top: 8, right: 8, bottom: 28, left: 52 }
      const toDate = (day: string) => {
        const [year, month, date] = day.split('-').map(Number)
        return new Date(year!, month! - 1, date!)
      }
      const first = toDate(data[0]!.day)
      const lastEnd = toDate(data[data.length - 1]!.day)
      lastEnd.setDate(lastEnd.getDate() + 1)
      const x = scaleTime()
        .domain([first, lastEnd])
        .range([margin.left, width - margin.right])
      const days = Math.max(1, Math.round((lastEnd.getTime() - first.getTime()) / 86_400_000))
      const step = (width - margin.left - margin.right) / days
      const barWidth = Math.max(1, step - (step > 4 ? 2 : 0))
      const y = scaleLinear()
        .domain([0, Math.max(1, ...data.map((d) => d.plays))])
        .nice(4)
        .range([height - margin.bottom, margin.top])
      const dateFormat = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' })
      const yearFormat = new Intl.DateTimeFormat(locale, { year: 'numeric' })
      const ticks = x.ticks(Math.max(2, Math.floor(width / 90)))
      return (
        <>
          <YGrid
            ticks={y.ticks(4)}
            y={y}
            width={width - margin.right}
            left={margin.left}
            format={(v) => v.toLocaleString(locale)}
          />
          {data.map((d) => (
            <rect
              key={d.day}
              x={x(toDate(d.day))}
              y={y(d.plays)}
              width={barWidth}
              height={Math.max(0, y(0) - y(d.plays))}
              rx={Math.min(2, barWidth / 2)}
              fill={BAR_FILL}
            >
              <title>{`${dateFormat.format(toDate(d.day))}, ${yearFormat.format(toDate(d.day))}: ${d.plays.toLocaleString(locale)}`}</title>
            </rect>
          ))}
          <g className={AXIS} fontSize={FONT_SIZE}>
            {ticks.map((tick, index) => (
              <text
                key={tick.getTime()}
                x={x(tick)}
                y={height - margin.bottom + 16}
                textAnchor="middle"
                fill="currentColor"
              >
                {dateFormat.format(tick)}
                {(index === 0 || tick.getMonth() === 0) && (
                  <tspan x={x(tick)} dy={13}>
                    {yearFormat.format(tick)}
                  </tspan>
                )}
              </text>
            ))}
          </g>
          <AxisTitle x={12} y={(height - margin.bottom + margin.top) / 2} rotate>
            {yTitle}
          </AxisTitle>
        </>
      )
    }}
  </Frame>
)

const ROW = 24

/** Horizontal bars, one per named item, longest first as given; the value shows at the end of each bar */
export const HorizontalBarChart: FC<{
  data: readonly BarDatum[]
  label: string
  /** Text for the value at a bar's end */
  formatValue: (value: number) => string
  formatTick: (value: number) => string
  /** The x scale starts at 0 and ends at least here */
  minMax?: number
  /** Ends the x scale exactly here instead of at a rounded tick */
  fixedMax?: number
}> = ({ data, label, formatValue, formatTick, minMax = 1, fixedMax }) => {
  const height = data.length * ROW + 28
  return (
    <Frame label={label} height={height}>
      {(width) => {
        const labelWidth = Math.min(180, Math.max(88, Math.round(width * 0.34)))
        const margin = { top: 2, right: 44, bottom: 24, left: labelWidth }
        const max = Math.max(minMax, ...data.map((d) => d.value))
        const x = scaleLinear()
          .domain([0, fixedMax ?? max])
          .range([margin.left, width - margin.right])
        if (fixedMax === undefined) x.nice(4)
        const y = scaleBand()
          .domain(data.map((d) => d.key))
          .range([margin.top, height - margin.bottom])
          .padding(0.2)
        const maxUnits = Math.floor((labelWidth - 12) / (FONT_SIZE * 0.55))
        return (
          <>
            <g className={AXIS} fontSize={FONT_SIZE}>
              {x.ticks(4).map((tick) => (
                <g key={tick} transform={`translate(${x(tick)},0)`}>
                  <line y1={margin.top} y2={height - margin.bottom} stroke={GRID} strokeOpacity={0.6} />
                  <text y={height - margin.bottom + 16} textAnchor="middle" fill="currentColor">
                    {formatTick(tick)}
                  </text>
                </g>
              ))}
            </g>
            {data.map((d) => (
              <g key={d.key}>
                <rect
                  x={margin.left}
                  y={y(d.key)}
                  width={Math.max(0, x(d.value) - margin.left)}
                  height={y.bandwidth()}
                  rx={3}
                  fill={d.color ?? BAR_FILL}
                >
                  <title>{`${d.label}: ${formatValue(d.value)}`}</title>
                </rect>
                <text
                  className={AXIS}
                  fill="currentColor"
                  fontSize={FONT_SIZE}
                  textAnchor="end"
                  x={margin.left - 8}
                  y={(y(d.key) ?? 0) + y.bandwidth() / 2}
                  dy="0.32em"
                >
                  {truncateLabel(d.label, maxUnits)}
                </text>
                <text
                  className={AXIS}
                  fill="currentColor"
                  fontSize={FONT_SIZE}
                  x={x(d.value) + 6}
                  y={(y(d.key) ?? 0) + y.bandwidth() / 2}
                  dy="0.32em"
                >
                  {formatValue(d.value)}
                </text>
              </g>
            ))}
          </>
        )
      }}
    </Frame>
  )
}

export interface ScatterDatum {
  id: string
  x: number
  y: number
  color: string
  /** Drawn as a ring, to tell a series from another of a similar colour */
  hollow?: boolean
  title: string
}

export const ScatterChart: FC<{
  data: readonly ScatterDatum[]
  label: string
  xTitle: string
  yTitle: string
  formatX: (value: number) => string
  formatY: (value: number) => string
  height?: number
}> = ({ data, label, xTitle, yTitle, formatX, formatY, height = 340 }) => (
  <Frame label={label} height={height}>
    {(width) => {
      const margin = { top: 8, right: 12, bottom: 44, left: 52 }
      const xs = data.map((d) => d.x)
      const ys = data.map((d) => d.y)
      const x = scaleLinear()
        .domain([Math.min(...xs), Math.max(...xs)])
        .nice()
        .range([margin.left, width - margin.right])
      const y = scaleLinear()
        .domain([Math.min(...ys), Math.max(...ys)])
        .nice()
        .range([height - margin.bottom, margin.top])
      return (
        <>
          <YGrid ticks={y.ticks(5)} y={y} width={width - margin.right} left={margin.left} format={formatY} />
          <g className={AXIS} fontSize={FONT_SIZE}>
            {x.ticks(Math.max(3, Math.floor(width / 70))).map((tick) => (
              <text key={tick} x={x(tick)} y={height - margin.bottom + 16} textAnchor="middle" fill="currentColor">
                {formatX(tick)}
              </text>
            ))}
          </g>
          {data.map((d) => (
            <circle
              key={d.id}
              cx={x(d.x)}
              cy={y(d.y)}
              r={d.hollow ? 3 : 2.75}
              fill={d.hollow ? 'none' : d.color}
              fillOpacity={0.85}
              stroke={d.hollow ? d.color : 'none'}
              strokeWidth={1.5}
            >
              <title>{d.title}</title>
            </circle>
          ))}
          <AxisTitle x={(margin.left + width - margin.right) / 2} y={height - 6}>
            {xTitle}
          </AxisTitle>
          <AxisTitle x={12} y={(height - margin.bottom + margin.top) / 2} rotate>
            {yTitle}
          </AxisTitle>
        </>
      )
    }}
  </Frame>
)
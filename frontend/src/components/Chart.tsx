import { useId, useMemo, useRef, useState } from 'react'
import { money, shortDate } from '../lib/format'

interface Props {
  dates: string[]; hist: number[]
  futureDates: string[]; mid: number[]; low: number[]; high: number[]
  horizon: number
  actual?: number[]          // what really happened, for the look-back chart
  splitLabel?: string
  label: string
}

const W = 900, H = 380, PL = 10, PR = 70, PT = 26, PB = 34

// Drawn like a chart on engineering paper: history in ink, the forecast in blue pencil, the likely range shaded.
export default function Chart({ dates, hist, futureDates, mid, low, high, horizon, actual, splitLabel = 'Last close', label }: Props) {
  const [hover, setHover] = useState<number | null>(null)
  const ref = useRef<SVGSVGElement>(null)
  const uid = useId().replace(/:/g, '')
  const split = hist.length - 1
  const n = hist.length + mid.length
  const labels = useMemo(() => [...dates, ...futureDates], [dates, futureDates])
  const vals = [...hist, ...low, ...high, ...(actual ?? [])]
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const pad = (hi - lo) * 0.08 || 1
  const y0 = lo - pad, y1 = hi + pad
  const x = (i: number) => PL + (i / (n - 1)) * (W - PL - PR)
  const y = (v: number) => PT + (1 - (v - y0) / (y1 - y0)) * (H - PT - PB)
  const at = (arr: number[], i: number) => (i <= split ? hist[i] : arr[i - split - 1])
  const path = (arr: number[], from: number, to: number) => {
    let d = ''
    for (let i = from; i <= to; i++) d += `${i === from ? 'M' : 'L'}${x(i).toFixed(1)} ${y(at(arr, i)).toFixed(1)}`
    return d
  }
  const band = (to: number) => {
    let d = `M${x(split).toFixed(1)} ${y(hist[split]).toFixed(1)}`
    for (let i = split + 1; i <= to; i++) d += `L${x(i).toFixed(1)} ${y(high[i - split - 1]).toFixed(1)}`
    for (let i = to; i > split; i--) d += `L${x(i).toFixed(1)} ${y(low[i - split - 1]).toFixed(1)}`
    return d + 'Z'
  }
  const end = split + horizon
  const ticks = Array.from({ length: 5 }, (_, k) => y0 + ((y1 - y0) * (k + 0.5)) / 5)
  const months = labels.map((d, i) => ({ d, i })).filter(({ d, i }) => i > 0 && d.slice(5, 7) !== labels[i - 1].slice(5, 7))
  const cell = (W - PL - PR) / 36

  const onMove = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    const i = Math.round(((((e.clientX - r.left) / r.width) * W - PL) / (W - PL - PR)) * (n - 1))
    setHover(Math.min(Math.max(i, 0), n - 1))
  }
  const h = hover
  const f = h !== null && h > split ? h - split - 1 : -1
  return (
    <svg ref={ref} className="chart" viewBox={`0 0 ${W} ${H}`} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={label}>
      <defs>
        <pattern id={`mi${uid}`} width={cell / 5} height={cell / 5} patternUnits="userSpaceOnUse"><path d={`M ${cell / 5} 0 L 0 0 0 ${cell / 5}`} fill="none" className="g-minor" /></pattern>
        <pattern id={`ma${uid}`} x={PL} y={PT} width={cell} height={cell} patternUnits="userSpaceOnUse">
          <rect width={cell} height={cell} fill={`url(#mi${uid})`} /><path d={`M ${cell} 0 L 0 0 0 ${cell}`} fill="none" className="g-major" />
        </pattern>
      </defs>
      <rect x={PL} y={PT} width={W - PL - PR} height={H - PT - PB} fill={`url(#ma${uid})`} />
      {ticks.map(t => <text key={t} x={W - PR + 10} y={y(t) + 4} className="axis">{t.toFixed(t > 100 ? 0 : 2)}</text>)}
      {months.map(({ d, i }) => (
        <text key={d} x={x(i)} y={H - 10} className="axis" textAnchor="middle">{new Date(d + 'T00:00:00Z').toLocaleString('en', { month: 'short', timeZone: 'UTC' })}</text>
      ))}
      <path d={band(n - 1)} className="band faint" />
      <path d={band(end)} className="band" />
      <line x1={x(split)} x2={x(split)} y1={PT} y2={H - PB} className="today" />
      <text x={x(split) - 6} y={PT - 9} className="axis" textAnchor="end">{splitLabel}</text>
      <path d={path(hist, 0, split)} className="ink" />
      <path d={path(mid, split, n - 1)} className="pencil faint" />
      <path d={path(mid, split, end)} className="pencil" />
      {actual && <path d={path(actual, split, n - 1)} className="actual" />}
      {!actual && (
        <>
          <circle cx={x(end)} cy={y(mid[horizon - 1])} r={5} className="mark-end" />
          <text x={Math.min(x(end) + 9, W - PR - 4)} y={y(high[horizon - 1]) - 8} className="end-label" textAnchor={x(end) > W - PR - 90 ? 'end' : 'start'}>
            {money(low[horizon - 1])} to {money(high[horizon - 1])}
          </text>
        </>
      )}
      {h !== null && (
        <g pointerEvents="none">
          <line x1={x(h)} x2={x(h)} y1={PT} y2={H - PB} className="cross" />
          <circle cx={x(h)} cy={y(f >= 0 ? (actual ? actual[f] : mid[f]) : hist[h])} r={4} className={f >= 0 && !actual ? 'mark-end' : 'mark-ink'} />
          <g transform={`translate(${x(h) > W / 2 ? x(h) - 206 : x(h) + 12} ${PT + 8})`}>
            <rect width="194" height={f >= 0 ? (actual ? 82 : 64) : 46} rx="4" className="tip" />
            <text x="10" y="19" className="tip-date">{shortDate(labels[h])}{f >= 0 && !actual ? ', forecast' : ''}</text>
            {f < 0 && <text x="10" y="37" className="tip-val">{money(hist[h])}</text>}
            {f >= 0 && <text x="10" y="37" className="tip-val">Middle {money(mid[f])}</text>}
            {f >= 0 && <text x="10" y="55" className="tip-sub">Range {money(low[f])} to {money(high[f])}</text>}
            {f >= 0 && actual && <text x="10" y="73" className="tip-sub">Really {money(actual[f])}</text>}
          </g>
        </g>
      )}
    </svg>
  )
}

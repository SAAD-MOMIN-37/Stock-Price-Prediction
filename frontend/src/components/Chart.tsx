import { useMemo, useRef, useState } from 'react'
import { money, shortDate } from '../lib/format'

interface Props { dates: string[]; hist: number[]; pred: number[]; futureDates: string[]; horizon: number }

const W = 900, H = 380, PL = 10, PR = 70, PT = 24, PB = 34

// Plotted like a chart drawn by hand on engineering paper: history in ink, the forecast in blue pencil.
// The whole 60-day forecast is sketched faintly and the chosen horizon is drawn over it.
export default function Chart({ dates, hist, pred, futureDates, horizon }: Props) {
  const [hover, setHover] = useState<number | null>(null)
  const ref = useRef<SVGSVGElement>(null)
  const all = useMemo(() => [...hist, ...pred], [hist, pred])
  const labels = useMemo(() => [...dates, ...futureDates], [dates, futureDates])
  const n = all.length
  const lo = Math.min(...all), hi = Math.max(...all)
  const pad = (hi - lo) * 0.1 || 1
  const y0 = lo - pad, y1 = hi + pad
  const x = (i: number) => PL + (i / (n - 1)) * (W - PL - PR)
  const y = (v: number) => PT + (1 - (v - y0) / (y1 - y0)) * (H - PT - PB)
  const line = (from: number, to: number) => all.slice(from, to).map((v, k) => `${k ? 'L' : 'M'}${x(from + k).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const split = hist.length - 1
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
  return (
    <svg ref={ref} className="chart" viewBox={`0 0 ${W} ${H}`} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img"
      aria-label={`Closing prices for the last ${hist.length} trading days and a ${horizon}-day forecast ending at ${money(all[end])}`}>
      <defs>
        <pattern id="minor" width={cell / 5} height={cell / 5} patternUnits="userSpaceOnUse"><path d={`M ${cell / 5} 0 L 0 0 0 ${cell / 5}`} fill="none" className="g-minor" /></pattern>
        <pattern id="major" x={PL} y={PT} width={cell} height={cell} patternUnits="userSpaceOnUse">
          <rect width={cell} height={cell} fill="url(#minor)" /><path d={`M ${cell} 0 L 0 0 0 ${cell}`} fill="none" className="g-major" />
        </pattern>
      </defs>
      <rect x={PL} y={PT} width={W - PL - PR} height={H - PT - PB} fill="url(#major)" />
      {ticks.map(t => <text key={t} x={W - PR + 10} y={y(t) + 4} className="axis">{t.toFixed(t > 100 ? 0 : 2)}</text>)}
      {months.map(({ d, i }) => (
        <text key={d} x={x(i)} y={H - 10} className="axis" textAnchor="middle">{new Date(d + 'T00:00:00Z').toLocaleString('en', { month: 'short', timeZone: 'UTC' })}</text>
      ))}
      <line x1={x(split)} x2={x(split)} y1={PT} y2={H - PB} className="today" />
      <text x={x(split) - 6} y={PT - 8} className="axis" textAnchor="end">Last close</text>
      <path d={line(0, hist.length)} className="ink" />
      <path d={line(split, n)} className="pencil faint" />
      <path d={line(split, end + 1)} className="pencil" />
      <circle cx={x(end)} cy={y(all[end])} r={5} className="mark-end" />
      <text x={Math.min(x(end) + 9, W - PR - 4)} y={y(all[end]) - 10} className="end-label" textAnchor={x(end) > W - PR - 80 ? 'end' : 'start'}>{money(all[end])}</text>
      {h !== null && (
        <g pointerEvents="none">
          <line x1={x(h)} x2={x(h)} y1={PT} y2={H - PB} className="cross" />
          <circle cx={x(h)} cy={y(all[h])} r={4} className={h > split ? 'mark-end' : 'mark-ink'} />
          <g transform={`translate(${x(h) > W / 2 ? x(h) - 166 : x(h) + 12} ${PT + 10})`}>
            <rect width="154" height="46" rx="4" className="tip" />
            <text x="10" y="19" className="tip-date">{shortDate(labels[h])}{h > split ? ', forecast' : ''}</text>
            <text x="10" y="37" className="tip-val">{money(all[h])}</text>
          </g>
        </g>
      )}
    </svg>
  )
}

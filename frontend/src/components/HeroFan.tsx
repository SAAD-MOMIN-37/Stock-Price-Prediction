import type { Series } from '../lib/data'
import { money } from '../lib/format'

// The product in one picture: the last 90 closes in ink, then the 60-day range opening up like a fan.
export default function HeroFan({ s }: { s: Series }) {
  const W = 520, H = 300, P = 14, PY = 30
  const hist = s.hist.slice(-90)
  const n = hist.length + s.mid.length
  const vals = [...hist, ...s.low, ...s.high]
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const x = (i: number) => P + (i / (n - 1)) * (W - 2 * P)
  const y = (v: number) => PY + (1 - (v - lo) / (hi - lo)) * (H - 2 * PY)
  const k = hist.length - 1
  const ink = hist.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const top = s.high.map((v, i) => `L${x(k + 1 + i).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const bottom = s.low.map((v, i) => `L${x(k + 1 + i).toFixed(1)} ${y(v).toFixed(1)}`).reverse().join('')
  const last = hist[k]
  return (
    <figure className="hero-fan">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${s.n}: last close ${money(last)}, likely ${money(s.low[59])} to ${money(s.high[59])} after 60 trading days`}>
        <path d={`M${x(k)} ${y(last)}${top}${bottom}Z`} className="band" />
        {[0.25, 0.5, 0.75].map(f => {
          const i = Math.round(f * 59)
          return <line key={f} x1={x(k + 1 + i)} x2={x(k + 1 + i)} y1={y(s.high[i])} y2={y(s.low[i])} className="fan-rib" />
        })}
        <line x1={x(k)} x2={x(n - 1)} y1={y(last)} y2={y(last)} className="pencil" />
        <path d={ink} className="ink" />
        <circle cx={x(k)} cy={y(last)} r={4.5} className="mark-ink" />
        <text x={x(n - 1)} y={y(s.high[59]) - 8} textAnchor="end" className="end-label">{money(s.high[59])}</text>
        <text x={x(n - 1)} y={y(s.low[59]) + 18} textAnchor="end" className="end-label">{money(s.low[59])}</text>
      </svg>
      <figcaption>{s.n}, from its last close of {money(last)} to 60 trading days ahead.</figcaption>
    </figure>
  )
}

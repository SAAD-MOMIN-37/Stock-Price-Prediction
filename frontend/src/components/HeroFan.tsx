import { useEffect, useState } from 'react'
import { loadSeries, type Series } from '../lib/data'
import { href } from '../lib/route'
import { money } from '../lib/format'

const PICKS = ['MSFT', 'NVDA', 'KO', 'TSLA', 'JPM']

/** The product in one picture, to try with your own hands: the last 90 closes in ink, then the likely range opening
 *  like a fan. The slider moves a gauge along the days ahead. */
export default function HeroFan() {
  const [sym, setSym] = useState(PICKS[0])
  const [s, setS] = useState<Series | null>(null)
  const [day, setDay] = useState(30)
  useEffect(() => { let on = true; loadSeries(sym).then(x => on && setS(x)).catch(() => {}); return () => { on = false } }, [sym])
  const W = 720, H = 400, P = 16, PY = 40
  if (!s) return <div className="fan fan-wait" aria-hidden="true" />
  const hist = s.c.slice(-90), k = hist.length - 1, n = hist.length + s.mid.length, last = hist[k]
  const vals = [...hist, ...s.low, ...s.high], lo = Math.min(...vals), hi = Math.max(...vals)
  const x = (i: number) => P + (i / (n - 1)) * (W - 2 * P), y = (v: number) => PY + (1 - (v - lo) / (hi - lo)) * (H - 2 * PY)
  const ink = hist.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const shape = (m: number) => `M${x(k)} ${y(last)}${s.high.slice(0, m).map((v, i) => `L${x(k + 1 + i).toFixed(1)} ${y(v).toFixed(1)}`).join('')}${s.low.slice(0, m).map((v, i) => `L${x(k + 1 + i).toFixed(1)} ${y(v).toFixed(1)}`).reverse().join('')}Z`
  const gx = x(k + day), top = y(s.high[day - 1]), bottom = y(s.low[day - 1])
  const flip = gx > W - 110
  return (
    <figure className="fan">
      <div className="fan-pick" role="group" aria-label="Company">
        {PICKS.map(p => <button key={p} aria-pressed={p === sym} onClick={() => setSym(p)}>{p}</button>)}
        <a href={href({ page: 'chart', symbol: sym })}>Open the {sym} chart</a>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${s.n}: last close ${money(last)}, likely ${money(s.low[day - 1])} to ${money(s.high[day - 1])} after ${day} trading days`}>
        <path d={shape(60)} className="band faint" />
        <path d={shape(day)} className="band" />
        <line x1={P} x2={W - P} y1={y(last)} y2={y(last)} className="fan-base" />
        <path d={ink} className="ink" />
        <line x1={gx} x2={gx} y1={top} y2={bottom} className="fan-gauge" />
        <path d={`M${gx - 7} ${top}h14M${gx - 7} ${bottom}h14`} className="fan-gauge" />
        <text x={flip ? gx - 12 : gx + 12} y={top - 8} textAnchor={flip ? 'end' : 'start'} className="end-label">{money(s.high[day - 1])}</text>
        <text x={flip ? gx - 12 : gx + 12} y={bottom + 20} textAnchor={flip ? 'end' : 'start'} className="end-label">{money(s.low[day - 1])}</text>
        <circle cx={x(k)} cy={y(last)} r={4.5} className="mark-ink" />
      </svg>
      <label className="fan-slide"><span>{day} trading {day === 1 ? 'day' : 'days'} ahead</span>
        <input type="range" min={1} max={60} value={day} onChange={e => setDay(+e.target.value)} /></label>
      <figcaption>{s.n} closed at {money(last)}. After {day} trading {day === 1 ? 'day' : 'days'} it will most likely be between <b>{money(s.low[day - 1])}</b> and <b>{money(s.high[day - 1])}</b>.</figcaption>
    </figure>
  )
}

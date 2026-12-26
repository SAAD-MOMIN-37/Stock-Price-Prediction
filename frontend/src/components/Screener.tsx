import { useMemo, useState } from 'react'
import type { Row } from '../lib/data'
import { compact, money, pct, tone } from '../lib/format'

type SortKey = 's' | 'last' | 'r1d' | 'r1m' | 'r1y' | 'sw' | 'rsi' | 'av' | 'offhi'
export interface Filters {
  sectors: string[]; q: string; minPrice: string; maxPrice: string
  maxSwing: number; minR1m: string; rsi: 'any' | 'low' | 'high'; trend: 'any' | 'above' | 'below'; nearHigh: boolean; minVol: number
  watch: boolean; sp: boolean
}
const EMPTY: Filters = { sectors: [], q: '', minPrice: '', maxPrice: '', maxSwing: 40, minR1m: '', rsi: 'any', trend: 'any', nearHigh: false, minVol: 0, watch: false, sp: false }

const PRESETS: { name: string; hint: string; f: Partial<Filters>; sort: [SortKey, 1 | -1] }[] = [
  { name: 'Calmest', hint: 'Smallest likely 30-day swing', f: { maxSwing: 6 }, sort: ['sw', 1] },
  { name: 'Near the 52-week high', hint: 'Within 3% of the high, above the 200-day average', f: { nearHigh: true, trend: 'above' }, sort: ['offhi', -1] },
  { name: 'Oversold', hint: 'RSI under 30', f: { rsi: 'low' }, sort: ['rsi', 1] },
  { name: 'Momentum', hint: 'Up 5% or more this month, above the 200-day average', f: { minR1m: '5', trend: 'above' }, sort: ['r1m', -1] },
  { name: 'Most traded', hint: 'Over 10 million shares a day', f: { minVol: 10e6 }, sort: ['av', -1] },
]

const COLS: { k: SortKey; label: string; title: string; num?: boolean }[] = [
  { k: 's', label: 'Company', title: 'Ticker and name' },
  { k: 'last', label: 'Price', title: 'Last close', num: true },
  { k: 'r1d', label: '1 day', title: 'Change on the last trading day', num: true },
  { k: 'r1m', label: '1 month', title: 'Change over 21 trading days', num: true },
  { k: 'r1y', label: '1 year', title: 'Change over 252 trading days', num: true },
  { k: 'sw', label: '30-day swing', title: 'Half the model’s likely 30-day range: the price should stay within this either way 8 times in 10', num: true },
  { k: 'rsi', label: 'RSI', title: '14-day relative strength: under 30 is oversold, over 70 overbought', num: true },
  { k: 'av', label: 'Volume', title: 'Average shares traded per day, last month', num: true },
]

function Spark({ ys }: { ys: number[] }) {
  if (ys.length < 2) return null
  const lo = Math.min(...ys), hi = Math.max(...ys), w = 72, h = 22
  const d = ys.map((y, i) => `${i ? 'L' : 'M'}${(i / (ys.length - 1)) * w},${h - 2 - ((y - lo) / (hi - lo || 1)) * (h - 4)}`).join('')
  return <svg className={`spark ${ys[ys.length - 1] >= ys[0] ? 'up' : 'down'}`} viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><path d={d} /></svg>
}

interface Props { initial?: Partial<Filters>; rows: Row[]; watch: { has: (s: string) => boolean; toggle: (s: string) => void; list: string[] }; onOpen: (s: string) => void }

export default function Screener({ initial, rows, watch, onOpen }: Props) {
  const [f, setF] = useState<Filters>(() => ({ ...EMPTY, ...initial }))
  const [sort, setSort] = useState<[SortKey, 1 | -1]>(['av', -1])
  const [limit, setLimit] = useState(60)
  const [open, setOpen] = useState(false)  // filter panel on phones
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => { setF(cur => ({ ...cur, [k]: v })); setLimit(60) }
  const sectors = useMemo(() => [...new Set(rows.map(r => r.sec))].sort(), [rows])

  const shown = useMemo(() => {
    const q = f.q.trim().toLowerCase()
    const num = (s: string) => (s.trim() === '' ? null : Number(s))
    const [minP, maxP, minM] = [num(f.minPrice), num(f.maxPrice), num(f.minR1m)]
    const out = rows.filter(r =>
      (!f.sectors.length || f.sectors.includes(r.sec)) &&
      (!q || r.s.toLowerCase().startsWith(q) || r.n.toLowerCase().includes(q)) &&
      (minP == null || r.last >= minP) && (maxP == null || r.last <= maxP) &&
      (f.maxSwing >= 40 || r.sw * 100 <= f.maxSwing) &&
      (minM == null || (r.r1m != null && r.r1m * 100 >= minM)) &&
      (f.rsi === 'any' || (r.rsi != null && (f.rsi === 'low' ? r.rsi < 30 : r.rsi > 70))) &&
      (f.trend === 'any' || (f.trend === 'above' ? r.a200 : !r.a200)) &&
      (!f.nearHigh || (r.offhi != null && r.offhi >= -0.03)) &&
      (r.av ?? 0) >= f.minVol &&
      (!f.sp || !!r.sp) &&
      (!f.watch || watch.has(r.s)))
    const [k, dir] = sort
    return out.sort((a, b) => {
      const x = a[k], y = b[k]
      if (x == null) return 1
      if (y == null) return -1
      return (typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)) * dir
    })
  }, [rows, f, sort, watch])

  const active = JSON.stringify(f) !== JSON.stringify(EMPTY)
  const by = (k: SortKey) => setSort(([ck, d]) => [k, ck === k ? (d === 1 ? -1 : 1) : k === 's' || k === 'sw' ? 1 : -1])

  return (
    <div className="scr">
      <button className="scr-toggle" aria-expanded={open} aria-controls="scr-filters" onClick={() => setOpen(o => !o)}>
        {open ? 'Hide filters' : 'Filters'}{active && ' (on)'} · {shown.length} companies
      </button>
      <aside className={`scr-filters${open ? ' open' : ''}`} id="scr-filters" aria-label="Filters">
        <div className="scr-head">
          <h2>Filters</h2>
          {active && <button className="link" onClick={() => { setF(EMPTY); setLimit(60) }}>Clear all</button>}
        </div>
        <label className="fld">
          <span>Company or ticker</span>
          <input value={f.q} onChange={e => set('q', e.target.value)} placeholder="e.g. NVDA or bank" autoComplete="off" />
        </label>
        <fieldset className="fld">
          <legend>Sector</legend>
          <div className="chips">
            {sectors.map(s => (
              <button key={s} type="button" aria-pressed={f.sectors.includes(s)} onClick={() => set('sectors', f.sectors.includes(s) ? f.sectors.filter(x => x !== s) : [...f.sectors, s])}>{s}</button>
            ))}
          </div>
        </fieldset>
        <fieldset className="fld two">
          <legend>Price ($)</legend>
          <input inputMode="decimal" aria-label="Lowest price" placeholder="Min" value={f.minPrice} onChange={e => set('minPrice', e.target.value)} />
          <input inputMode="decimal" aria-label="Highest price" placeholder="Max" value={f.maxPrice} onChange={e => set('maxPrice', e.target.value)} />
        </fieldset>
        <label className="fld">
          <span>Likely 30-day swing: {f.maxSwing >= 40 ? 'any' : `up to ±${f.maxSwing}%`}</span>
          <input type="range" min={3} max={40} value={f.maxSwing} onChange={e => set('maxSwing', +e.target.value)} />
          <small>From the model. Lower means a calmer stock.</small>
        </label>
        <label className="fld">
          <span>1-month change at least (%)</span>
          <input inputMode="decimal" placeholder="Any" value={f.minR1m} onChange={e => set('minR1m', e.target.value)} />
        </label>
        <fieldset className="fld">
          <legend>RSI (14 days)</legend>
          <div className="seg">
            {(['any', 'low', 'high'] as const).map(v => <button key={v} type="button" aria-pressed={f.rsi === v} onClick={() => set('rsi', v)}>{v === 'any' ? 'Any' : v === 'low' ? 'Under 30' : 'Over 70'}</button>)}
          </div>
        </fieldset>
        <fieldset className="fld">
          <legend>Against the 200-day average</legend>
          <div className="seg">
            {(['any', 'above', 'below'] as const).map(v => <button key={v} type="button" aria-pressed={f.trend === v} onClick={() => set('trend', v)}>{v === 'any' ? 'Any' : v === 'above' ? 'Above' : 'Below'}</button>)}
          </div>
        </fieldset>
        <label className="fld">
          <span>Average volume</span>
          <select value={f.minVol} onChange={e => set('minVol', +e.target.value)}>
            <option value={0}>Any</option><option value={1e6}>Over 1M shares a day</option><option value={5e6}>Over 5M</option><option value={10e6}>Over 10M</option>
          </select>
        </label>
        <label className="chk"><input type="checkbox" checked={f.sp} onChange={e => set('sp', e.target.checked)} /> Only the S&amp;P 500</label>
        <label className="chk"><input type="checkbox" checked={f.nearHigh} onChange={e => set('nearHigh', e.target.checked)} /> Within 3% of the 52-week high</label>
        <label className="chk"><input type="checkbox" checked={f.watch} onChange={e => set('watch', e.target.checked)} /> Only my watchlist ({watch.list.length})</label>
      </aside>

      <section className="scr-main" aria-labelledby="scr-h">
        <div className="scr-top">
          <h1 id="scr-h">Screener</h1>
          <p aria-live="polite">{shown.length.toLocaleString('en-US')} of {rows.length.toLocaleString('en-US')} companies</p>
        </div>
        <div className="presets" role="group" aria-label="Ready-made screens">
          {PRESETS.map(p => (
            <button key={p.name} type="button" title={p.hint} onClick={() => { setF({ ...EMPTY, ...p.f }); setSort(p.sort); setLimit(60) }}>
              <b>{p.name}</b><span>{p.hint}</span>
            </button>
          ))}
        </div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th className="star-col"><span className="sr">Watchlist</span></th>
                {COLS.map(c => (
                  <th key={c.k} className={c.num ? 'num' : undefined} aria-sort={sort[0] === c.k ? (sort[1] === 1 ? 'ascending' : 'descending') : undefined}>
                    <button onClick={() => by(c.k)} title={c.title}>{c.label}{sort[0] === c.k && <span aria-hidden="true">{sort[1] === 1 ? ' ↑' : ' ↓'}</span>}</button>
                  </th>
                ))}
                <th className="num">3 months</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, limit).map(r => (
                <tr key={r.s}>
                  <td className="star-col">
                    <button className={`star${watch.has(r.s) ? ' on' : ''}`} aria-pressed={watch.has(r.s)} aria-label={`${watch.has(r.s) ? 'Remove' : 'Add'} ${r.s} ${watch.has(r.s) ? 'from' : 'to'} watchlist`} onClick={() => watch.toggle(r.s)}>★</button>
                  </td>
                  <td>
                    <a className="co" href={`#/chart/${r.s}`} onClick={e => { e.preventDefault(); onOpen(r.s) }}>
                      <b>{r.s}</b><span>{r.n}</span>
                    </a>
                  </td>
                  <td className="num">{money(r.last)}</td>
                  <td className={`num ${tone(r.r1d)}`}>{pct(r.r1d, 2)}</td>
                  <td className={`num ${tone(r.r1m)}`}>{pct(r.r1m)}</td>
                  <td className={`num ${tone(r.r1y)}`}>{pct(r.r1y)}</td>
                  <td className="num"><span className="swing" style={{ ['--w' as string]: `${Math.min(r.sw / 0.3, 1) * 100}%` }}>±{(r.sw * 100).toFixed(1)}%</span></td>
                  <td className={`num ${r.rsi != null && r.rsi < 30 ? 'up' : r.rsi != null && r.rsi > 70 ? 'down' : ''}`}>{r.rsi?.toFixed(0) ?? '–'}</td>
                  <td className="num">{compact(r.av)}</td>
                  <td className="num"><Spark ys={r.spark} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && (
            <div className="none">
              <p>No company passes every filter.</p>
              <button className="btn ghost" onClick={() => setF(EMPTY)}>Clear the filters</button>
            </div>
          )}
        </div>
        {shown.length > limit && <button className="more" onClick={() => setLimit(l => l + 100)}>Show {Math.min(100, shown.length - limit)} more</button>}
      </section>
    </div>
  )
}

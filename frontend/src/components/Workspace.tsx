import { useEffect, useMemo, useRef, useState } from 'react'
import ProChart, { COMPARE_COLOURS, OVERLAY_COLOURS, type Mode, type Overlay, type Study } from './ProChart'
import { loadSeries, type Meta, type Row, type Series } from '../lib/data'
import { compact, longDate, money, nyTime, pct, pctChange, tone } from '../lib/format'

const RANGES = [{ k: '3M', n: 63 }, { k: '6M', n: 126 }, { k: '1Y', n: 252 }, { k: '2Y', n: 504 }] as const
const OVERLAYS: { k: Overlay; label: string }[] = [
  { k: 'sma20', label: '20-day average' }, { k: 'sma50', label: '50-day average' }, { k: 'sma200', label: '200-day average' },
  { k: 'ema12', label: 'EMA 12' }, { k: 'ema26', label: 'EMA 26' }, { k: 'bb', label: 'Bollinger Bands' },
]
const STUDIES: { k: Study; label: string }[] = [{ k: 'volume', label: 'Volume' }, { k: 'rsi', label: 'RSI (14)' }, { k: 'macd', label: 'MACD' }]
const MAX = 60

export function LiveTag({ meta, date }: { meta: Meta | null; date: string }) {
  const live = meta?.intraday && meta.data_end === date && meta.fetched_at
  return live
    ? <p className="live"><i aria-hidden="true" />Live, about 15 minutes delayed · updated {nyTime(meta.fetched_at!)} New York</p>
    : <p className="live closed">Close on {longDate(date)}</p>
}

function usePref<T>(key: string, init: T) {
  const [v, setV] = useState<T>(() => { try { const s = localStorage.getItem(key); return s ? JSON.parse(s) as T : init } catch { return init } })
  useEffect(() => { localStorage.setItem(key, JSON.stringify(v)) }, [key, v])
  return [v, setV] as const
}

interface Props {
  meta: Meta | null; rows: Row[]; symbol: string; onOpen: (s: string) => void
  watch: { has: (s: string) => boolean; toggle: (s: string) => void; list: string[] }
}

export default function Workspace({ meta, rows, symbol, onOpen, watch }: Props) {
  const [s, setS] = useState<Series | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'all' | 'watch'>('all')
  const [q, setQ] = useState('')
  const [bars, setBars] = usePref('tl.bars', 252)
  const [type, setType] = usePref<'candles' | 'line'>('tl.type', 'candles')
  const [overlays, setOverlays] = usePref<Overlay[]>('tl.overlays', ['sma50', 'sma200'])
  const [studies, setStudies] = usePref<Study[]>('tl.studies', ['volume'])
  const [mode, setMode] = useState<Mode>('ahead')
  const [horizon, setHorizon] = useState(30)
  const [cmpSyms, setCmpSyms] = useState<string[]>([])
  const [others, setOthers] = useState<Series[]>([])
  const [menu, setMenu] = useState(false)
  const [add, setAdd] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => {
    setS(null); setError('')
    loadSeries(symbol).then(setS).catch(() => setError(`There is no data for ${symbol}. Pick a company from the list.`))
  }, [symbol])
  useEffect(() => {
    Promise.all(cmpSyms.map(loadSeries)).then(setOthers).catch(() => setOthers([]))
  }, [cmpSyms])
  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenu(false)
    }
    addEventListener('mousedown', close); addEventListener('keydown', close)
    return () => { removeEventListener('mousedown', close); removeEventListener('keydown', close) }
  }, [menu])
  // Keep the chosen company visible in the list without scrolling the page.
  useEffect(() => {
    const ul = list.current, el = ul?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!ul || !el) return
    const top = el.offsetTop - ul.offsetTop
    if (top < ul.scrollTop || top + el.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTop = top - ul.clientHeight / 2
  }, [symbol, rows.length, tab])

  const row = rows.find(r => r.s === symbol)
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase()
    return rows.filter(r => (tab === 'all' || watch.has(r.s)) && (!n || r.s.toLowerCase().startsWith(n) || r.n.toLowerCase().includes(n)))
  }, [rows, q, tab, watch])

  const view = useMemo(() => {
    if (!s) return null
    const last = s.c[s.c.length - 1], i = horizon - 1
    return { last, date: s.t[s.t.length - 1], prev: s.c[s.c.length - 2], mid: s.mid[i], low: s.low[i], high: s.high[i], move: pctChange(last, s.mid[i]) }
  }, [s, horizon])
  const back = useMemo(() => {
    const bt = s?.bt
    if (!bt) return null
    return { bt, inside: bt.actual.filter((a, i) => a >= bt.low[i] && a <= bt.high[i]).length }
  }, [s])

  const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter(y => y !== x) : [...xs, x])
  const addCompare = (v: string) => {
    const sym = v.trim().toUpperCase().split(/\s/)[0]
    if (sym && sym !== symbol && rows.some(r => r.s === sym) && !cmpSyms.includes(sym) && cmpSyms.length < 3) { setCmpSyms([...cmpSyms, sym]); setMode('compare') }
    setAdd('')
  }
  const day = view ? view.last / view.prev - 1 : 0

  return (
    <div className="ws">
      <aside className="rail" aria-label="Companies">
        <div className="rail-tabs" role="tablist" aria-label="List">
          <button role="tab" aria-selected={tab === 'all'} onClick={() => setTab('all')}>All {rows.length}</button>
          <button role="tab" aria-selected={tab === 'watch'} onClick={() => setTab('watch')}>Watchlist {watch.list.length}</button>
        </div>
        <label className="search">
          <span className="sr">Find a company</span>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a company or ticker" autoComplete="off" />
        </label>
        <ul className="tickers" ref={list}>
          {shown.map(r => (
            <li key={r.s}>
              <button aria-current={r.s === symbol} onClick={() => onOpen(r.s)}>
                <span className="tk">{r.s}</span>
                <span className="nm">{r.n}</span>
                <span className={`mv ${tone(r.r1d)}`}>{pct(r.r1d, 2)}</span>
              </button>
            </li>
          ))}
          {tab === 'watch' && watch.list.length === 0 && <li className="empty">Star a company to keep it here. The list is saved in this browser.</li>}
          {tab === 'all' && rows.length > 0 && shown.length === 0 && <li className="empty">No company or ticker matches “{q}”.</li>}
        </ul>
      </aside>

      <main className="sheet" id="main">
        {error && <p className="error" role="alert">{error}</p>}
        {!s || !view ? (!error && <p className="wait">Loading {symbol}…</p>) : (
          <>
            <div className="quote">
              <div>
                <h1>{s.n}</h1>
                <p className="sub"><b className="tkr">{s.s}</b><span>{s.sector}</span>{s.industry && <span>{s.industry}</span>}</p>
              </div>
              <div className="quote-px">
                <p className="px">{money(view.last)}</p>
                <p className={`chg ${tone(day)}`}>{day >= 0 ? '+' : ''}{(view.last - view.prev).toFixed(2)} ({pct(day, 2)})</p>
                <LiveTag meta={meta} date={view.date} />
              </div>
              <button className={`star big${watch.has(s.s) ? ' on' : ''}`} aria-pressed={watch.has(s.s)} onClick={() => watch.toggle(s.s)}>
                ★ <span>{watch.has(s.s) ? 'In watchlist' : 'Add to watchlist'}</span>
              </button>
            </div>

            <div className="toolbar" role="toolbar" aria-label="Chart settings">
              <div className="seg" role="group" aria-label="Time range">
                {RANGES.map(r => <button key={r.k} aria-pressed={bars === r.n} onClick={() => setBars(r.n)}>{r.k}</button>)}
              </div>
              <div className="seg" role="group" aria-label="Chart type">
                <button aria-pressed={type === 'candles'} onClick={() => setType('candles')} disabled={mode === 'compare'}>Candles</button>
                <button aria-pressed={type === 'line'} onClick={() => setType('line')} disabled={mode === 'compare'}>Line</button>
              </div>
              <div className="menu" ref={menuRef}>
                <button className="tb" aria-expanded={menu} aria-haspopup="true" onClick={() => setMenu(m => !m)} disabled={mode === 'compare'}>
                  Indicators{overlays.length + studies.length > 0 && <span className="badge">{overlays.length + studies.length}</span>}
                </button>
                {menu && (
                  <div className="menu-pop">
                    <p>On the price</p>
                    {OVERLAYS.map(o => (
                      <label key={o.k}><input type="checkbox" checked={overlays.includes(o.k)} onChange={() => setOverlays(toggle(overlays, o.k))} />
                        <i style={{ background: OVERLAY_COLOURS[o.k] }} />{o.label}</label>
                    ))}
                    <p>Below the chart</p>
                    {STUDIES.map(o => (
                      <label key={o.k}><input type="checkbox" checked={studies.includes(o.k)} onChange={() => setStudies(toggle(studies, o.k))} />{o.label}</label>
                    ))}
                  </div>
                )}
              </div>
              <div className="seg modes" role="tablist" aria-label="What to show">
                <button role="tab" aria-selected={mode === 'ahead'} onClick={() => setMode('ahead')}>Forecast</button>
                <button role="tab" aria-selected={mode === 'back'} onClick={() => setMode('back')} disabled={!back}>Check it on the past</button>
                <button role="tab" aria-selected={mode === 'compare'} onClick={() => setMode('compare')} disabled={!cmpSyms.length}>Compare</button>
              </div>
              <form className="cmp-add" onSubmit={e => { e.preventDefault(); addCompare(add) }}>
                <label className="sr" htmlFor="cmp">Compare with</label>
                <input id="cmp" list="cmp-list" value={add} onChange={e => setAdd(e.target.value)} placeholder={cmpSyms.length >= 3 ? 'Up to 3 to compare' : '+ Compare with…'} disabled={cmpSyms.length >= 3} autoComplete="off" />
                <datalist id="cmp-list">{rows.filter(r => r.s !== symbol).map(r => <option key={r.s} value={r.s}>{r.n}</option>)}</datalist>
              </form>
            </div>
            {cmpSyms.length > 0 && (
              <ul className="cmp-chips" aria-label="Compared companies">
                <li style={{ ['--c' as string]: COMPARE_COLOURS[0] }}>{s.s}</li>
                {cmpSyms.map((c, k) => (
                  <li key={c} style={{ ['--c' as string]: COMPARE_COLOURS[k + 1] }}>
                    {c}<button aria-label={`Stop comparing ${c}`} onClick={() => { const n = cmpSyms.filter(x => x !== c); setCmpSyms(n); if (!n.length) setMode('ahead') }}>×</button>
                  </li>
                ))}
              </ul>
            )}

            <ProChart s={s} bars={bars} type={type} overlays={overlays} studies={studies} mode={mode} horizon={horizon} others={mode === 'compare' ? others : []}
              label={mode === 'compare' ? `Percent change of ${[s.s, ...cmpSyms].join(', ')}` : `${s.n} daily prices`} />

            {mode === 'ahead' && (
              <div className="fc">
                <p className="reading" aria-live="polite">
                  In {horizon} trading {horizon === 1 ? 'day' : 'days'} {s.s} will most likely be between <strong>{money(view.low)}</strong> and <strong>{money(view.high)}</strong>
                  {Math.abs(view.move) < 0.05
                    ? <>, a swing of about ±{(((view.high - view.low) / 2 / view.last) * 100).toFixed(1)}%.</>
                    : <>. The middle guess is {money(view.mid)}, <span className={view.move >= 0 ? 'up' : 'down'}>{view.move >= 0 ? 'up' : 'down'} {Math.abs(view.move).toFixed(1)}%</span>.</>}
                </p>
                <div className="ruler">
                  <label htmlFor="h">How far ahead: {horizon} trading {horizon === 1 ? 'day' : 'days'}</label>
                  <input id="h" type="range" min={1} max={MAX} value={horizon} onChange={e => setHorizon(+e.target.value)} />
                  <div className="marks" aria-hidden="true">{[1, 10, 20, 30, 40, 50, 60].map(m => <span key={m}>{m}</span>)}</div>
                </div>
                <p className="legend"><span className="k-pencil" /> Middle line <span className="k-band" /> Likely range: the price should land inside 8 times in 10</p>
              </div>
            )}
            {mode === 'back' && back && (
              <div className="fc">
                <p className="reading" aria-live="polite">
                  On {longDate(back.bt.origin)} a copy of the model that had not seen anything later made this forecast. The real price stayed inside its range on <strong>{back.inside} of {back.bt.actual.length}</strong> trading days.
                </p>
                <p className="legend"><span className="k-pencil" /> Middle line <span className="k-band" /> Likely range <span className="k-actual" /> What really happened</p>
              </div>
            )}

            {row && (
              <dl className="stats" aria-label="Key numbers">
                <div><dt>1 week</dt><dd className={tone(row.r1w)}>{pct(row.r1w)}</dd></div>
                <div><dt>1 month</dt><dd className={tone(row.r1m)}>{pct(row.r1m)}</dd></div>
                <div><dt>3 months</dt><dd className={tone(row.r3m)}>{pct(row.r3m)}</dd></div>
                <div><dt>1 year</dt><dd className={tone(row.r1y)}>{pct(row.r1y)}</dd></div>
                <div><dt>52-week range</dt><dd>{money(Math.min(...s.l.slice(-252)))} – {money(Math.max(...s.h.slice(-252)))}</dd></div>
                <div><dt>Volatility, 1 year</dt><dd>{pct(row.vol, 0, false)}</dd></div>
                <div><dt>RSI (14)</dt><dd>{row.rsi?.toFixed(0) ?? '–'}</dd></div>
                <div><dt>Average volume</dt><dd>{compact(row.av)}</dd></div>
                <div title="1 is the calmest company in the S&P 500 by the model’s 30-day range, 100 the most volatile"><dt>Risk rank</dt><dd>{row.risk} <small>of 100</small></dd></div>
                <div><dt>200-day average</dt><dd>{row.a200 ? 'Price above' : 'Price below'}</dd></div>
              </dl>
            )}
            <p className="note">Prices refresh every 30 minutes while the US market is open, about 15 minutes delayed. Ranges come from a model checked on months it never saw. A learning project, not financial advice.</p>
          </>
        )}
      </main>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertsPanel, LevelsPanel, PracticePanel, RulePanel } from './Dock'
import ProChart, { type Kind, type Mode, type Overlay, type Study } from './ProChart'
import { loadSeries, suggest, type Meta, type Row, type Series } from '../lib/data'
import { STEPS, clock, dayAndClock, isoDay, loadMinutes, stepName, view as minuteView, type Minutes, type Span, type Step } from '../lib/minutes'
import { findGaps, findLevels } from '../lib/levels'
import { testRule, type RuleKey } from '../lib/rules'
import { INKS, compareInks, type Theme } from '../lib/theme'
import type { useAlerts } from '../lib/alerts'
import type { usePractice } from '../lib/practice'
import { compact, longDate, money, nyTime, pct, pctChange, tone } from '../lib/format'

const RANGES = [{ k: '1M', n: 21 }, { k: '3M', n: 63 }, { k: '6M', n: 126 }, { k: '1Y', n: 252 }, { k: '2Y', n: 504 }] as const
const OVERLAYS: { k: Overlay; label: string }[] = [
  { k: 'sma20', label: '20-day average' }, { k: 'sma50', label: '50-day average' }, { k: 'sma200', label: '200-day average' },
  { k: 'ema12', label: 'EMA 12' }, { k: 'ema26', label: 'EMA 26' }, { k: 'bb', label: 'Bollinger Bands' },
]
const STUDIES: { k: Study; label: string }[] = [{ k: 'volume', label: 'Volume' }, { k: 'profile', label: 'Volume by price' }, { k: 'rsi', label: 'RSI (14)' }, { k: 'macd', label: 'MACD' }]
const MAX = 60
const DOCK = [['list', 'Companies'], ['levels', 'Levels'], ['rules', 'Test'], ['practice', 'Practice'], ['alerts', 'Alerts']] as const
type Dock = typeof DOCK[number][0]

export function LiveTag({ meta, date }: { meta: Meta | null; date: string }) {
  const live = meta?.intraday && meta.data_end === date && meta.fetched_at
  return live
    ? <p className="live"><i aria-hidden="true" />Live, about 15 minutes delayed · updated {nyTime(meta.fetched_at!)} New York</p>
    : <p className="live closed">Close on {longDate(date)}</p>
}

export function usePref<T>(key: string, init: T) {
  const [v, setV] = useState<T>(() => { try { const s = localStorage.getItem(key); return s ? JSON.parse(s) as T : init } catch { return init } })
  useEffect(() => { localStorage.setItem(key, JSON.stringify(v)) }, [key, v])
  return [v, setV] as const
}

interface Props {
  meta: Meta | null; rows: Row[]; symbol: string; onOpen: (s: string) => void
  theme: Theme; alerts: ReturnType<typeof useAlerts>; practice: ReturnType<typeof usePractice>
  watch: { has: (s: string) => boolean; toggle: (s: string) => void; list: string[] }
}

export default function Workspace({ meta, rows, symbol, onOpen, watch, theme, alerts, practice }: Props) {
  const compareColours = compareInks(INKS[theme])
  const [dock, setDock] = usePref<Dock>('tl.dock', 'list')
  const [show, setShow] = usePref('tl.zones', { levels: false, gaps: false })
  const [rule, setRule] = useState<RuleKey | null>(null)
  const [s, setS] = useState<Series | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'all' | 'watch'>('all')
  const [q, setQ] = useState('')
  const [bars, setBars] = usePref('tl.bars', 252)
  const [type, setType] = usePref<Kind>('tl.type', 'candles')
  const [overlays, setOverlays] = usePref<Overlay[]>('tl.overlays', ['sma50', 'sma200'])
  const [studies, setStudies] = usePref<Study[]>('tl.studies', ['volume'])
  const [mode, setMode] = useState<Mode>('ahead')
  const [horizon, setHorizon] = useState(30)
  const [span, setSpan] = usePref<Span>('tl.span', '1D')
  const [steps, setSteps] = usePref<Record<Span, Step>>('tl.steps', { '1D': 1, '5D': 5 })
  const [mins, setMins] = useState<{ s: string; m: Minutes | null } | null>(null)  // m is null when there are none
  const [cmpSyms, setCmpSyms] = useState<string[]>([])
  const [others, setOthers] = useState<Series[]>([])
  const [menu, setMenu] = useState(false)
  const [add, setAdd] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)

  useEffect(() => {
    setS(cur => cur?.s === symbol ? cur : null); setError('')
    loadSeries(symbol).then(setS).catch(() => setError(`There is no data for ${symbol}. Pick a company from the list.`))
  }, [symbol, meta?.built])
  useEffect(() => { setMins(null) }, [meta?.built])
  useEffect(() => {
    if (mode !== 'minutes' || mins?.s === symbol) return
    let live = true
    loadMinutes(symbol).then(m => live && setMins({ s: symbol, m })).catch(() => live && setMins({ s: symbol, m: null }))
    return () => { live = false }
  }, [symbol, mode, mins])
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
  }, [symbol, rows.length, tab, dock])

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

  const intraday = useMemo(() => {
    if (mode !== 'minutes' || !s || mins?.s !== s.s || !mins.m?.five.t.length) return null
    const v = minuteView(mins.m, span, steps[span])
    const from = v.bars.t.length - v.show, day = isoDay(v.bars.t[from]), end = v.bars.t.length - 1
    const before = s.t.filter(d => d < day).length - 1
    const last = v.bars.c[end], prev = before >= 0 ? s.c[before] : null
    // The end of the last bar, which is when its closing price was reached.
    const lastMinute = mins.m.one.t[mins.m.one.t.length - 1] + 60
    return { ...v, day, last, prev, until: clock(lastMinute), lastDay: isoDay(lastMinute), high: Math.max(...v.bars.h.slice(from)), low: Math.min(...v.bars.l.slice(from)), open: v.bars.o[from] }
  }, [mode, s, mins, span, steps])
  // Replay: hide the later candles and bring them back one at a time.
  const total = intraday?.show ?? 0
  const [at, setAt] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  useEffect(() => { setAt(null); setPlaying(false) }, [symbol, mode, span, steps])
  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => setAt(a => Math.min((a ?? 0) + 1, total)), 220)
    return () => clearInterval(id)
  }, [playing, total])
  useEffect(() => { if (at != null && at >= total) setPlaying(false) }, [at, total])
  const cut = useMemo(() => {
    if (!intraday || at == null) return null
    const b = intraday.bars, end = b.t.length - intraday.show + at
    return {
      bars: { t: b.t.slice(0, end), o: b.o.slice(0, end), h: b.h.slice(0, end), l: b.l.slice(0, end), c: b.c.slice(0, end), v: b.v.slice(0, end) },
      future: b.t.slice(end), last: b.c[end - 1], time: b.t[end - 1],
    }
  }, [intraday, at])
  const noMinutes = mode === 'minutes' && mins?.s === symbol && !mins.m?.five.t.length

  // Levels and gaps come from the candles on screen, or from the ones already shown during a replay.
  const zones = useMemo(() => {
    if (!s || mode === 'compare' || (dock !== 'levels' && !show.levels && !show.gaps)) return { levels: [], gaps: [] }
    const b = cut?.bars ?? intraday?.bars ?? s, n = Math.min(cut ? at! : intraday?.show ?? bars, b.c.length), k = b.c.length - n
    const x = { t: b.t.slice(k), o: b.o.slice(k), h: b.h.slice(k), l: b.l.slice(k), c: b.c.slice(k) }
    return { levels: findLevels(x, n < 90 ? 3 : 5), gaps: findGaps(x) }
  }, [s, mode, dock, show, cut, intraday, at, bars])
  const none = useMemo(() => [], [])
  const result = useMemo(() => rule && s ? testRule(rule, s) : null, [rule, s])
  const trades = useMemo(() => dock === 'rules' && result ? result.trades : [], [dock, result])
  const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter(y => y !== x) : [...xs, x])
  const addCompare = (v: string) => {
    const sym = v.trim().toUpperCase().split(/\s/)[0]
    if (sym && sym !== symbol && rows.some(r => r.s === sym) && !cmpSyms.includes(sym) && cmpSyms.length < 3) { setCmpSyms([...cmpSyms, sym]); setMode('compare') }
    setAdd('')
  }
  const options = useMemo(() => suggest(rows, add).filter(r => r.s !== symbol), [rows, add, symbol])
  const day = view ? view.last / view.prev - 1 : 0

  return (
    <div className="ws">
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
                {(['1D', '5D'] as const).map(k => <button key={k} aria-pressed={mode === 'minutes' && span === k} onClick={() => { setSpan(k); setMode('minutes') }}>{k}</button>)}
                {RANGES.map(r => <button key={r.k} aria-pressed={mode !== 'minutes' && bars === r.n} onClick={() => { setBars(r.n); if (mode === 'minutes') setMode('ahead') }}>{r.k}</button>)}
              </div>
              {mode === 'minutes' && (
                <div className="seg" role="group" aria-label="Length of each candle">
                  {STEPS[span].map(x => <button key={x} aria-pressed={steps[span] === x} onClick={() => setSteps({ ...steps, [span]: x })}>{stepName(x)}</button>)}
                </div>
              )}
              <div className="seg" role="group" aria-label="Chart type">
                <button aria-pressed={type === 'candles'} onClick={() => setType('candles')} disabled={mode === 'compare'}>Candles</button>
                <button aria-pressed={type === 'heikin'} onClick={() => setType('heikin')} disabled={mode === 'compare'} title="Heikin Ashi: averaged candles that make a trend easier to see. Their prices are averages, not real trades.">Heikin Ashi</button>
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
                        <i style={{ background: INKS[theme][o.k] }} />{mode === 'minutes' ? o.label.replace('-day', '-candle') : o.label}</label>
                    ))}
                    <p>Volume and momentum</p>
                    {STUDIES.map(o => (
                      <label key={o.k}><input type="checkbox" checked={studies.includes(o.k)} onChange={() => setStudies(toggle(studies, o.k))} />{o.label}</label>
                    ))}
                  </div>
                )}
              </div>
              <div className="seg modes" role="tablist" aria-label="What to show">
                <button role="tab" aria-selected={mode === 'ahead'} onClick={() => setMode('ahead')}>Forecast</button>
                <button role="tab" aria-selected={mode === 'back'} onClick={() => setMode('back')} disabled={!back}>Look back</button>
                {cmpSyms.length > 0 && <button role="tab" aria-selected={mode === 'compare'} onClick={() => setMode('compare')}>Compare</button>}
              </div>
              <form className="cmp-add" onSubmit={e => { e.preventDefault(); addCompare(add) }}>
                <label className="sr" htmlFor="cmp">Compare with</label>
                <input id="cmp" list="cmp-list" value={add} onChange={e => setAdd(e.target.value)} placeholder={cmpSyms.length >= 3 ? 'Up to 3 to compare' : '+ Compare'} disabled={cmpSyms.length >= 3} autoComplete="off" />
                <datalist id="cmp-list">{options.map(r => <option key={r.s} value={r.s}>{r.n}</option>)}</datalist>
              </form>
            </div>
            {cmpSyms.length > 0 && (
              <ul className="cmp-chips" aria-label="Compared companies">
                <li style={{ ['--c' as string]: compareColours[0] }}>{s.s}</li>
                {cmpSyms.map((c, k) => (
                  <li key={c} style={{ ['--c' as string]: compareColours[k + 1] }}>
                    {c}<button aria-label={`Stop comparing ${c}`} onClick={() => { const n = cmpSyms.filter(x => x !== c); setCmpSyms(n); if (!n.length) setMode('ahead') }}>×</button>
                  </li>
                ))}
              </ul>
            )}

            {noMinutes && <p className="wait">There are no minute prices for {s.s} right now, so this is the daily chart. They return with the next price update.</p>}
            <ProChart s={s} minutes={cut?.bars ?? intraday?.bars} future={cut?.future} prevClose={span === '1D' ? intraday?.prev : null} bars={cut ? at! : intraday?.show ?? bars} type={type} overlays={overlays} studies={studies} mode={mode} horizon={horizon} others={mode === 'compare' ? others : none} theme={theme} levels={show.levels ? zones.levels : none} gaps={show.gaps ? zones.gaps : none} trades={trades}
              label={mode === 'compare' ? `Percent change of ${[s.s, ...cmpSyms].join(', ')}` : mode === 'minutes' && intraday ? `${s.n}, ${stepName(steps[span])} candles` : `${s.n} daily prices`} />

            {intraday && (
              <div className="fc">
                <div className="replay">
                  <button className="tb" onClick={() => {
                    if (playing) { setPlaying(false); return }
                    if (at == null || at >= total) setAt(1)
                    setPlaying(true)
                  }}>{playing ? 'Pause' : at == null ? 'Replay the candles' : at >= total ? 'Play again' : 'Continue'}</button>
                  {at != null && <>
                    <label className="sr" htmlFor="rp">Position in the replay</label>
                    <input id="rp" type="range" min={1} max={total} value={at} onChange={e => { setPlaying(false); setAt(+e.target.value) }} />
                    <button className="tb" onClick={() => { setPlaying(false); setAt(null) }}>Show everything</button>
                  </>}
                </div>
                {cut ? <p className="reading">{dayAndClock(cut.time)}: <strong>{money(cut.last)}</strong>{intraday.prev != null && <>, <span className={tone(cut.last - intraday.prev)}>{pct(cut.last / intraday.prev - 1, 2)}</span> from the close before</>}.</p> : <p className="reading" aria-live="polite">
                  {span === '1D' ? <>On {longDate(intraday.day)}</> : <>From {longDate(intraday.day)} to {longDate(intraday.lastDay)}</>} {s.s} opened at {money(intraday.open)} and moved between <strong>{money(intraday.low)}</strong> and <strong>{money(intraday.high)}</strong>.
                  {intraday.prev != null && <> At {intraday.until} it was {money(intraday.last)}, <span className={tone(intraday.last - intraday.prev)}>{pct(intraday.last / intraday.prev - 1, 2)}</span> from the close before.</>}
                </p>}
                <p className="legend">Times are New York time. The 60-day range is worked out from daily prices, so it is on the longer charts.</p>
              </div>
            )}

            {mode === 'ahead' && (
              <div className="fc">
                <p className="reading" aria-live="polite">
                  In {horizon} trading {horizon === 1 ? 'day' : 'days'} {s.s} will most likely be between <strong>{money(view.low)}</strong> and <strong>{money(view.high)}</strong>
                  {Math.abs(view.move) < 0.05
                    ? <>, a swing of about ±{(((view.high - view.low) / 2 / view.last) * 100).toFixed(1)}%.</>
                    : <>. The middle guess is {money(view.mid)}, <span className={view.move >= 0 ? 'up' : 'down'}>{view.move >= 0 ? 'up' : 'down'} {Math.abs(view.move).toFixed(1)}%</span>, but in tests it did no better than guessing “no change”, so go by the range.</>}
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
                <div title="1 is the calmest company on the site by the model’s 30-day range, 100 the most volatile"><dt>Risk rank</dt><dd>{row.risk} <small>of 100</small></dd></div>
                <div><dt>200-day average</dt><dd>{row.a200 ? 'Price above' : 'Price below'}</dd></div>
              </dl>
            )}
            <p className="note">{!row || row.sp ? 'Prices refresh after every close; S&P 500 prices also refresh every 30 minutes while the US market is open, about 15 minutes delayed.' : 'Prices refresh after every US market close.'} Ranges come from a model checked on months it never saw. A learning project, not financial advice.</p>
          </>
        )}
      </main>
      <aside className="dock" aria-label="Tools">
        <div className="dock-tabs" role="tablist" aria-label="Tools">
          {DOCK.map(([k, name]) => <button key={k} role="tab" id={`dk-${k}`} aria-controls="dk-body" aria-selected={dock === k} onClick={() => { setDock(k); if (k === 'rules' && mode !== 'ahead') setMode('ahead') }}>{name}</button>)}
        </div>
        <div className={`dock-body${dock === 'list' ? ' list' : ''}`} role="tabpanel" id="dk-body" aria-labelledby={`dk-${dock}`}>
          {dock === 'list' && <>
          <div className="rail-tabs" role="tablist" aria-label="List">
            <button role="tab" aria-selected={tab === 'all'} onClick={() => setTab('all')}>All {rows.length.toLocaleString('en-US')}</button>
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
          </>}
          {dock !== 'list' && s && view && <>
            {dock === 'levels' && <LevelsPanel last={cut?.last ?? view.last} levels={zones.levels} gaps={zones.gaps} show={show} onShow={setShow} off={mode === 'compare'} />}
            {dock === 'rules' && <RulePanel s={s} rule={rule} onRule={setRule} result={result} />}
            {dock === 'practice' && <PracticePanel key={s.s} s={s.s} last={view.last} date={view.date} rows={rows} account={practice.account} onAccount={practice.set} onOpen={onOpen} />}
            {dock === 'alerts' && <AlertsPanel key={s.s} s={s.s} last={view.last} list={alerts.list} onAdd={alerts.add} onRemove={alerts.remove} onOpen={onOpen} />}
          </>}
        </div>
      </aside>
    </div>
  )
}

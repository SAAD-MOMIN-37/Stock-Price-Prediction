import { useCallback, useEffect, useMemo, useState } from 'react'
import Accuracy from './components/Accuracy'
import Heatmap from './components/Heatmap'
import HeroFan from './components/HeroFan'
import Market from './components/Market'
import Live from './components/Live'
import Palette, { type Action } from './components/Palette'
import Screener, { type Filters } from './components/Screener'
import Workspace from './components/Workspace'
import { loadMeta, loadOverview, loadReport, loadRows, newer, type Meta, type Overview, type Report, type Row } from './lib/data'
import { useAlerts } from './lib/alerts'
import { longDate, money, nyTime } from './lib/format'
import { usePractice } from './lib/practice'
import { useTheme } from './lib/theme'
import { href, useRoute } from './lib/route'
import { useWatchlist } from './lib/watchlist'

const REPO = 'https://github.com/SAAD-MOMIN-37/TrendLens'
const ARCH_NAMES: Record<string, string> = { gru: 'GRU', lstm: 'LSTM', tcn: 'Temporal convolution', transformer: 'Transformer' }
const SIZE: Record<string, string> = { small: 'small', large: 'large', medium: 'medium', wide: 'wide', xl: 'extra large' }
/** "lstm-large-slow" -> "LSTM, large, slower learning" */
const modelName = (k: string) => {
  const [arch, ...rest] = k.split('-')
  const bits = rest.map(r => r === 'slow' ? 'slower learning' : SIZE[r] ?? r)
  return [ARCH_NAMES[arch] ?? arch, ...bits].join(', ')
}
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="14" cy="14" r="10.5" className="logo-lens" />
      <path d="M8 18l4-4 3 3 5-6" className="logo-line" />
      <path d="M21.5 21.5L28 28" className="logo-handle" />
    </svg>
  )
}

export default function App() {
  const route = useRoute()
  const watch = useWatchlist()
  const [rows, setRows] = useState<Row[]>([])
  const [ov, setOv] = useState<Overview | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [meta, setMeta] = useState<Meta | null>(null)
  const { theme, flip } = useTheme()
  const alerts = useAlerts(rows), practice = usePractice()
  const [find, setFind] = useState(false)
  const [error, setError] = useState('')
  const [lastSym, setLastSym] = useState(() => localStorage.getItem('tl.last') ?? 'MSFT')
  const [seed, setSeed] = useState<{ n: number; f: Partial<Filters> }>({ n: 0, f: {} })
  const [scrolled, setScrolled] = useState(false)

  const load = useCallback(() => {
    loadRows().then(setRows).catch(() => setError('The market data did not load. Refresh the page to try again.'))
    loadOverview().then(setOv).catch(() => {})
    loadReport().then(setReport).catch(() => {})
    loadMeta().then(setMeta).catch(() => {})
  }, [])
  useEffect(load, [load])
  // The site is rebuilt during the day. An open page looks for new prices every five minutes.
  useEffect(() => {
    if (!meta) return
    const id = setInterval(() => { if (!document.hidden) newer(meta).then(yes => yes && load()).catch(() => {}) }, 300_000)
    return () => clearInterval(id)
  }, [meta, load])
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setFind(f => !f) } }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])
  useEffect(() => {
    if (route.page === 'chart') { setLastSym(route.symbol); localStorage.setItem('tl.last', route.symbol) }
    scrollTo({ top: 0 })
    document.title = route.page === 'chart' ? `${route.symbol} chart and 60-day range · TrendLens` : route.page === 'screener' ? 'Stock screener · TrendLens' : route.page === 'live' ? 'Live gold and crypto order book · TrendLens' : route.page === 'heatmap' ? 'Market heatmap · TrendLens' : 'TrendLens: US stock charts, screener and price ranges'
  }, [route.page, route.page === 'chart' ? route.symbol : ''])
  useEffect(() => {
    const on = () => setScrolled(scrollY > 8)
    addEventListener('scroll', on, { passive: true })
    return () => removeEventListener('scroll', on)
  }, [])

  const open = useCallback((s: string) => { location.hash = href({ page: 'chart', symbol: s }) }, [])
  const screen = (f: Partial<Filters>) => { setSeed(x => ({ n: x.n + 1, f })); location.hash = href({ page: 'screener' }) }
  const go = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    const el = document.getElementById(id)
    if (el) el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' })
    else { location.hash = '#/'; setTimeout(() => document.getElementById(id)?.scrollIntoView(), 50) }
  }
  const actions = useMemo<Action[]>(() => [
    { label: 'Markets', hint: 'Sectors, biggest moves and accuracy', run: () => { location.hash = '#/' } },
    { label: 'Heatmap', hint: 'Every big company at once', run: () => { location.hash = '#/heatmap' } },
    { label: 'Screener', hint: 'Filter stocks by price, trend and risk', run: () => { location.hash = '#/screener' } },
    { label: 'Live order book', hint: 'Gold, silver and crypto orders as they arrive', run: () => { location.hash = '#/live' } },
    { label: theme === 'paper' ? 'Dark theme' : 'Light theme', hint: 'Change the colours', run: flip },
  ], [theme, flip])
  const rang = alerts.list.filter(a => a.hit && !a.seen)
  const sel = report?.selection
  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <header className={`top${scrolled ? ' scrolled' : ''}`}>
        <div className="top-in">
          <a className="brand" href="#/"><Logo /><span>TrendLens</span></a>
          <nav className="top-nav" aria-label="Pages">
            <a href="#/" aria-current={route.page === 'home' ? 'page' : undefined}>Markets</a>
            <a href={href({ page: 'chart', symbol: lastSym })} aria-current={route.page === 'chart' ? 'page' : undefined}>Chart</a>
            <a href="#/heatmap" aria-current={route.page === 'heatmap' ? 'page' : undefined}>Heatmap</a>
            <a href="#/screener" aria-current={route.page === 'screener' ? 'page' : undefined}>Screener</a>
            <a href="#/live" aria-current={route.page === 'live' ? 'page' : undefined}>Live</a>
            <a href="#accuracy" onClick={go('accuracy')}>Accuracy</a>
          </nav>
          <button className="find" onClick={() => setFind(true)} aria-keyshortcuts="Control+K">
            <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="M12.700 12.700 17 17" /></svg>
            <span>Search</span><kbd>Ctrl K</kbd>
          </button>
          <button className="flip" onClick={flip} aria-label={theme === 'paper' ? 'Switch to the dark theme' : 'Switch to the light theme'}>
            <svg viewBox="0 0 20 20" aria-hidden="true">{theme === 'paper' ? <path d="M16.500 12A7 7 0 0 1 8 3.500 7 7 0 1 0 16.500 12z" /> : <><circle cx="10" cy="10" r="3.500" /><path d="M10 1.500v2.500M10 16v2.500M1.500 10H4M16 10h2.500M4 4l1.700 1.700M14.300 14.300 16 16M16 4l-1.700 1.700M5.700 14.300 4 16" /></>}</svg>
          </button>
          <a className="gh" href={REPO} target="_blank" rel="noreferrer">GitHub<span className="sr"> (opens in a new tab)</span></a>
        </div>
      </header>
      {find && <Palette rows={rows} actions={actions} onOpen={open} onClose={() => setFind(false)} />}
      <div className="rang" role="status">
        {rang.slice(0, 3).map(a => (
          <p key={a.id}><b>{a.s}</b> reached {money(a.p)}. It was {money(a.hit!.p)} at the last update.
            <button onClick={() => { alerts.see(a.id); open(a.s) }}>Open chart</button><button aria-label={`Dismiss the ${a.s} alert`} onClick={() => alerts.see(a.id)}>×</button></p>
        ))}
      </div>
      {error && <p className="error top-err" role="alert">{error}</p>}

      {route.page === 'chart' && <Workspace meta={meta} rows={rows} symbol={route.symbol} onOpen={open} watch={watch} theme={theme} alerts={alerts} practice={practice} />}
      {route.page === 'live' && <Live symbol={route.symbol} theme={theme} />}
      {route.page === 'screener' && (
        <main id="main">{rows.length ? <Screener key={seed.n} initial={seed.f} rows={rows} watch={watch} onOpen={open} /> : <p className="wait pad">Loading the screener…</p>}</main>
      )}
      {route.page === 'heatmap' && (
        <main id="main"><Heatmap rows={rows} meta={meta} watch={watch} onOpen={open} onSector={s => screen({ sectors: [s] })} /></main>
      )}
      {route.page === 'home' && (
        <main id="main">
          <section className="hero" aria-labelledby="hero-h">
            <div className="hero-text">
              <h1 id="hero-h">See how far a stock could move.</h1>
              <p>Free charts for {rows.length ? rows.length.toLocaleString('en-US') : 'thousands of'} US companies, with a likely price range for the next 60 trading days. We checked that range on months the model never saw, and we show you how it did.</p>
              <div className="hero-cta">
                <a className="btn" href={href({ page: 'chart', symbol: lastSym })}>Open the chart</a>
                <a className="btn ghost" href="#accuracy" onClick={go('accuracy')}>See how often it is right</a>
              </div>
              {meta && <p className="hero-when">{meta.intraday && meta.fetched_at ? <>Prices about 15 minutes delayed, last updated {nyTime(meta.fetched_at)} New York time.</> : <>Prices to the close on {longDate(meta.data_end)}.</>}</p>}
            </div>
            <HeroFan />
          </section>

          {ov && rows.length > 0 && <Market ov={ov} rows={rows} watch={watch.list} onOpen={open} onSector={s => screen({ sectors: [s] })} />}
          {report && <Accuracy r={report} />}

          <section className="method" id="method" aria-labelledby="m-h">
            <h2 id="m-h">How it works</h2>
            <p className="lede">New prices arrive, a group of neural networks reads them, and the site is rebuilt. No server, no account, no tracking.</p>
            <ol className="steps">
              <li>
                <h3>Prices all day, history from 2010</h3>
                <p>After every close a scheduled job downloads prices for every US-listed company through OpenBB, an open-source data platform, and rebuilds the site. S&amp;P 500 prices also refresh every 30 minutes during the day. Stocks under $1, or with less than $1 million traded on a typical day, are left out: a few trades can move them, so a range would say little.</p>
              </li>
              <li>
                <h3>One model reads every company</h3>
                <p>It looks at the last 60 days of moves for the stock next to the whole market, measured against how jumpy that stock usually is, and draws a low and a high for each of the next 60 trading days.</p>
              </li>
              <li>
                <h3>Tested before it is trusted</h3>
                <p>Networks of four kinds and several sizes were trained on{report?.train_forecasts ? ` ${(report.train_forecasts / 1e6).toFixed(1)} million examples from` : ''} the older years and compared on the following twelve months. The best few are averaged, and that average was tested once on the latest six months, which no model had seen.</p>
              </li>
            </ol>
            {sel && (() => {
              const ens = sel._ensemble
              const members = new Set(ens?.members ?? [report?.architecture])
              const rows = Object.entries(sel).filter(([k]) => k !== '_ensemble').sort((x, y) => x[1].val_loss - y[1].val_loss)
              return (
                <div className="acc-table">
                  <table>
                    <caption>
                      {rows.length} networks compared on the twelve comparison months (lower is better).
                      {ens && <> The site averages the {ens.members!.length} marked ones, which scored {ens.val_loss.toFixed(4)} together; the simple rule scored {ens.simple_rule?.toFixed(4)}.</>}
                    </caption>
                    <thead><tr><th scope="col">Network</th><th scope="col">Error</th><th scope="col">Size</th></tr></thead>
                    <tbody>
                      {rows.map(([k, v]) => (
                        <tr key={k} className={members.has(k) ? 'chosen' : undefined}>
                          <th scope="row">{modelName(k)}{members.has(k) && ' (used)'}</th>
                          <td>{v.val_loss.toFixed(4)}</td>
                          <td>{v.params ? v.params >= 1e6 ? `${(v.params / 1e6).toFixed(1)}M weights` : `${Math.round(v.params / 1000)}k weights` : '–'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            })()}
            <div className="method-foot">
              <p>Charts use Lightweight Charts, the open-source library from TradingView. Indicators are worked out in your browser with the same formulas as the API, so you can switch them on and off instantly.</p>
              <p className="credit">Prices from Yahoo Finance via OpenBB, for learning use. Company list from Nasdaq, S&amp;P 500 members from Wikipedia. Details in the <a href={`${REPO}/tree/main/docs`} target="_blank" rel="noreferrer">project docs</a>.</p>
            </div>
          </section>
        </main>
      )}

      <footer className="foot">
        <div className="foot-top">
          <div>
            <p className="brand"><Logo /><span>TrendLens</span></p>
            <p className="foot-tag">Charts, a screener and price ranges with an honest track record. The code is public.</p>
          </div>
          <div className="foot-cta"><a className="btn" href={href({ page: 'chart', symbol: lastSym })}>Open the chart</a></div>
        </div>
        <div className="foot-cols">
          <nav aria-label="Use it">
            <h3>Use it</h3>
            <a href="#/">Market overview</a>
            <a href={href({ page: 'chart', symbol: lastSym })}>Chart a company</a>
            <a href="#/heatmap">Market heatmap</a>
            <a href="#/screener">Screen stocks</a>
          </nav>
          <nav aria-label="Understand it">
            <h3>Understand it</h3>
            <a href="#accuracy" onClick={go('accuracy')}>How often it is right</a>
            <a href="#method" onClick={go('method')}>How it works</a>
            <a href={`${REPO}/blob/main/docs/MODEL.md`} target="_blank" rel="noreferrer">Model details ↗<span className="sr"> (opens in a new tab)</span></a>
          </nav>
          <nav aria-label="Project">
            <h3>Project</h3>
            <a href={REPO} target="_blank" rel="noreferrer">Source code ↗<span className="sr"> (opens in a new tab)</span></a>
            <a href={`${REPO}/blob/main/docs/API.md`} target="_blank" rel="noreferrer">API ↗<span className="sr"> (opens in a new tab)</span></a>
            <a href="https://github.com/SAAD-MOMIN-37" target="_blank" rel="noreferrer">Built by Saad Momin ↗<span className="sr"> (opens in a new tab)</span></a>
          </nav>
        </div>
        <div className="foot-note">
          <p>© {new Date().getFullYear()} Saad Momin. {meta && <>Data to {longDate(meta.data_end)}. </>}For learning only, not financial advice.</p>
          <button className="totop" onClick={() => scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' })}>Back to top</button>
        </div>
      </footer>
    </div>
  )
}

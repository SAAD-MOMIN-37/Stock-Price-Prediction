import { useCallback, useEffect, useMemo, useState } from 'react'
import Accuracy from './components/Accuracy'
import Chart from './components/Chart'
import CompanyList from './components/CompanyList'
import HeroFan from './components/HeroFan'
import SplitFlapText from './components/SplitFlapText'
import { loadCompanies, loadReport, loadSeries, tradingDaysAfter, type Company, type Report, type Series } from './lib/data'
import { longDate, money, pctChange } from './lib/format'

const REPO = 'https://github.com/SAAD-MOMIN-37/TrendLens'
const MAX = 60
const SECTIONS = [
  { id: 'forecast', label: 'Forecast' },
  { id: 'accuracy', label: 'Accuracy' },
  { id: 'method', label: 'How it works' },
] as const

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
  const [companies, setCompanies] = useState<Company[]>([])
  const [report, setReport] = useState<Report | null>(null)
  const [symbol, setSymbol] = useState(() => new URLSearchParams(location.hash.slice(1)).get('s') ?? 'MSFT')
  const [series, setSeries] = useState<Series | null>(null)
  const [horizon, setHorizon] = useState(30)
  const [mode, setMode] = useState<'ahead' | 'back'>('ahead')
  const [error, setError] = useState('')
  const [heroSeries, setHeroSeries] = useState<Series | null>(null)
  const [scrolled, setScrolled] = useState(false)
  const [inView, setInView] = useState('')

  useEffect(() => {
    loadCompanies().then(setCompanies).catch(() => setError('The company list did not load. Refresh the page to try again.'))
    loadReport().then(setReport).catch(() => {})
    loadSeries('MSFT').then(setHeroSeries).catch(() => {})
  }, [])
  useEffect(() => {
    setSeries(null); setError('')
    history.replaceState(null, '', `#s=${symbol}`)
    loadSeries(symbol).then(setSeries).catch(() => setError(`There is no forecast for ${symbol}. Pick a company from the list.`))
  }, [symbol])

  useEffect(() => {
    const onScroll = () => {
      setScrolled(scrollY > 8)
      const line = innerHeight * 0.4
      let cur = ''
      for (const s of SECTIONS) {
        const el = document.getElementById(s.id)
        if (el && el.getBoundingClientRect().top <= line) cur = s.id
      }
      if (innerHeight + scrollY >= document.body.scrollHeight - 4) cur = SECTIONS[SECTIONS.length - 1].id
      setInView(cur)
    }
    onScroll()
    addEventListener('scroll', onScroll, { passive: true })
    return () => removeEventListener('scroll', onScroll)
  }, [report])

  const go = useCallback((id: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    document.getElementById(id)?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' })
  }, [])

  const view = useMemo(() => {
    if (!series) return null
    const last = series.hist[series.hist.length - 1]
    const lastDate = series.dates[series.dates.length - 1]
    const i = horizon - 1
    return {
      last, lastDate, mid: series.mid[i], low: series.low[i], high: series.high[i],
      move: pctChange(last, series.mid[i]),
      future: tradingDaysAfter(lastDate, MAX), dates: series.dates.slice(-120), hist: series.hist.slice(-120),
    }
  }, [series, horizon])

  const back = useMemo(() => {
    if (!series?.bt || !report) return null
    const bt = series.bt
    const k = series.dates.indexOf(bt.origin)
    if (k < 0) return null
    const inside = bt.actual.filter((a, i) => a >= bt.low[i] && a <= bt.high[i]).length
    return { bt, inside, dates: series.dates.slice(Math.max(0, k - 119), k + 1), hist: series.hist.slice(Math.max(0, k - 119), k + 1), future: report.backtest_dates }
  }, [series, report])

  return (
    <div className="app">
      <a className="skip" href="#forecast">Skip to the forecast</a>
      <header className={`top${scrolled ? ' scrolled' : ''}`}>
        <div className="top-in">
          <a className="brand" href="#" onClick={e => { e.preventDefault(); scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' }) }}>
            <Logo /><span>TrendLens</span>
          </a>
          <nav className="top-nav" aria-label="Sections">
            {SECTIONS.map(s => (
              <a key={s.id} href={`#${s.id}`} onClick={go(s.id)} className={inView === s.id ? 'on' : undefined} aria-current={inView === s.id ? 'true' : undefined}>{s.label}</a>
            ))}
          </nav>
          <a className="gh" href={REPO} target="_blank" rel="noreferrer">GitHub<span className="sr"> (opens in a new tab)</span></a>
        </div>
      </header>

      <section className="hero" aria-labelledby="hero-h">
        <div className="hero-text">
        <h1 id="hero-h">Where could a stock be in 60 trading days?</h1>
        <p>
          TrendLens gives a likely price range for each of 501 S&amp;P 500 companies, not a single magic number, and shows you how often that range
          held on months the model never saw.
        </p>
        <div className="hero-cta">
          <a className="btn" href="#forecast" onClick={go('forecast')}>Pick a company</a>
          <a className="btn ghost" href="#accuracy" onClick={go('accuracy')}>See how often it is right</a>
        </div>
        </div>
        {heroSeries && <HeroFan s={heroSeries} />}
      </section>

      <section id="forecast" className="work" aria-label="Forecast">
        <div className="frame">
          <CompanyList companies={companies} selected={symbol} onSelect={setSymbol} />
          <main className="sheet">
            {error && <p className="error" role="alert">{error}</p>}
            {!series || !view ? <p className="wait">Loading the forecast…</p> : (
              <>
                <div className="title">
                  <h2>{series.n}</h2>
                  <p className="sub"><SplitFlapText key={series.s} text={series.s} padTo={4} charset="alpha" fontSize={22} tileColor="#17233E" textColor="#F8FBF6" tileRadius={3} gap={2} aria-label={`Ticker ${series.s}`} />{series.sector && <span>{series.sector}</span>}</p>
                </div>

                <div className="modes" role="tablist" aria-label="Chart view">
                  <button role="tab" aria-selected={mode === 'ahead'} onClick={() => setMode('ahead')}>Looking ahead</button>
                  <button role="tab" aria-selected={mode === 'back'} onClick={() => setMode('back')} disabled={!back}>Check it on the past</button>
                </div>

                {mode === 'ahead' || !back ? (
                  <>
                    <p className="reading" aria-live="polite">
                      Closed at <strong>{money(view.last)}</strong> on {longDate(view.lastDate)}. In {horizon} trading {horizon === 1 ? 'day' : 'days'} it will
                      most likely be between <strong>{money(view.low)}</strong> and <strong>{money(view.high)}</strong>
                      {Math.abs(view.move) < 0.05
                        ? <>, a swing of about ±{(((view.high - view.low) / 2 / view.last) * 100).toFixed(1)}%.</>
                        : <>. The middle guess is {money(view.mid)}, <span className={view.move >= 0 ? 'up' : 'down'}>{view.move >= 0 ? 'up' : 'down'} {Math.abs(view.move).toFixed(1)}%</span>.</>}
                    </p>
                    <Chart dates={view.dates} hist={view.hist} futureDates={view.future} mid={series.mid} low={series.low} high={series.high} horizon={horizon}
                      label={`Closing prices for the last ${view.hist.length} trading days, and a range of ${money(view.low)} to ${money(view.high)} after ${horizon} trading days`} />
                    <div className="ruler">
                      <label htmlFor="h">How far ahead: {horizon} trading {horizon === 1 ? 'day' : 'days'}</label>
                      <input id="h" type="range" min={1} max={MAX} value={horizon} onChange={e => setHorizon(+e.target.value)} />
                      <div className="marks" aria-hidden="true">{[1, 10, 20, 30, 40, 50, 60].map(m => <span key={m}>{m}</span>)}</div>
                    </div>
                    <p className="legend"><span className="k-ink" /> Real closing price <span className="k-pencil" /> Middle line <span className="k-band" /> Likely range (8 in 10)</p>
                  </>
                ) : (
                  <>
                    <p className="reading" aria-live="polite">
                      On {longDate(back.bt.origin)} a copy of the model that had seen nothing later made this forecast. The real price stayed inside
                      its range on <strong>{back.inside} of 60</strong> trading days.
                    </p>
                    <Chart dates={back.dates} hist={back.hist} futureDates={back.future} mid={back.bt.mid} low={back.bt.low} high={back.bt.high} horizon={MAX}
                      actual={back.bt.actual} splitLabel="Forecast made"
                      label={`Forecast made on ${longDate(back.bt.origin)} next to the real price; the real price stayed inside the range on ${back.inside} of 60 days`} />
                    <p className="legend"><span className="k-ink" /> Real closing price <span className="k-pencil" /> Middle line <span className="k-band" /> Likely range <span className="k-actual" /> What really happened</p>
                  </>
                )}
                <p className="note">The data stops on {longDate(view.lastDate)}, so these are forecasts for early 2017, not for today. A learning project, not financial advice.</p>
              </>
            )}
          </main>
        </div>
      </section>

      {report && <Accuracy r={report} />}

      <section className="method" id="method" aria-labelledby="m-h">
        <h2 id="m-h">How it works</h2>
        <p className="lede">One small neural network learned from seven years of daily prices for every company at once.</p>
        <ol className="steps">
          <li>
            <h3>It reads the last 60 days</h3>
            <p>For the chosen company it looks at how much the price moved each day, next to how the whole market moved. Moves are measured relative to how jumpy the stock usually is, so a calm utility and a volatile chip maker are read the same way.</p>
          </li>
          <li>
            <h3>It draws a range for every day ahead</h3>
            <p>For each of the next 60 trading days it gives a low and a high. The real price should land between them about 8 times in 10. The range is wider for jumpy stocks and in nervous markets.</p>
          </li>
          <li>
            <h3>It was checked on months it never saw</h3>
            <p>It learned from 2010 to 2015, was tuned on early 2016, and was then tested once on July to December 2016, next to a simple rule. Only after that test was it retrained on everything for the forecasts above.</p>
          </li>
        </ol>
        <div className="method-foot">
          <p>Prices are corrected for stock splits, so Apple’s 7-for-1 split in 2014 no longer looks like a crash. Every forecast was made once and saved with the site, which is why it opens instantly and needs no server.</p>
          <p className="credit">Data: daily S&amp;P 500 prices from the public NYSE dataset on Kaggle, 2010 to 2016. Details in the <a href={`${REPO}/tree/main/docs`} target="_blank" rel="noreferrer">project docs</a>.</p>
        </div>
      </section>

      <footer className="foot">
        <div className="foot-top">
          <div>
            <p className="brand"><Logo /><span>TrendLens</span></p>
            <p className="foot-tag">Price ranges with an honest track record. The code is public.</p>
          </div>
          <div className="foot-cta">
            <a className="btn" href="#forecast" onClick={go('forecast')}>Pick a company</a>
          </div>
        </div>
        <div className="foot-cols">
          <nav aria-label="Use it">
            <h3>Use it</h3>
            <a href="#forecast" onClick={go('forecast')}>Forecast a company</a>
            <a href="#forecast" onClick={e => { setMode('back'); go('forecast')(e) }}>Check it on the past</a>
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
            <a href={`${REPO}/tree/main/docs`} target="_blank" rel="noreferrer">Documentation ↗<span className="sr"> (opens in a new tab)</span></a>
            <a href="https://github.com/SAAD-MOMIN-37" target="_blank" rel="noreferrer">Built by Saad Momin ↗<span className="sr"> (opens in a new tab)</span></a>
          </nav>
        </div>
        <div className="foot-note">
          <p>© {new Date().getFullYear()} Saad Momin. For learning only, not financial advice.</p>
          <button className="totop" onClick={() => scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' })}>Back to top</button>
        </div>
      </footer>
    </div>
  )
}

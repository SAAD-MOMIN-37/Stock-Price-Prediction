import { useEffect, useMemo, useState } from 'react'
import Chart from './components/Chart'
import CompanyList from './components/CompanyList'
import SplitFlapText from './components/SplitFlapText'
import { loadCompanies, loadSeries, tradingDaysAfter, type Company, type Series } from './lib/data'
import { longDate, money, pctChange } from './lib/format'

const REPO = 'https://github.com/SAAD-MOMIN-37/Stock-Price-Prediction'
const MAX = 60

export default function App() {
  const [companies, setCompanies] = useState<Company[]>([])
  const [symbol, setSymbol] = useState(() => new URLSearchParams(location.hash.slice(1)).get('s') ?? 'MSFT')
  const [series, setSeries] = useState<Series | null>(null)
  const [horizon, setHorizon] = useState(30)
  const [error, setError] = useState('')

  useEffect(() => { loadCompanies().then(setCompanies).catch(() => setError('The company list did not load. Refresh the page to try again.')) }, [])
  useEffect(() => {
    setSeries(null); setError('')
    history.replaceState(null, '', `#s=${symbol}`)
    loadSeries(symbol).then(setSeries).catch(() => setError(`There is no forecast for ${symbol}. Pick a company from the list.`))
  }, [symbol])

  const view = useMemo(() => {
    if (!series) return null
    const last = series.hist[series.hist.length - 1]
    const end = series.pred[horizon - 1]
    const lastDate = series.dates[series.dates.length - 1]
    return { last, end, lastDate, move: pctChange(last, end), future: tradingDaysAfter(lastDate, MAX), dates: series.dates.slice(-120), hist: series.hist.slice(-120) }
  }, [series, horizon])

  return (
    <div className="app">
      <header className="top">
        <span className="mark">Close<span aria-hidden="true">/</span>Forecast</span>
        <nav aria-label="Site"><a href="#method">Method</a><a href={REPO} target="_blank" rel="noreferrer">Code on GitHub</a></nav>
      </header>
      <div className="frame">
        <CompanyList companies={companies} selected={symbol} onSelect={setSymbol} />
        <main className="sheet">
          {error && <p className="error" role="alert">{error}</p>}
          {!series || !view ? <p className="wait">Loading the forecast…</p> : (
            <>
              <div className="title">
                <h1>{series.n}</h1>
                <p className="sub"><SplitFlapText key={series.s} text={series.s} padTo={4} charset="alpha" fontSize={22} tileColor="#17233E" textColor="#F8FBF6" tileRadius={3} gap={2} aria-label={`Ticker ${series.s}`} />{series.sector && <span>{series.sector}</span>}</p>
              </div>
              <p className="reading" aria-live="polite">
                Closed at <strong>{money(view.last)}</strong> on {longDate(view.lastDate)}. In {horizon} trading {horizon === 1 ? 'day' : 'days'} the
                model expects <strong>{money(view.end)}</strong>,{' '}
                <span className={view.move >= 0 ? 'up' : 'down'}>{view.move >= 0 ? 'up' : 'down'} {Math.abs(view.move).toFixed(1)}%</span>.
              </p>
              <Chart dates={view.dates} hist={view.hist} pred={series.pred} futureDates={view.future} horizon={horizon} />
              <div className="ruler">
                <label htmlFor="h">Forecast horizon: {horizon} trading {horizon === 1 ? 'day' : 'days'}</label>
                <input id="h" type="range" min={1} max={MAX} value={horizon} onChange={e => setHorizon(+e.target.value)} />
                <div className="marks" aria-hidden="true">{[1, 10, 20, 30, 40, 50, 60].map(m => <span key={m}>{m}</span>)}</div>
              </div>
              <p className="note">The data stops on {longDate(view.lastDate)}, so these are forecasts for early 2017, not for today. A learning project, not financial advice.</p>
            </>
          )}
        </main>
      </div>
      <section className="method" id="method">
        <h2>Method</h2>
        <p>Daily closing prices for 501 S&amp;P 500 companies from the NYSE dataset, 2010 to 2016, each scaled to 0–1 with its own min–max scaler. A stacked GRU and LSTM network reads the last ten scaled closes and predicts the next one; that prediction is fed back in to reach further days, so error grows with distance.</p>
        <p>The prices are not adjusted for stock splits, so companies that split during those years, such as Apple in 2014, can show unrealistic jumps. Every forecast on this page was produced once by the trained model and saved with the site, which is why it loads without a server.</p>
      </section>
      <footer className="foot">Built by <a href="https://github.com/SAAD-MOMIN-37" target="_blank" rel="noreferrer">Saad Momin</a></footer>
    </div>
  )
}

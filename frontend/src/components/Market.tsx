import type { Overview, Row } from '../lib/data'
import { longDate, money, pct, tone } from '../lib/format'

/** Tile colour from the sector's median one-day move: green up, red down, paler when the move is small. */
function heat(v: number) {
  const a = Math.min(Math.abs(v) / 0.02, 1)
  return v >= 0 ? `rgba(28,117,70,${0.1 + a * 0.6})` : `rgba(176,42,34,${0.1 + a * 0.6})`
}

function List({ title, rows, value, onOpen }: { title: string; rows: Row[]; value: (r: Row) => React.ReactNode; onOpen: (s: string) => void }) {
  return (
    <div className="mk-list">
      <h3>{title}</h3>
      <ol>
        {rows.map(r => (
          <li key={r.s}>
            <a href={`#/chart/${r.s}`} onClick={e => { e.preventDefault(); onOpen(r.s) }}>
              <b>{r.s}</b><span>{r.n}</span>
            </a>
            {value(r)}
          </li>
        ))}
      </ol>
    </div>
  )
}

interface Props { ov: Overview; rows: Row[]; watch: string[]; onOpen: (s: string) => void; onSector: (s: string) => void }

export default function Market({ ov, rows, watch, onOpen, onSector }: Props) {
  // Tiny companies jump the most every day, so the lists keep to companies worth over $2 billion.
  const large = rows.some(r => r.cap) ? rows.filter(r => (r.cap ?? 0) >= 2000) : rows
  const today = large.filter(r => r.r1d != null)
  const byMove = [...today].sort((a, b) => b.r1d! - a.r1d!)
  const byRisk = [...large].sort((a, b) => a.sw - b.sw)
  const total = ov.advancers + ov.decliners || 1
  const mine = rows.filter(r => watch.includes(r.s))
  const big = [...ov.sectors].sort((a, b) => b.companies - a.companies)

  return (
    <section className="mk" id="market" aria-labelledby="mk-h">
      <div className="mk-top">
        <div>
          <h2 id="mk-h">The market on {longDate(ov.date)}</h2>
          <p className="lede">{rows.length.toLocaleString('en-US')} US-listed companies, grouped by sector. Pick a sector to screen it, or a company to chart it. <a href="#/heatmap">See them on the heatmap</a>.</p>
        </div>
        <div className="breadth" aria-label={`${ov.advancers} companies rose and ${ov.decliners} fell`}>
          <div className="breadth-bar"><span style={{ width: `${(ov.advancers / total) * 100}%` }} /></div>
          <p><b className="up">{ov.advancers} rose</b><b className="down">{ov.decliners} fell</b></p>
        </div>
      </div>

      <ul className="heat" aria-label="Sectors by one-day move">
        {big.map(t => (
          <li key={t.sector} style={{ background: heat(t.r1d), flexGrow: t.companies }}>
            <button onClick={() => onSector(t.sector)} aria-label={`${t.sector}: median ${pct(t.r1d, 2)} today, ${t.companies} companies. Open in the screener`}>
              <span className="h-name">{t.sector}</span>
              <span className="h-move">{pct(t.r1d, 2)}</span>
              <span className="h-sub">{t.companies} companies · likely 30-day swing ±{(t.swing30 * 100).toFixed(1)}%</span>
              <span className="h-lead">Led by {t.leaders.join(', ')}</span>
            </button>
          </li>
        ))}
      </ul>

      <p className="mk-note">Companies worth over $2 billion:</p>
      <div className="mk-grid">
        <List title="Biggest rises" rows={byMove.slice(0, 5)} onOpen={onOpen} value={r => <span className="up">{pct(r.r1d, 2)}</span>} />
        <List title="Biggest falls" rows={byMove.slice(-5).reverse()} onOpen={onOpen} value={r => <span className="down">{pct(r.r1d, 2)}</span>} />
        <List title="Calmest, by the model" rows={byRisk.slice(0, 5)} onOpen={onOpen} value={r => <span>±{(r.sw * 100).toFixed(1)}%</span>} />
        <List title="Most volatile, by the model" rows={byRisk.slice(-5).reverse()} onOpen={onOpen} value={r => <span>±{(r.sw * 100).toFixed(1)}%</span>} />
      </div>

      {mine.length > 0 && (
        <div className="mk-watch">
          <h3>Your watchlist</h3>
          <ul>
            {mine.map(r => (
              <li key={r.s}>
                <a href={`#/chart/${r.s}`} onClick={e => { e.preventDefault(); onOpen(r.s) }}>
                  <b>{r.s}</b><span>{money(r.last)}</span><span className={tone(r.r1d)}>{pct(r.r1d, 2)}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

import { useMemo, useState } from 'react'
import type { Row, Series } from '../lib/data'
import type { Gap, Level } from '../lib/levels'
import { RULES, COST, type Result, type RuleKey } from '../lib/rules'
import { STAKE, blank, place, problem, type Account } from '../lib/practice'
import type { Alert } from '../lib/alerts'
import { money, pct, shortDate, tone } from '../lib/format'
import { dayAndClock } from '../lib/minutes'

const when = (t: string | number) => typeof t === 'number' ? dayAndClock(t) : shortDate(t)
const signed = (v: number) => `${v >= 0 ? '+' : '−'}${money(Math.abs(v))}`

export function LevelsPanel({ last, levels, gaps, show, onShow, off }: {
  last: number; levels: Level[]; gaps: Gap[]; show: { levels: boolean; gaps: boolean }; onShow: (v: { levels: boolean; gaps: boolean }) => void; off: boolean
}) {
  if (off) return <p className="dk-empty">Levels are for one company at a time. Leave the comparison to see them.</p>
  const above = levels.filter(l => l.price > last), below = levels.filter(l => l.price <= last)
  const item = (l: Level) => (
    <li key={l.price}><b>{money(l.price)}</b><span>{l.touches} turns, last {when(l.last)}</span><em>{pct(l.price / last - 1)}</em></li>
  )
  return (
    <>
      <label className="dk-switch"><input type="checkbox" checked={show.levels} onChange={e => onShow({ ...show, levels: e.target.checked })} />Draw levels on the chart</label>
      <p className="dk-help">Prices where this stock turned around at least twice in the candles on screen. Change the range and they are found again.</p>
      <ul className="dk-levels">
        {above.map(item)}
        <li className="now"><b>{money(last)}</b><span>price now</span></li>
        {below.map(item)}
      </ul>
      {!levels.length && <p className="dk-empty">No price was turned at twice in this range. Try a longer one.</p>}
      <label className="dk-switch"><input type="checkbox" checked={show.gaps} onChange={e => onShow({ ...show, gaps: e.target.checked })} />Draw price gaps</label>
      <p className="dk-help">Prices the stock jumped across and has not fully traded back through. Some traders call them fair value gaps.</p>
      {gaps.length ? (
        <ul className="dk-levels gaps">
          {gaps.map(g => <li key={`${g.from}${g.low}`}><b>{money(g.low)} – {money(g.high)}</b><span>{g.up ? 'jump up' : 'drop'}, {when(g.from)}</span></li>)}
        </ul>
      ) : <p className="dk-empty">There are no open gaps in this range.</p>}
      <p className="dk-help">Both describe the past. They have not been tested as signals.</p>
    </>
  )
}

function Curve({ r }: { r: Result }) {
  const W = 300, H = 110, all = [...r.curve, ...r.holdCurve], lo = Math.min(...all), hi = Math.max(...all)
  const path = (xs: number[]) => xs.map((v, i) => `${i ? 'L' : 'M'}${(i / (xs.length - 1) * W).toFixed(1)} ${(4 + (1 - (v - lo) / (hi - lo || 1)) * (H - 8)).toFixed(1)}`).join('')
  return (
    <svg className="dk-curve" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`The rule ended at ${pct(r.rule)}, holding ended at ${pct(r.hold)}`}>
      <path d={path(r.holdCurve)} className="hold" /><path d={path(r.curve)} className="rule" />
    </svg>
  )
}

export function RulePanel({ s, rule, onRule, result }: { s: Series; rule: RuleKey | null; onRule: (r: RuleKey | null) => void; result: Result | null }) {
  const chosen = RULES.find(r => r.k === rule)
  return (
    <>
      <p className="dk-help">Pick a rule to see how it would have done on {s.s}, next to simply owning the stock.</p>
      <div className="dk-rules" role="group" aria-label="Rules">
        {RULES.map(r => <button key={r.k} aria-pressed={rule === r.k} onClick={() => onRule(rule === r.k ? null : r.k)}>{r.label}</button>)}
      </div>
      {chosen && <p className="dk-how">{chosen.how}</p>}
      {chosen && !result && <p className="dk-empty">{s.s} has too little price history to test a rule on.</p>}
      {chosen && result && (
        <>
          <table className="dk-tbl">
            <thead><tr><td /><th scope="col"><i className="rule" />The rule</th><th scope="col"><i className="hold" />Just owning it</th></tr></thead>
            <tbody>
              <tr><th scope="row">Return</th><td className={tone(result.rule)}>{pct(result.rule)}</td><td className={tone(result.hold)}>{pct(result.hold)}</td></tr>
              <tr><th scope="row">Biggest fall</th><td>{pct(result.dropRule)}</td><td>{pct(result.dropHold)}</td></tr>
              <tr><th scope="row">Time invested</th><td>{pct(result.invested, 0, false)}</td><td>100%</td></tr>
            </tbody>
          </table>
          <Curve r={result} />
          <p className="dk-verdict">{result.trades.length === 0 ? 'The rule never bought in this period.'
            : <>{result.trades.length} {result.trades.length === 1 ? 'trade' : 'trades'}, {result.wins} at a profit. {result.rule > result.hold ? 'The rule did better than owning the stock' : 'Owning the stock did better'} by {(Math.abs(result.rule - result.hold) * 100).toFixed(1)} points.</>}</p>
          {result.trades.length > 0 && (
            <ul className="dk-trades">
              {[...result.trades].reverse().slice(0, 8).map(d => <li key={d.in}><span>{shortDate(d.in)} to {d.out ? shortDate(d.out) : 'now'}</span><em className={tone(d.gain)}>{pct(d.gain)}</em></li>)}
            </ul>
          )}
          <p className="dk-help">{shortDate(result.start)} to {shortDate(result.end)}, {result.days} trading days. Trades happen at the next open and cost {COST * 100}% each way. One stock over about a year proves little: a rule that won here can easily lose next.</p>
        </>
      )}
    </>
  )
}

export function PracticePanel({ s, last, date, rows, account, onAccount, onOpen }: {
  s: string; last: number; date: string; rows: Row[]; account: Account; onAccount: (a: Account) => void; onOpen: (s: string) => void
}) {
  const [n, setN] = useState('10')
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null)
  const [sure, setSure] = useState(false)
  const price = useMemo(() => new Map(rows.map(r => [r.s, r.last])), [rows])
  const held = Object.entries(account.held).map(([k, h]) => ({ k, ...h, now: price.get(k) ?? h.cost }))
  const worth = account.cash + held.reduce((a, h) => a + h.n * h.now, 0)
  const count = Number(n)
  const send = (side: 'buy' | 'sell') => {
    const why = problem(account, side, s, count, last)
    if (why) { setNote({ bad: true, text: why }); return }
    onAccount(place(account, side, s, count, last, date))
    setNote({ bad: false, text: `${side === 'buy' ? 'Bought' : 'Sold'} ${count.toLocaleString('en-US')} ${s} at ${money(last)}.` })
  }
  return (
    <>
      <p className="dk-help">Pretend money, real prices. Nothing here is a real order, and it is saved only in this browser.</p>
      <dl className="dk-acct">
        <div><dt>Account value</dt><dd>{money(worth)}</dd></div>
        <div><dt>Since you started</dt><dd className={tone(worth - STAKE)}>{signed(worth - STAKE)}</dd></div>
        <div><dt>Cash</dt><dd>{money(account.cash)}</dd></div>
      </dl>
      <form className="dk-order" onSubmit={e => e.preventDefault()}>
        <label htmlFor="pt-n">Shares of {s}</label>
        <input id="pt-n" inputMode="numeric" value={n} onChange={e => { setN(e.target.value.replace(/[^\d]/g, '')); setNote(null) }} />
        <p>{count > 0 ? `${money(count * last)} at ${money(last)} each` : `${money(last)} each`}</p>
        <button type="button" className="buy" onClick={() => send('buy')}>Buy</button>
        <button type="button" className="sell" onClick={() => send('sell')}>Sell</button>
      </form>
      <p className={`dk-note${note?.bad ? ' bad' : ''}`} role="status">{note?.text}</p>
      <h3>You own</h3>
      {held.length ? (
        <ul className="dk-held">
          {held.map(h => (
            <li key={h.k}><button onClick={() => onOpen(h.k)}><b>{h.k}</b><span>{h.n.toLocaleString('en-US')} at {money(h.cost)}</span><em className={tone(h.now - h.cost)}>{signed((h.now - h.cost) * h.n)}</em></button></li>
          ))}
        </ul>
      ) : <p className="dk-empty">Nothing yet. Buy a few shares to start.</p>}
      {account.log.length > 0 && (
        <>
          <h3>Journal</h3>
          <ul className="dk-trades">
            {account.log.slice(0, 12).map(o => <li key={o.id}><span>{shortDate(o.at.slice(0, 10))}: {o.side === 'buy' ? 'bought' : 'sold'} {o.n.toLocaleString('en-US')} {o.s} at {money(o.p)}</span>{o.gain != null && <em className={tone(o.gain)}>{signed(o.gain)}</em>}</li>)}
          </ul>
          {sure ? <p className="dk-sure">Clear every trade and go back to {money(STAKE)}? <button onClick={() => { onAccount(blank()); setSure(false); setNote(null) }}>Start again</button> <button onClick={() => setSure(false)}>Keep it</button></p>
            : <button className="link" onClick={() => setSure(true)}>Start again</button>}
        </>
      )}
      <p className="dk-help">Orders fill at the last price on this site, which can be 15 minutes or a day old. There are no fees, and splits and dividends are not applied.</p>
    </>
  )
}

export function AlertsPanel({ s, last, list, onAdd, onRemove, onOpen }: {
  s: string; last: number; list: Alert[]; onAdd: (s: string, p: number, last: number) => void; onRemove: (id: number) => void; onOpen: (s: string) => void
}) {
  const [v, setV] = useState('')
  const p = Number(v), ok = v !== '' && Number.isFinite(p) && p > 0 && p !== last
  return (
    <>
      <p className="dk-help">Get a note on this page when a price is reached. {s} is at {money(last)}.</p>
      <form className="dk-alert" onSubmit={e => { e.preventDefault(); if (ok) { onAdd(s, p, last); setV('') } }}>
        <label htmlFor="al-p">Tell me when {s} reaches</label>
        <input id="al-p" inputMode="decimal" placeholder={(last * 1.05).toFixed(2)} value={v} onChange={e => setV(e.target.value.replace(/[^\d.]/g, ''))} />
        <button className="btn" disabled={!ok}>Add alert</button>
      </form>
      {list.length ? (
        <ul className="dk-held">
          {[...list].reverse().map(a => (
            <li key={a.id}>
              <button onClick={() => onOpen(a.s)}><b>{a.s}</b><span>{a.hit ? `reached ${money(a.p)} by ${shortDate(a.hit.date)}` : `${a.dir === 'above' ? 'rises to' : 'falls to'} ${money(a.p)}`}</span></button>
              <button className="x" aria-label={`Remove the ${a.s} alert at ${money(a.p)}`} onClick={() => onRemove(a.id)}>×</button>
            </li>
          ))}
        </ul>
      ) : <p className="dk-empty">No alerts yet.</p>}
      <p className="dk-help">Alerts are checked only while TrendLens is open, each time new prices arrive. A price touched and left between two updates can be missed.</p>
    </>
  )
}

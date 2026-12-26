import { useEffect, useMemo, useRef, useState } from 'react'
import { Feed, MARKETS, type State } from '../lib/live'
import { INKS, type Theme } from '../lib/theme'

const SPANS = [[2, '2 min'], [10, '10 min'], [30, '30 min']] as const
const AXIS = 74, SIDE = 92, FOOT = 74, TIME = 22
const clock = (t: number, s = true) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(s ? { second: '2-digit' } : {}) })
const amount = (q: number) => q >= 1e6 ? `${(q / 1e6).toFixed(1)}M` : q >= 1e4 ? `${(q / 1e3).toFixed(0)}K` : q >= 1e3 ? `${(q / 1e3).toFixed(1)}K` : q >= 10 ? q.toFixed(0) : q.toFixed(2)
const usd = (v: number) => v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}K` : `$${v.toFixed(0)}`
/** Empty paper to full ink, light orders first. Three stops per theme. */
const HEAT = { paper: [[248, 251, 246], [232, 184, 92], [122, 38, 12]], blueprint: [[18, 40, 74], [196, 128, 48], [255, 240, 178]] } as const

function heat(theme: Theme, v: number): [number, number, number] {
  const [a, b, c] = HEAT[theme], [x, y, k] = v < 0.5 ? [a, b, v * 2] : [b, c, v * 2 - 1]
  return [0, 1, 2].map(i => x[i] + (y[i] - x[i]) * k) as [number, number, number]
}

export default function Live({ symbol, theme }: { symbol: string; theme: Theme }) {
  const m = MARKETS.find(x => x.s === symbol) ?? MARKETS[0]
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null)
  const feed = useRef<Feed | null>(null), mouse = useRef<{ x: number; y: number } | null>(null), centre = useRef(0)
  const [state, setState] = useState<State>('connecting')
  const [span, setSpan] = useState(2)
  const [big, setBig] = useState(true)
  const [near, setNear] = useState(false)
  const [now, setNow] = useState<{ bid: number; ask: number; buy: number; sell: number; walls: { p: number; q: number }[]; deals: { t: number; p: number; q: number; buy: boolean }[]; for: number } | null>(null)
  const digits = m.s === 'BTCUSDT' ? 1 : 2
  const price = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })

  useEffect(() => {
    setState('connecting'); setNow(null); centre.current = 0
    const f = new Feed(m.s, setState)
    feed.current = f
    return () => { f.close(); feed.current = null }
  }, [m.s])

  // The figures beside the chart, twice a second.
  useEffect(() => {
    const id = setInterval(() => {
      const f = feed.current, last = f?.cols[f.cols.length - 1]
      if (!f || !last) return
      const from = Date.now() - 60_000, recent = f.deals.filter(d => d.t >= from)
      const sum = (buy: boolean) => recent.reduce((a, d) => a + (d.buy === buy ? d.q : 0), 0)
      const walls = [...last.size].map((q, i) => ({ q, p: (last.from + i) * f.step })).sort((a, b) => b.q - a.q).slice(0, 6).sort((a, b) => b.p - a.p)
      const deals = [...f.deals].sort((a, b) => b.q - a.q).slice(0, 8).sort((a, b) => b.t - a.t)
      setNow({ ...f.book.best(), buy: sum(true), sell: sum(false), walls, deals, for: (Date.now() - f.since) / 1000 })
    }, 500)
    return () => clearInterval(id)
  }, [m.s])

  useEffect(() => {
    const cv = canvas.current!, el = box.current!, g = cv.getContext('2d')!, C = INKS[theme], cell = document.createElement('canvas'), cg = cell.getContext('2d')!
    let raf = 0, last = 0
    const paint = (at: number) => {
      raf = requestAnimationFrame(paint)
      if (at - last < 120) return
      last = at
      const W = el.clientWidth, H = el.clientHeight, k = devicePixelRatio || 1, f = feed.current
      if (cv.width !== Math.round(W * k) || cv.height !== Math.round(H * k)) { cv.width = Math.round(W * k); cv.height = Math.round(H * k) }
      g.setTransform(k, 0, 0, k, 0, 0); g.fillStyle = C.sheet; g.fillRect(0, 0, W, H)
      const newest = f?.cols[f.cols.length - 1]
      if (!f || !newest) return
      const small = W < 560, side = small ? 0 : SIDE, w = W - AXIS - side, h = H - FOOT - TIME, end = Date.now(), start = end - span * 60_000
      const x = (t: number) => (t - start) / (end - start) * w
      const half = (f.book.high - f.book.low) / 2 * (near ? 0.3 : 0.92)
      if (!centre.current || Math.abs(newest.mid - centre.current) > half * 0.45) centre.current = newest.mid
      const top = centre.current + half, bottom = centre.current - half, y = (p: number) => (top - p) / (top - bottom) * h, price4 = (v: number) => top - v / h * (top - bottom)
      const lo = Math.floor(bottom / f.step), n = Math.ceil(top / f.step) - lo, cols = f.cols.filter(c => c.t >= start - 1000)

      // One pixel for each second and price step, then stretched. The strongest 1% share the top colour, so a single
      // huge order does not wash out the rest.
      const seen: number[] = []
      for (let i = 0; i < cols.length; i += Math.ceil(cols.length / 40)) for (let j = 0; j < n; j++) { const v = cols[i].size[lo + j - cols[i].from]; if (v > 0) seen.push(v) }
      seen.sort((a, b) => a - b)
      const max = seen[Math.floor(seen.length * 0.985)] || 1, secs = span * 60
      if (cell.width !== secs || cell.height !== n) { cell.width = secs; cell.height = n }
      const img = cg.createImageData(secs, n)
      const put = (sx: number, c: typeof newest) => {
        for (let j = 0; j < n; j++) {
          const v = c.size[lo + j - c.from], o = ((n - 1 - j) * secs + sx) * 4
          if (v === undefined) continue
          const [r, gr, b] = heat(theme, Math.min(v / max, 1) ** 1.5)
          img.data[o] = r; img.data[o + 1] = gr; img.data[o + 2] = b; img.data[o + 3] = 255
        }
      }
      for (let i = 0; i < cols.length; i++) {
        const a = Math.floor((cols[i].t - start) / 1000), next = i + 1 < cols.length ? cols[i + 1].t : end, b = next - cols[i].t < 3500 ? Math.floor((next - start) / 1000) : a + 1
        for (let s = Math.max(a, 0); s < Math.min(Math.max(b, a + 1), secs); s++) put(s, cols[i])
      }
      cg.putImageData(img, 0, 0)
      g.save(); g.beginPath(); g.rect(0, 0, w, h); g.clip(); g.imageSmoothingEnabled = false
      g.drawImage(cell, 0, y((lo + n) * f.step), w, y(lo * f.step) - y((lo + n) * f.step))

      // Before the page was opened there is only the price to show.
      const began = cols[0]?.t ?? end
      g.fillStyle = C.axis
      for (const b of f.past) if (b.t + 60_000 > start && b.t < began) { const a = x(b.t) + 1, z = Math.min(x(b.t + 60_000), x(began)) - 1; g.fillRect(a, y(b.h), Math.max(z - a, 1), Math.max(y(b.l) - y(b.h), 1.5)) }
      g.strokeStyle = C.ink; g.lineWidth = 1.8; g.lineJoin = 'round'; g.beginPath()
      cols.forEach((c, i) => { const gap = i && c.t - cols[i - 1].t > 3500; if (i && !gap) g.lineTo(x(c.t), y(c.mid)); else g.moveTo(x(c.t), y(c.mid)) })
      g.stroke()
      if (big) {
        // Trades in the same second, price step and direction are one circle. Its area is the amount traded.
        const spots = new Map<string, { t: number; p: number; q: number; buy: boolean }>()
        const every = Math.max(1000, span * 60_000 / 180)
        for (const d of f.deals) if (d.t >= start) {
          const key = `${Math.floor(d.t / every)}|${Math.floor(d.p / f.step)}|${d.buy}`, s = spots.get(key)
          if (s) s.q += d.q
          else spots.set(key, { ...d })
        }
        const list = [...spots.values()].sort((a, b) => b.q - a.q).slice(0, 45), most = list[0]?.q || 1
        for (const s of list) {
          const r = 2.5 + 15 * Math.sqrt(s.q / most)
          g.beginPath(); g.arc(x(s.t), y(s.p), r, 0, 7); g.globalAlpha = 0.55; g.fillStyle = s.buy ? C.up : C.down; g.fill()
          g.globalAlpha = 1; g.strokeStyle = C.sheet; g.lineWidth = 1; g.stroke()
        }
      }
      g.restore()

      // Orders waiting right now
      g.font = "500 12px 'Archivo Variable', system-ui, sans-serif"; g.textBaseline = 'middle'
      if (side) {
        let most = 0
        for (let j = 0; j < n; j++) most = Math.max(most, newest.size[lo + j - newest.from] || 0)
        for (let j = 0; j < n; j++) {
          const v = newest.size[lo + j - newest.from] || 0, p = (lo + j) * f.step, yy = y(p + f.step), hh = Math.max(y(p) - yy - 0.6, 0.8)
          if (yy + hh < 0 || yy > h) continue
          g.fillStyle = p + f.step / 2 >= newest.mid ? C.downMid : C.upMid; g.fillRect(w + 6, yy, v / most * (side - 12), hh)
        }
      }
      // Price axis
      g.strokeStyle = C.axis; g.lineWidth = 1; g.beginPath(); g.moveTo(w + 0.5, 0); g.lineTo(w + 0.5, H - TIME); g.moveTo(0, h + 0.5); g.lineTo(W, h + 0.5); g.stroke()
      const ticks = [1, 2, 5].flatMap(a => [0.01, 0.1, 1, 10, 100, 1000].map(b => a * b)).sort((a, b) => a - b).find(s => (top - bottom) / s <= h / 44) ?? 1000
      g.fillStyle = C.text; g.textAlign = 'left'
      for (let p = Math.ceil(bottom / ticks) * ticks; p < top; p += ticks) if (y(p) > 8 && y(p) < h - 8) g.fillText(price(p), w + side + 8, y(p))
      g.fillStyle = C.ink; g.fillRect(w + side + 2, y(newest.mid) - 10, AXIS - 4, 20); g.fillStyle = C.tagInk; g.fillText(price(newest.mid), w + side + 8, y(newest.mid))

      // Who was in a hurry: bought minus sold in each slice of time
      const slice = span * 60_000 / 60, sums = new Map<number, number>()
      for (const c of cols) { const s = Math.floor(c.t / slice); sums.set(s, (sums.get(s) ?? 0) + c.buy - c.sell) }
      const most = Math.max(...[...sums.values()].map(Math.abs), 1e-9), base = h + FOOT / 2 + 4
      for (const [s, v] of sums) { const a = Math.max(x(s * slice), 0), len = Math.abs(v) / most * (FOOT / 2 - 10); g.fillStyle = v >= 0 ? C.up : C.down; g.fillRect(a + 1, v >= 0 ? base - len : base, Math.max(Math.min(x((s + 1) * slice), w) - a - 2, 1), Math.max(len, 1)) }
      g.fillStyle = C.text; g.fillText('Bought − sold', 8, h + 13)
      const each = span === 2 ? 30_000 : span === 10 ? 120_000 : 300_000
      g.textAlign = 'center'
      for (let t = Math.ceil(start / each) * each; t < end; t += each) if (x(t) > 30 && x(t) < w - 20) g.fillText(clock(t, span === 2), x(t), H - TIME / 2)

      const at2 = mouse.current
      if (at2 && at2.x < w && at2.y < h) {
        const t = start + at2.x / w * (end - start), p = price4(at2.y), c = cols.reduce<typeof newest | null>((a, b) => !a || Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a, null)
        const v = c && Math.abs(c.t - t) < 2500 ? c.size[Math.floor(p / f.step) - c.from] : undefined
        g.strokeStyle = C.text; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(0, at2.y); g.lineTo(w, at2.y); g.moveTo(at2.x, 0); g.lineTo(at2.x, h); g.stroke(); g.setLineDash([])
        const text = `${clock(t)}   ${price(p)}   ${v === undefined ? 'no order data' : `${amount(v)} ${m.unit} waiting`}`, tw = g.measureText(text).width + 20
        const tx = Math.min(Math.max(at2.x + 12, 4), w - tw - 4), ty = Math.max(at2.y - 34, 4)
        g.fillStyle = C.ink; g.fillRect(tx, ty, tw, 24); g.fillStyle = C.tagInk; g.textAlign = 'left'; g.fillText(text, tx + 10, ty + 12)
      }
    }
    raf = requestAnimationFrame(paint)
    return () => cancelAnimationFrame(raf)
  }, [theme, span, big, near, m])

  const words = useMemo(() => {
    if (!now || now.buy + now.sell === 0) return ''
    const b = now.buy / (now.buy + now.sell)
    return b > 0.6 ? 'Buyers are in more of a hurry.' : b < 0.4 ? 'Sellers are in more of a hurry.' : 'Buying and selling are close to even.'
  }, [now])
  return (
    <main className="live-page">
      <div className="live-top">
        <div>
          <h1>Live order book</h1>
          <p className="lede">{theme === 'paper' ? 'Dark' : 'Bright'} bands are prices where many orders are waiting. Watch the price reach them, and see whether they hold or vanish.</p>
        </div>
        <p className={`live-state ${state}`} role="status">{state === 'live' ? 'Live from Binance' : state === 'connecting' ? 'Connecting to Binance' : state === 'retrying' ? 'Connection lost, trying again' : 'Binance cannot be reached'}</p>
      </div>
      <div className="live-frame" ref={frame}>
        <div className="toolbar">
          <nav className="seg" aria-label="Market">{MARKETS.map(x => <a key={x.s} href={`#/live/${x.s}`} aria-current={x.s === m.s ? 'page' : undefined}>{x.name}</a>)}</nav>
          <div className="seg" role="group" aria-label="Time shown">{SPANS.map(([v, l]) => <button key={v} aria-pressed={span === v} onClick={() => setSpan(v)}>{l}</button>)}</div>
          <div className="seg" role="group" aria-label="Prices shown"><button aria-pressed={!near} onClick={() => { centre.current = 0; setNear(false) }}>Wide</button><button aria-pressed={near} onClick={() => { centre.current = 0; setNear(true) }}>Close up</button></div>
          <label className="live-check"><input type="checkbox" checked={big} onChange={e => setBig(e.target.checked)} />Biggest trades</label>
          {document.fullscreenEnabled && <button className="tb" onClick={() => { if (document.fullscreenElement) document.exitFullscreen(); else frame.current?.requestFullscreen() }}>Full screen</button>}
        </div>
        <div className="live-body">
          <div className="live-box" ref={box} onPointerMove={e => { const r = box.current!.getBoundingClientRect(); mouse.current = { x: e.clientX - r.left, y: e.clientY - r.top } }} onPointerLeave={() => { mouse.current = null }}>
            <canvas ref={canvas} role="img" aria-label={`${m.name} order book over the last ${span} minutes`} />
            {!now && <p className="live-wait">{state === 'blocked' ? 'Your browser could not reach Binance. It is blocked in some countries and on some networks, and by some ad blockers. The stock pages still work.' : 'Getting the order book. This takes a few seconds.'}</p>}
          </div>
          <aside className="live-side" aria-label={`${m.name} now`}>
            <h2>{m.name}</h2>
            <p className="live-price">{now ? price((now.bid + now.ask) / 2) : '–'}</p>
            {now && <>
              <p className="live-note">Best buyer {price(now.bid)}, best seller {price(now.ask)}</p>
              <h3>Last minute</h3>
              <div className="live-split" aria-hidden="true"><span style={{ width: `${now.buy + now.sell ? now.buy / (now.buy + now.sell) * 100 : 50}%` }} /></div>
              <p className="live-ends"><span className="up">{amount(now.buy)} bought</span><span className="down">{amount(now.sell)} sold</span></p>
              <p className="live-note">{words}</p>
              <h3>Most orders waiting</h3>
              <ul className="dk-trades">{now.walls.map(l => <li key={l.p}><b className={l.p > now.ask ? 'down' : 'up'}>{price(l.p)}</b><em>{amount(l.q)} {m.unit}</em></li>)}</ul>
              <h3>Biggest trades{now.for < 1800 ? ' since you opened this' : ', last 30 minutes'}</h3>
              <ul className="dk-trades">{now.deals.map((d, i) => <li key={`${d.t}${i}`}><span>{clock(d.t)}</span><b className={d.buy ? 'up' : 'down'}>{price(d.p)}</b><em>{usd(d.q * d.p)}</em></li>)}</ul>
            </>}
          </aside>
        </div>
      </div>
      <div className="live-about">
        <p><b>What this is.</b> The {m.name.toLowerCase()} perpetual contract ({m.s}) on Binance. It follows the price of {m.name.toLowerCase()}, but it is a contract on one exchange, not the whole market.</p>
        <p><b>What it covers.</b> The nearest 1,000 prices on each side, from the moment you open the page. Earlier minutes show only the price range. Waiting orders can be cancelled at any time, so a big one is not a promise.</p>
        <p><b>Your connection.</b> Your browser talks to Binance directly, so Binance can see your IP address. TrendLens receives and stores nothing from this page.</p>
      </div>
    </main>
  )
}

/** Live orders and trades, straight from Binance's public feed to this browser. No key, no account, nothing stored. */
import { Book, niceStep, type Diff, type Snapshot } from './book'

export const MARKETS = [
  { s: 'XAUUSDT', name: 'Gold', unit: 'oz' }, { s: 'XAGUSDT', name: 'Silver', unit: 'oz' },
  { s: 'BTCUSDT', name: 'Bitcoin', unit: 'BTC' }, { s: 'ETHUSDT', name: 'Ethereum', unit: 'ETH' }, { s: 'SOLUSDT', name: 'Solana', unit: 'SOL' },
] as const
export type Market = typeof MARKETS[number]
export interface Column { t: number; from: number; size: Float32Array; mid: number; buy: number; sell: number }
export interface Deal { t: number; p: number; q: number; buy: boolean }
export interface Bar { t: number; h: number; l: number; c: number }
export type State = 'connecting' | 'live' | 'retrying' | 'blocked'

const REST = 'https://fapi.binance.com/fapi/v1', WS = 'wss://fstream.binance.com'
const KEEP = 1800      // seconds of order book kept: half an hour

export class Feed {
  book = new Book(); cols: Column[] = []; deals: Deal[] = []; past: Bar[] = []
  step = 0; state: State = 'connecting'; since = 0
  private ws: WebSocket | null = null
  private tape: WebSocket | null = null
  private timers: number[] = []
  private retry = 0; private later = 0; private tries = 0; private dead = false; private asking = false; private next = 0
  private buy = 0; private sell = 0

  constructor(private s: string, private onState: (s: State) => void) {
    this.open()
    this.trades()
    this.timers = [window.setInterval(() => this.sample(), 1000), window.setInterval(() => this.copy(), 60_000)]
    fetch(`${REST}/klines?symbol=${s}&interval=1m&limit=31`).then(r => r.ok ? r.json() : []).then((ks: (string | number)[][]) => {
      this.past = ks.map(k => ({ t: +k[0], h: +k[2], l: +k[3], c: +k[4] }))
    }).catch(() => {})
  }
  close() { this.dead = true; clearTimeout(this.retry); clearTimeout(this.later); this.timers.forEach(clearInterval); this.ws?.close(); this.tape?.close() }
  private set(s: State) { if (this.state !== s && !this.dead) { this.state = s; this.onState(s) } }

  private open() {
    if (this.dead) return
    const ws = new WebSocket(`${WS}/public/stream?streams=${this.s.toLowerCase()}@depth@500ms`)
    this.ws = ws; this.book = new Book()
    ws.onopen = () => { window.setTimeout(() => this.copy(), 700) }   // changes first, then the full copy they apply to
    ws.onmessage = e => {
      const { data: d } = JSON.parse(e.data as string)
      if (d?.e === 'depthUpdate' && !this.book.push(d as Diff)) this.copy()
    }
    ws.onclose = () => {
      if (this.dead) return
      this.tries++
      this.set(this.tries >= 3 && !this.cols.length ? 'blocked' : 'retrying')
      this.retry = window.setTimeout(() => this.open(), Math.min(1000 * 2 ** this.tries, 30_000))
    }
  }
  /** Binance sends trades from a different address than orders. */
  private trades() {
    if (this.dead) return
    const ws = new WebSocket(`${WS}/market/stream?streams=${this.s.toLowerCase()}@aggTrade`)
    this.tape = ws
    ws.onmessage = e => {
      const { data: d } = JSON.parse(e.data as string)
      if (d?.e !== 'aggTrade') return
      const q = +d.q, buy = !d.m   // m: the buyer was already waiting, so the seller made the trade happen
      if (buy) this.buy += q
      else this.sell += q
      this.deals.push({ t: +d.T, p: +d.p, q, buy })
      if (this.deals.length > 40_000) this.deals.splice(0, 10_000)
    }
    ws.onclose = () => { if (!this.dead) window.setTimeout(() => this.trades(), 4000) }
  }
  /** Fetches the full book: at the start, after a missed change, and every minute as the price moves. */
  private async copy(): Promise<void> {
    if (this.asking || this.dead || this.ws?.readyState !== 1) return
    const wait = this.next - Date.now()
    if (wait > 0) { clearTimeout(this.later); this.later = window.setTimeout(() => this.copy(), wait); return }
    this.asking = true; this.next = Date.now() + 4000   // never more than one full copy every four seconds
    try {
      const r = await fetch(`${REST}/depth?symbol=${this.s}&limit=1000`)
      if (r.status === 429 || r.status === 418) this.next = Date.now() + 1000 * Math.max(Number(r.headers.get('retry-after')) || 0, 60)   // asked to slow down
      if (!r.ok) throw new Error(String(r.status))
      const snap = await r.json() as Snapshot
      if (this.dead) return
      if (this.book.reset(snap)) {
        if (!this.step) this.step = niceStep(this.book.high - this.book.low, 130)
        if (!this.since) this.since = Date.now()
        this.tries = 0; this.set('live')
      } else window.setTimeout(() => this.copy(), 100)
    } catch {
      if (!this.book.ready) { this.tries++; this.set(this.tries >= 3 && !this.cols.length ? 'blocked' : 'retrying'); window.setTimeout(() => this.copy(), 100) }
    } finally { this.asking = false }
  }
  private sample() {
    if (!this.book.ready || !this.step || this.ws?.readyState !== 1) return
    const { bid, ask } = this.book.best()
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid >= ask) return
    this.cols.push({ t: Date.now(), ...this.book.bins(this.step), mid: (bid + ask) / 2, buy: this.buy, sell: this.sell })
    this.buy = this.sell = 0
    const old = Date.now() - KEEP * 1000
    while (this.cols.length && this.cols[0].t < old) this.cols.shift()
    let k = 0
    while (k < this.deals.length && this.deals[k].t < old) k++
    if (k) this.deals.splice(0, k)
  }
}

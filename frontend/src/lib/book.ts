/** An order book kept in step with an exchange: one full copy, then small changes in order. Nothing here touches the
 *  network, so it can be tested on its own. */
export interface Diff { U: number; u: number; pu: number; b: [string, string][]; a: [string, string][] }
export interface Snapshot { lastUpdateId: number; bids: [string, string][]; asks: [string, string][] }

export class Book {
  bids = new Map<number, number>()
  asks = new Map<number, number>()
  /** The prices the last full copy covered. Outside them orders may exist that we were never told about. */
  low = 0; high = 0
  private last = 0
  private fresh = false   // no change applied since the last full copy
  private recent: Diff[] = []

  /** Applies a change. Returns false when one was missed and a new full copy is needed. */
  push(d: Diff): boolean {
    this.recent.push(d)
    if (this.recent.length > 200) this.recent.shift()
    if (!this.last || d.u <= this.last) return true
    // The first change after a copy usually starts before it. After that each one must follow the one before exactly.
    if (this.fresh ? d.pu > this.last : d.pu !== this.last) { this.last = 0; return false }
    this.apply(d)
    return true
  }
  /** Starts again from a full copy and replays the changes that came after it. Returns false when the copy is older
   *  than the changes we still have. */
  reset(s: Snapshot): boolean {
    const later = this.recent.filter(d => d.u >= s.lastUpdateId)
    if (later.length && later[0].U > s.lastUpdateId + 1 && later[0].pu > s.lastUpdateId) return false
    for (let i = 1; i < later.length; i++) if (later[i].pu !== later[i - 1].u) return false
    this.bids = new Map(s.bids.map(([p, q]) => [+p, +q])); this.asks = new Map(s.asks.map(([p, q]) => [+p, +q]))
    this.low = Math.min(...this.bids.keys()); this.high = Math.max(...this.asks.keys())
    this.last = s.lastUpdateId; this.fresh = true
    for (const d of later) this.apply(d)
    return true
  }
  get ready() { return this.last > 0 }
  best() {
    let bid = -Infinity, ask = Infinity
    for (const p of this.bids.keys()) if (p > bid) bid = p
    for (const p of this.asks.keys()) if (p < ask) ask = p
    return { bid, ask }
  }
  /** Total size waiting in each price step between low and high. */
  bins(step: number): { from: number; size: Float32Array } {
    const from = Math.floor(this.low / step), n = Math.min(Math.ceil(this.high / step) - from + 1, 600), size = new Float32Array(Math.max(n, 0))
    for (const side of [this.bids, this.asks]) for (const [p, q] of side) {
      const i = Math.floor(p / step + 1e-7) - from
      if (i >= 0 && i < n) size[i] += q
    }
    return { from, size }
  }
  private apply(d: Diff) {
    for (const [side, rows] of [[this.bids, d.b], [this.asks, d.a]] as const) for (const [p, q] of rows) {
      if (+q === 0) side.delete(+p)
      else side.set(+p, +q)
    }
    this.last = d.u; this.fresh = false
  }
}

/** A round price step that splits a span into about `parts`. */
export function niceStep(span: number, parts: number): number {
  const raw = span / parts, ten = 10 ** Math.floor(Math.log10(raw))
  return ten * ([1, 2, 5, 10].find(k => k * ten >= raw * 0.999) ?? 10)
}

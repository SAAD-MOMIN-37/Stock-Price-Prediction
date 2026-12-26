/** Price levels and gaps found from the candles alone. */
export interface Candles { t: (string | number)[]; o: number[]; h: number[]; l: number[]; c: number[] }
export interface Level { price: number; half: number; touches: number; last: string | number }
export interface Gap { from: string | number; low: number; high: number; up: boolean }

/** The usual size of one candle's move, including any jump from the close before. */
export function typicalMove(x: Candles, n = 14): number {
  let sum = 0, k = 0
  for (let i = Math.max(1, x.c.length - n); i < x.c.length; i++) {
    sum += Math.max(x.h[i], x.c[i - 1]) - Math.min(x.l[i], x.c[i - 1]); k++
  }
  return k ? sum / k : 0
}

/** Prices where the stock turned at least twice. A turn is a high or low that no candle within `reach` on either side
 *  went past. Turns closer together than half a typical move count as the same level. Up to `keep` on each side of
 *  the last price, those with the most turns first. */
export function findLevels(x: Candles, reach = 5, keep = 3): Level[] {
  const n = x.c.length, near = typicalMove(x) / 2
  if (n < reach * 2 + 1 || !near) return []
  const turns: { p: number; i: number }[] = []
  for (let i = reach; i < n - reach; i++) {
    let top = true, bottom = true
    for (let j = i - reach; j <= i + reach; j++) {
      if (x.h[j] > x.h[i] || (x.h[j] === x.h[i] && j < i)) top = false
      if (x.l[j] < x.l[i] || (x.l[j] === x.l[i] && j < i)) bottom = false
    }
    if (top) turns.push({ p: x.h[i], i })
    if (bottom) turns.push({ p: x.l[i], i })
  }
  turns.sort((a, b) => a.p - b.p)
  const groups: { p: number; i: number }[][] = []
  for (const turn of turns) {
    const g = groups[groups.length - 1]
    // Measured from the group's lowest turn, so a chain of close turns cannot grow into one wide level.
    if (g && turn.p - g[0].p <= near) g.push(turn)
    else groups.push([turn])
  }
  const levels = groups.filter(g => g.length > 1).map(g => ({
    price: g.reduce((a, b) => a + b.p, 0) / g.length, half: Math.max((g[g.length - 1].p - g[0].p) / 2, near / 5),
    touches: g.length, last: x.t[Math.max(...g.map(q => q.i))],
  }))
  const now = x.c[n - 1]
  const best = (side: Level[]) => side.sort((a, b) => b.touches - a.touches || Math.abs(a.price - now) - Math.abs(b.price - now)).slice(0, keep)
  return [...best(levels.filter(l => l.price > now)), ...best(levels.filter(l => l.price <= now))].sort((a, b) => b.price - a.price)
}

/** Prices the stock jumped over between one candle and the next but one, and has not fully traded back through since.
 *  Only the part still untouched is returned. */
export function findGaps(x: Candles, keep = 5): Gap[] {
  const small = typicalMove(x) * 0.3, now = x.c[x.c.length - 1], out: Gap[] = []
  for (let i = 2; i < x.c.length; i++) {
    const up = x.l[i] > x.h[i - 2], down = x.h[i] < x.l[i - 2]
    if (!up && !down) continue
    let low = up ? x.h[i - 2] : x.h[i], high = up ? x.l[i] : x.l[i - 2]
    for (let j = i + 1; j < x.c.length && high > low; j++) {
      if (up) high = Math.min(high, x.l[j])
      else low = Math.max(low, x.h[j])
    }
    if (high - low <= small) continue
    const same = out[out.length - 1]
    // One jump is seen by two neighbouring candles, so overlapping gaps are one gap.
    if (same && same.up === up && low < same.high && high > same.low) { same.low = Math.min(same.low, low); same.high = Math.max(same.high, high) }
    else out.push({ from: x.t[i - 1], low, high, up })
  }
  const away = (g: Gap) => Math.min(Math.abs(g.low - now), Math.abs(g.high - now))
  return out.sort((a, b) => away(a) - away(b)).slice(0, keep)
}

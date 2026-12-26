/** Lines and shapes the reader draws on a chart. Points are kept as a time and a price, never as pixels, so a drawing
 *  stays on the same candles when the range, the zoom or the screen changes. */
import type { IChartApi, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, Time } from 'lightweight-charts'

export type Tool = 'trend' | 'level' | 'box' | 'fib' | 'measure'
export interface Point { t: string | number; p: number }
export interface Drawing { id: number; k: Tool; a: Point; b: Point }

export const TOOLS: { k: Tool; label: string; hint: string }[] = [
  { k: 'trend', label: 'Trend line', hint: 'Pick the start of the line, then the end.' },
  { k: 'level', label: 'Price level', hint: 'Pick a price.' },
  { k: 'box', label: 'Box', hint: 'Pick one corner, then the opposite one.' },
  { k: 'fib', label: 'Fibonacci', hint: 'Pick the start of a move, then its end.' },
  { k: 'measure', label: 'Measure', hint: 'Pick two points to see the change between them.' },
]
export const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]

/** The price at a Fibonacci level: 0 is the end of the move, 1 is back at its start. */
export const fibPrice = (a: number, b: number, level: number) => b + (a - b) * level

const key = (symbol: string, minutes: boolean) => `tl.draw.${symbol}.${minutes ? 'm' : 'd'}`
export function loadDrawings(symbol: string, minutes: boolean): Drawing[] {
  try {
    const xs = JSON.parse(localStorage.getItem(key(symbol, minutes)) ?? '[]')
    return Array.isArray(xs) ? xs : []
  } catch { return [] }
}
export function saveDrawings(symbol: string, minutes: boolean, xs: Drawing[]) {
  try {
    if (xs.length) localStorage.setItem(key(symbol, minutes), JSON.stringify(xs))
    else localStorage.removeItem(key(symbol, minutes))
  } catch { /* storage is full or switched off: the drawings still work until the page closes */ }
}

/** The last position whose time is not after t, or -1 when t is before all of them. */
export function indexOf(times: (string | number)[], t: string | number): number {
  let lo = 0, hi = times.length
  while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m + 1; else hi = m }
  return lo - 1
}

/** What a set of drawings needs to know about the chart it is on. times covers every candle plus the days ahead, and
 *  start is the position of the first candle on screen. */
export interface Stage { chart: IChartApi; series: ISeriesApi<'Candlestick' | 'Area'>; times: (string | number)[]; start: number }

export function toXY(st: Stage, pt: Point): [number, number] | null {
  const i = indexOf(st.times, pt.t)
  if (i < 0) return null
  const x = st.chart.timeScale().logicalToCoordinate((i - st.start) as never), y = st.series.priceToCoordinate(pt.p)
  return x == null || y == null ? null : [x, y]
}
export function toPoint(st: Stage, x: number, y: number): Point | null {
  const l = st.chart.timeScale().coordinateToLogical(x), p = st.series.coordinateToPrice(y)
  if (l == null || p == null) return null
  const i = Math.min(Math.max(Math.round(l) + st.start, 0), st.times.length - 1)
  return { t: st.times[i], p: Math.round(p * 1e4) / 1e4 }
}

function toSegment(x: number, y: number, [ax, ay]: [number, number], [bx, by]: [number, number]) {
  const dx = bx - ax, dy = by - ay, n = dx * dx + dy * dy
  const u = n ? Math.min(Math.max(((x - ax) * dx + (y - ay) * dy) / n, 0), 1) : 0
  return Math.hypot(x - ax - u * dx, y - ay - u * dy)
}
/** The drawing under a point, the newest first. */
export function hit(st: Stage, xs: Drawing[], x: number, y: number, reach = 8): Drawing | undefined {
  return [...xs].reverse().find(d => {
    const a = toXY(st, d.a), b = toXY(st, d.b)
    if (!a || !b) return false
    if (d.k === 'level') return Math.abs(y - a[1]) <= reach
    if (d.k === 'trend') return toSegment(x, y, a, b) <= reach
    return x >= Math.min(a[0], b[0]) - reach && x <= Math.max(a[0], b[0]) + reach && y >= Math.min(a[1], b[1]) - reach && y <= Math.max(a[1], b[1]) + reach
  })
}

const LINE = '#7A3E9D', CHOSEN = '#C2410C'
const SHADE = 'rgba(122,62,157,.10)', RISE = 'rgba(28,117,70,.14)', FALL = 'rgba(176,42,34,.14)'
interface Target { useMediaCoordinateSpace: (f: (s: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => void) => void }

/** Paints the drawings above the candles. */
export class DrawingLayer implements ISeriesPrimitive<Time> {
  private update: (() => void) | null = null
  constructor(private stage: () => Stage | null, private items: () => { list: Drawing[]; chosen: number | null }) {}
  attached(p: SeriesAttachedParameter<Time>) { this.update = p.requestUpdate }
  detached() { this.update = null }
  redraw() { this.update?.() }
  updateAllViews() {}
  paneViews() {
    return [{ zOrder: () => 'top' as const, renderer: () => ({ draw: (t: Target) => t.useMediaCoordinateSpace(({ context, mediaSize }) => this.paint(context, mediaSize.width)) }) }]
  }

  private paint(ctx: CanvasRenderingContext2D, width: number) {
    const st = this.stage(), { list, chosen } = this.items()
    if (!st) return
    ctx.font = "600 12px 'Archivo Variable', system-ui, sans-serif"
    const text = (s: string, x: number, y: number, colour: string) => {
      const w = ctx.measureText(s).width, left = Math.min(Math.max(x, 4), width - w - 8)
      ctx.fillStyle = 'rgba(248,251,246,.9)'; ctx.fillRect(left - 3, y - 12, w + 6, 16)
      ctx.fillStyle = colour; ctx.fillText(s, left, y)
    }
    const rule = (x1: number, y1: number, x2: number, y2: number) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke() }
    for (const d of list) {
      const a = toXY(st, d.a), b = toXY(st, d.b)
      if (!a || !b) continue
      const colour = d.id === chosen ? CHOSEN : LINE
      const [x, y] = [Math.min(a[0], b[0]), Math.min(a[1], b[1])], [w, h] = [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])]
      if (d.k !== 'level' && (x + w < 0 || x > width)) continue  // off screen, so its labels should be too
      ctx.strokeStyle = colour
      ctx.lineWidth = d.id === chosen ? 2.5 : 2
      if (d.k === 'level') {
        rule(0, a[1], width, a[1])
        text(`$${d.a.p.toFixed(2)}`, width, a[1] - 5, colour)
      } else if (d.k === 'trend') {
        rule(...a, ...b)
      } else if (d.k === 'box') {
        ctx.fillStyle = SHADE; ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h)
      } else if (d.k === 'fib') {
        ctx.fillStyle = SHADE; ctx.fillRect(x, y, w, h)
        ctx.lineWidth = d.id === chosen ? 2 : 1.2
        for (const l of FIB) {
          const p = fibPrice(d.a.p, d.b.p, l), ly = st.series.priceToCoordinate(p)
          if (ly == null) continue
          rule(x, ly, x + w, ly)
          text(`${(l * 100).toFixed(1)}%  $${p.toFixed(2)}`, x + w + 6, ly + 4, colour)
        }
      } else {
        const up = d.b.p >= d.a.p, bars = Math.abs(indexOf(st.times, d.b.t) - indexOf(st.times, d.a.t))
        ctx.fillStyle = up ? RISE : FALL; ctx.fillRect(x, y, w, h)
        ctx.strokeStyle = d.id === chosen ? CHOSEN : up ? '#1C7546' : '#B02A22'; ctx.lineWidth = 1.5; ctx.strokeRect(x, y, w, h)
        const gap = d.b.p - d.a.p, sign = up ? '+' : '−'
        text(`${sign}${Math.abs((d.b.p / d.a.p - 1) * 100).toFixed(2)}%  ${sign}$${Math.abs(gap).toFixed(2)}  ${bars} candle${bars === 1 ? '' : 's'}`, x + 4, up ? Math.max(y - 6, 14) : y + h + 16, up ? '#1C7546' : '#B02A22')
      }
      if (d.id === chosen && d.k !== 'level') for (const [px, py] of [a, b]) { ctx.beginPath(); ctx.arc(px, py, 4.5, 0, 7); ctx.fillStyle = '#F8FBF6'; ctx.fill(); ctx.stroke() }
    }
  }
}

/** Heikin Ashi candles: each one is averaged with the one before, which hides small back-and-forth moves. */
export function heikinAshi(o: number[], h: number[], l: number[], c: number[]) {
  const out = { o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[] }
  c.forEach((_, i) => {
    const close = (o[i] + h[i] + l[i] + c[i]) / 4
    const open = i ? (out.o[i - 1] + out.c[i - 1]) / 2 : (o[i] + c[i]) / 2
    out.o.push(open); out.c.push(close); out.h.push(Math.max(h[i], open, close)); out.l.push(Math.min(l[i], open, close))
  })
  return out
}

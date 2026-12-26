import { useEffect, useRef, useState } from 'react'
import {
  AreaSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart, createSeriesMarkers,
  type IChartApi, type ISeriesApi, type ISeriesPrimitive, type SeriesAttachedParameter, type Time, type UTCTimestamp,
} from 'lightweight-charts'
import { bollinger, ema, macd, rsi, sma } from '../lib/indicators'
import { tradingDaysAfter, type Series } from '../lib/data'
import { money } from '../lib/format'
import { dayAndClock, isoDay, type Bars } from '../lib/minutes'
import type { Gap, Level } from '../lib/levels'
import type { Trade } from '../lib/rules'
import { INKS, compareInks, type Inks, type Theme } from '../lib/theme'
import { DrawingLayer, TOOLS, heikinAshi, hit, loadDrawings, saveDrawings, toPoint, type Drawing, type Point, type Stage, type Tool } from '../lib/drawings'

export type Overlay = 'sma20' | 'sma50' | 'sma200' | 'ema12' | 'ema26' | 'bb'
export type Study = 'volume' | 'profile' | 'rsi' | 'macd'
export type Kind = 'candles' | 'heikin' | 'line'
export type Mode = 'ahead' | 'back' | 'compare' | 'minutes'

const PANE = 130

const t = (d: string | number) => d as Time
const stamp = (d: string | number) => typeof d === 'number' ? dayAndClock(d) : d
const line = (dates: (string | number)[], ys: number[]) => dates.map((d, i) => Number.isFinite(ys[i]) ? { time: t(d), value: ys[i] } : { time: t(d) })

/** Fills the space between two price lines over future dates: the likely range. */
class Band implements ISeriesPrimitive<Time> {
  private p: SeriesAttachedParameter<Time> | null = null
  constructor(private C: Inks, private dates: string[], private low: number[], private high: number[]) {}
  attached(p: SeriesAttachedParameter<Time>) { this.p = p }
  detached() { this.p = null }
  updateAllViews() {}
  paneViews() {
    return [{
      zOrder: () => 'bottom' as const,
      renderer: () => ({
        draw: (target: { useBitmapCoordinateSpace: (f: (s: { context: CanvasRenderingContext2D; horizontalPixelRatio: number; verticalPixelRatio: number }) => void) => void }) => {
          const p = this.p, C = this.C
          if (!p) return
          const ts = p.chart.timeScale()
          const pts: [number, number, number][] = []
          this.dates.forEach((d, i) => {
            const x = ts.timeToCoordinate(t(d)), lo = p.series.priceToCoordinate(this.low[i]), hi = p.series.priceToCoordinate(this.high[i])
            if (x != null && lo != null && hi != null) pts.push([x, lo, hi])
          })
          if (pts.length < 2) return
          target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
            ctx.beginPath()
            pts.forEach(([x, , hi], i) => (i ? ctx.lineTo(x * hr, hi * vr) : ctx.moveTo(x * hr, hi * vr)))
            for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i][0] * hr, pts[i][1] * vr)
            ctx.closePath()
            ctx.fillStyle = C.band
            ctx.fill()
            ctx.strokeStyle = C.bandEdge
            ctx.lineWidth = 1 * vr
            ctx.setLineDash([4 * hr, 4 * hr])
            ctx.beginPath(); pts.forEach(([x, , hi], i) => (i ? ctx.lineTo(x * hr, hi * vr) : ctx.moveTo(x * hr, hi * vr))); ctx.stroke()
            ctx.beginPath(); pts.forEach(([x, lo], i) => (i ? ctx.lineTo(x * hr, lo * vr) : ctx.moveTo(x * hr, lo * vr))); ctx.stroke()
          })
        },
      }),
    }]
  }
}

/** Volume by price: how many shares changed hands at each price over the candles shown. Every candle's volume is spread
 *  evenly over its low-to-high range, because the data does not say at which exact price each share traded. */
export function volumeByPrice(low: number[], high: number[], vol: number[], rows = 36) {
  const lo = Math.min(...low), hi = Math.max(...high), step = (hi - lo) / rows || 1
  const sum = new Array<number>(rows).fill(0)
  low.forEach((l, i) => {
    const a = Math.min(Math.floor((l - lo) / step), rows - 1), b = Math.min(Math.floor((high[i] - lo) / step), rows - 1)
    for (let k = a; k <= b; k++) sum[k] += vol[i] / (b - a + 1)
  })
  return { lo, step, sum, top: sum.indexOf(Math.max(...sum)) }
}

/** Draws the volume by price as bars from the left edge. The busiest price is darker. */
class Profile implements ISeriesPrimitive<Time> {
  private p: SeriesAttachedParameter<Time> | null = null
  constructor(private C: Inks, private v: ReturnType<typeof volumeByPrice>) {}
  attached(p: SeriesAttachedParameter<Time>) { this.p = p }
  detached() { this.p = null }
  updateAllViews() {}
  paneViews() {
    return [{
      zOrder: () => 'bottom' as const,
      renderer: () => ({
        draw: (target: { useBitmapCoordinateSpace: (f: (s: { context: CanvasRenderingContext2D; horizontalPixelRatio: number; verticalPixelRatio: number; bitmapSize: { width: number } }) => void) => void }) => {
          const p = this.p, { lo, step, sum, top } = this.v
          if (!p || !sum[top]) return
          target.useBitmapCoordinateSpace(({ context: ctx, verticalPixelRatio: vr, bitmapSize }) => {
            sum.forEach((v, i) => {
              const a = p.series.priceToCoordinate(lo + step * (i + 1)), b = p.series.priceToCoordinate(lo + step * i)
              if (a == null || b == null) return
              ctx.fillStyle = i === top ? this.C.volumeTop : this.C.volume
              ctx.fillRect(0, a * vr, (v / sum[top]) * bitmapSize.width * 0.24, Math.max((b - a) * vr - 1, 1))
            })
          })
        },
      }),
    }]
  }
}

/** Levels as thin bands across the chart, and gaps as boxes from the day they opened to the right edge. */
class Zones implements ISeriesPrimitive<Time> {
  private p: SeriesAttachedParameter<Time> | null = null
  constructor(private C: Inks, private levels: Level[], private gaps: Gap[], private last: number) {}
  attached(p: SeriesAttachedParameter<Time>) { this.p = p }
  detached() { this.p = null }
  updateAllViews() {}
  paneViews() {
    return [{
      zOrder: () => 'bottom' as const,
      renderer: () => ({
        draw: (target: { useMediaCoordinateSpace: (f: (s: { context: CanvasRenderingContext2D; mediaSize: { width: number } }) => void) => void }) => {
          const p = this.p, C = this.C
          if (!p) return
          const y = (v: number) => p.series.priceToCoordinate(v)
          target.useMediaCoordinateSpace(({ context: ctx, mediaSize: { width } }) => {
            for (const g of this.gaps) {
              const a = y(g.high), b = y(g.low), x = Math.max(p.chart.timeScale().timeToCoordinate(t(g.from)) ?? 0, 0)
              if (a == null || b == null) continue
              ctx.fillStyle = g.up ? C.upZone : C.downZone; ctx.fillRect(x, a, width - x, Math.max(b - a, 1))
            }
            for (const l of this.levels) {
              const a = y(l.price + l.half), b = y(l.price - l.half), mid = y(l.price), over = l.price > this.last
              if (a == null || b == null || mid == null) continue
              ctx.fillStyle = over ? C.downZone : C.upZone; ctx.fillRect(0, a, width, Math.max(b - a, 3))
              ctx.strokeStyle = over ? C.down : C.up; ctx.lineWidth = Math.min(0.6 + l.touches * 0.35, 2.6); ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(width, mid); ctx.stroke()
            }
          })
        },
      }),
    }, {
      // Labels go over the candles so they can be read.
      zOrder: () => 'top' as const,
      renderer: () => ({
        draw: (target: { useMediaCoordinateSpace: (f: (s: { context: CanvasRenderingContext2D }) => void) => void }) => {
          const p = this.p, C = this.C
          if (!p) return
          target.useMediaCoordinateSpace(({ context: ctx }) => {
            ctx.font = "600 12px 'Archivo Variable', system-ui, sans-serif"
            let above = -99  // where the last label went: one that would cover it is left out, the list still has it
            for (const l of this.levels) {
              const mid = p.series.priceToCoordinate(l.price)
              if (mid == null || mid - above < 18) continue
              above = mid
              const text = `$${l.price.toFixed(2)}, ${l.touches} turns`, w = ctx.measureText(text).width
              ctx.fillStyle = C.tag; ctx.fillRect(8, mid - 8, w + 10, 16)
              ctx.fillStyle = l.price > this.last ? C.down : C.up; ctx.fillText(text, 13, mid + 4)
            }
          })
        },
      }),
    }]
  }
}

const NONE: never[] = []
const ICONS: Record<Tool | 'undo' | 'clear' | 'save' | 'full', string> = {
  trend: 'M4 16 16 4M2.5 17.5h3v-3h-3zM14.5 5.5h3v-3h-3z', level: 'M2 10h5m6 0h5M8 8h4v4H8z', box: 'M3.5 5h13v10h-13z', fib: 'M3 4h14M3 8.5h14M3 12h14M3 16h14M5 4v12',
  measure: 'M10 3v14M6.5 6.5 10 3l3.5 3.5M6.5 13.500 10 17l3.500-3.500', undo: 'M7 4 3.500 7.500 7 11M3.500 7.500h8a4.500 4.500 0 0 1 0 9H8', clear: 'M4 6h12M8 6V3.500h4V6m2.500 0-.7 10.500H6.200L5.500 6',
  save: 'M10 3v9m-3.500-3.500L10 12l3.500-3.500M3.500 13v3.500h13V13', full: 'M3 7.500V3h4.500m5 0H17v4.500m0 5V17h-4.500m-5 0H3v-4.500',
}
const Icon = ({ k }: { k: keyof typeof ICONS }) => <svg viewBox="0 0 20 20" aria-hidden="true"><path d={ICONS[k]} /></svg>

export interface Legend { date: string; o?: number; h?: number; l?: number; c?: number; v?: number; prev?: number; compare?: { s: string; v: number }[] }

interface Props {
  s: Series
  minutes?: Bars | null        // bars to draw instead of the daily ones, in 'minutes' mode
  future?: number[]            // times still hidden during a replay, so the chart keeps its width
  prevClose?: number | null    // the close before the day shown, drawn as a dashed line
  bars: number                 // how many recent candles to show
  type: Kind
  overlays: Overlay[]
  studies: Study[]
  mode: Mode
  horizon: number              // forecast days drawn in 'ahead' mode
  others: Series[]             // extra companies in 'compare' mode
  label: string
  theme: Theme
  levels?: Level[]
  gaps?: Gap[]
  trades?: Trade[]             // buys and sells of a tested rule, marked on the daily candles
}

export default function ProChart({ s, minutes = null, future, prevClose = null, bars, type, overlays, studies, mode, horizon, others, label, theme, levels = NONE, gaps = NONE, trades = NONE }: Props) {
  const C: Inks = INKS[theme], compareColours = compareInks(C)
  const frame = useRef<HTMLElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const [legend, setLegend] = useState<Legend | null>(null)

  // Drawings. The refs let the chart's own paint calls read the latest state without rebuilding the chart.
  const onMinutes = !!minutes, place = `${s.s}.${onMinutes}`
  const [drawn, setDrawn] = useState(() => ({ place, list: loadDrawings(s.s, onMinutes) }))
  const [tool, setTool] = useState<Tool | null>(null)
  const [chosen, setChosen] = useState<number | null>(null)
  const [first, setFirst] = useState<Point | null>(null)
  const draft = useRef<Drawing | null>(null)
  const down = useRef<[number, number] | null>(null)
  const stage = useRef<Stage | null>(null)
  const layer = useRef<DrawingLayer | null>(null)
  const list = drawn.place === place ? drawn.list : []
  const paint = useRef({ list, chosen, C })
  paint.current = { list, chosen, C }
  const quit = () => { setTool(null); setFirst(null); draft.current = null; down.current = null; layer.current?.redraw() }
  const change = (xs: Drawing[]) => { setDrawn({ place, list: xs }); saveDrawings(s.s, onMinutes, xs) }
  useEffect(() => { setDrawn({ place, list: loadDrawings(s.s, onMinutes) }); setChosen(null); quit() }, [place])
  useEffect(() => { if (mode === 'compare') { setChosen(null); quit() } }, [mode])
  useEffect(() => { layer.current?.redraw() }, [drawn, chosen])
  useEffect(() => {
    if (!tool && chosen == null) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input, select, textarea')) return
      if (e.key === 'Escape') { quit(); setChosen(null) }
      if ((e.key === 'Delete' || e.key === 'Backspace') && chosen != null) { e.preventDefault(); change(list.filter(d => d.id !== chosen)); setChosen(null) }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })
  // Two clicks or one drag make a drawing; a price level needs one click.
  const spot = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect(), st = stage.current
    if (!st) return null
    const y = Math.min(Math.max(e.clientY - r.top, 0), st.chart.panes()[0].getHeight() - 1)
    const x = Math.min(Math.max(e.clientX - r.left, 0), st.chart.timeScale().width() - 1)
    return { pt: toPoint(st, x, y), xy: [e.clientX, e.clientY] as [number, number] }
  }
  const finish = (a: Point, b: Point) => {
    const id = Math.max(0, ...list.map(d => d.id)) + 1
    change([...list, { id, k: tool!, a, b }]); setChosen(id); quit()
  }
  const onDown = (e: React.PointerEvent) => {
    const at = spot(e)
    if (!at?.pt || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (tool === 'level') return finish(at.pt, at.pt)
    if (first) return finish(first, at.pt)
    down.current = at.xy
    setFirst(at.pt)
  }
  const onDraw = (e: React.PointerEvent) => {
    const at = spot(e)
    if (!at?.pt) return
    const a = tool === 'level' ? at.pt : first
    draft.current = a && tool ? { id: -1, k: tool, a, b: at.pt } : null
    layer.current?.redraw()
  }
  const onUp = (e: React.PointerEvent) => {
    const at = spot(e), from = down.current
    down.current = null
    if (first && from && at?.pt && Math.hypot(at.xy[0] - from[0], at.xy[1] - from[1]) > 8) finish(first, at.pt)
  }

  useEffect(() => {
    const el = box.current!
    const c = createChart(el, {
      autoSize: true,
      layout: { fontFamily: "'Archivo Variable', system-ui, sans-serif", fontSize: 12, attributionLogo: false },
      timeScale: { rightOffset: 4, minBarSpacing: 2 },
      crosshair: { mode: CrosshairMode.Normal },
    })
    chart.current = c
    return () => { c.remove(); chart.current = null }
  }, [])

  useEffect(() => {
    const c = chart.current
    if (!c) return
    c.applyOptions({
      layout: { background: { type: ColorType.Solid, color: C.sheet }, textColor: C.text, panes: { separatorColor: C.axis, enableResize: true } },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.axis }, timeScale: { borderColor: C.axis },
      crosshair: { vertLine: { color: C.text, labelBackgroundColor: C.ink }, horzLine: { color: C.text, labelBackgroundColor: C.ink } },
    })
    for (const p of [...c.panes()].reverse()) for (const se of p.getSeries()) c.removeSeries(se)

    const p: Omit<Bars, 't'> & { t: (string | number)[] } = minutes ?? s
    const n = Math.min(bars, p.t.length)
    const start = p.t.length - n
    const dates = p.t.slice(start)
    c.applyOptions({ timeScale: { timeVisible: !!minutes, secondsVisible: false, minBarSpacing: minutes ? 0.4 : 2 } })
    const sl = (xs: number[]) => xs.slice(start)
    const real = p
    const ha = type === 'heikin' && mode !== 'compare' ? heikinAshi(p.o, p.h, p.l, p.c) : null
    const key: { series: ISeriesApi<'Candlestick' | 'Line' | 'Area'> | null } = { series: null }
    const cmp: { s: string; api: ISeriesApi<'Line'> }[] = []

    if (mode === 'compare') {
      const all = [s, ...others]
      const common = s.t.slice(start).filter(d => all.every(x => x.t.includes(d)))
      all.forEach((x, k) => {
        const by = new Map(x.t.map((d, i) => [d, x.c[i]]))
        const base = by.get(common[0])!
        const api = c.addSeries(LineSeries, {
          color: compareColours[k], lineWidth: k ? 2 : 3, priceLineVisible: false, lastValueVisible: true, title: x.s,
          priceFormat: { type: 'custom', formatter: (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`, minMove: 0.1 },
        })
        api.setData(common.map(d => ({ time: t(d), value: (by.get(d)! / base - 1) * 100 })))
        cmp.push({ s: x.s, api })
      })
      cmp[0]?.api.createPriceLine({ price: 0, color: C.axis, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' })
    } else {
      const closes = p.c
      if (type !== 'line') {
        const k = ha ?? real
        const api = c.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, wickUpColor: C.up, wickDownColor: C.down, borderVisible: false, priceLineColor: C.ink })
        api.setData(dates.map((d, i) => ({ time: t(d), open: k.o[start + i], high: k.h[start + i], low: k.l[start + i], close: k.c[start + i] })))
        key.series = api
      } else {
        const api = c.addSeries(AreaSeries, { lineColor: C.ink, lineWidth: 2, topColor: C.fill, bottomColor: 'transparent', priceLineColor: C.ink })
        api.setData(line(dates, sl(closes)))
        key.series = api
      }
      if (future?.length) key.series.setData([...key.series.data(), ...future.map(d => ({ time: t(d) }))] as never)
      stage.current = { chart: c, series: key.series as Stage['series'], start, times: [...p.t, ...(future ?? (minutes ? [] : tradingDaysAfter(s.t[s.t.length - 1], 60)))] }
      layer.current = new DrawingLayer(() => stage.current, () => ({ ...paint.current, list: draft.current ? [...paint.current.list, draft.current] : paint.current.list }))
      key.series.attachPrimitive(layer.current)
      if (studies.includes('profile')) key.series.attachPrimitive(new Profile(C, volumeByPrice(sl(p.l), sl(p.h), sl(p.v))))
      if (minutes && prevClose != null) key.series.createPriceLine({ price: prevClose, color: C.text, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'Previous close' })
      if (levels.length || gaps.length) key.series.attachPrimitive(new Zones(C, levels, gaps, closes[closes.length - 1]))
      if (trades.length && !minutes) {
        const from = String(dates[0])
        createSeriesMarkers(key.series, trades.flatMap(d => [
          { time: t(d.in), position: 'belowBar' as const, shape: 'arrowUp' as const, color: C.up, text: 'Buy' },
          ...(d.out ? [{ time: t(d.out), position: 'aboveBar' as const, shape: 'arrowDown' as const, color: C.down, text: 'Sell' }] : []),
        ]).filter(m => String(m.time) >= from))
      }
      // Overlays use the full history so the first visible values are already warmed up.
      const add = (ys: number[], color: string, width = 1.5, style = LineStyle.Solid) => {
        const api = c.addSeries(LineSeries, { color, lineWidth: width as 1, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
        api.setData(line(dates, ys.slice(start)))
      }
      if (overlays.includes('sma20')) add(sma(closes, 20), C.sma20)
      if (overlays.includes('sma50')) add(sma(closes, 50), C.sma50)
      if (overlays.includes('sma200')) add(sma(closes, 200), C.sma200, 2)
      if (overlays.includes('ema12')) add(ema(closes, 12), C.ema12)
      if (overlays.includes('ema26')) add(ema(closes, 26), C.ema26)
      if (overlays.includes('bb')) {
        const b = bollinger(closes)
        add(b.upper, C.bb, 1, LineStyle.Dashed); add(b.mid, C.bb, 1, LineStyle.Dotted); add(b.lower, C.bb, 1, LineStyle.Dashed)
      }

      const last = s.t[s.t.length - 1]
      if (mode === 'ahead') {
        const future = tradingDaysAfter(last, horizon)
        const mid = c.addSeries(LineSeries, { color: C.pencil, lineWidth: 2, lineStyle: LineStyle.Solid, priceLineVisible: false, lastValueVisible: true, title: `${horizon}d middle` })
        mid.setData([{ time: t(last), value: s.c[s.c.length - 1] }, ...future.map((d, i) => ({ time: t(d), value: s.mid[i] }))])
        mid.attachPrimitive(new Band(C, [last, ...future], [s.c[s.c.length - 1], ...s.low.slice(0, horizon)], [s.c[s.c.length - 1], ...s.high.slice(0, horizon)]))
      } else if (mode === 'back' && s.bt) {
        const bt = s.bt
        const mid = c.addSeries(LineSeries, { color: C.pencil, lineWidth: 2, priceLineVisible: false, lastValueVisible: false })
        mid.setData([{ time: t(bt.origin), value: bt.last }, ...bt.dates.map((d, i) => ({ time: t(d), value: bt.mid[i] }))])
        mid.attachPrimitive(new Band(C, [bt.origin, ...bt.dates], [bt.last, ...bt.low], [bt.last, ...bt.high]))
        const act = c.addSeries(LineSeries, { color: C.actual, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, title: 'actual' })
        act.setData([{ time: t(bt.origin), value: bt.last }, ...bt.dates.map((d, i) => ({ time: t(d), value: bt.actual[i] }))])
      }

      if (studies.includes('volume')) {
        const vol = c.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false })
        vol.setData(dates.map((d, i) => ({ time: t(d), value: p.v[start + i], color: p.c[start + i] >= p.o[start + i] ? C.upSoft : C.downSoft })))
        c.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
      }
      let pane = 1
      if (studies.includes('rsi')) {
        const r = c.addSeries(LineSeries, { color: C.sma50, lineWidth: 2, priceLineVisible: false, title: 'RSI 14', priceFormat: { type: 'price', precision: 0, minMove: 1 } }, pane)
        r.setData(line(dates, rsi(closes).slice(start)))
        r.createPriceLine({ price: 70, color: C.down, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' })
        r.createPriceLine({ price: 30, color: C.up, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' })
        pane++
      }
      if (studies.includes('macd')) {
        const m = macd(closes)
        const h = c.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, title: 'MACD 12 26 9' }, pane)
        h.setData(dates.map((d, i) => { const v = m.hist[start + i]; return Number.isFinite(v) ? { time: t(d), value: v, color: v >= 0 ? C.upMid : C.downMid } : { time: t(d) } }))
        const ml = c.addSeries(LineSeries, { color: C.pencil, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }, pane)
        ml.setData(line(dates, m.line.slice(start)))
        const sg = c.addSeries(LineSeries, { color: C.actual, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }, pane)
        sg.setData(line(dates, m.signal.slice(start)))
      }
      // Each study pane gets a fixed height; the box grows to make room (see `extra` below).
      requestAnimationFrame(() => c.panes().slice(1).forEach(p => p.setHeight(PANE)))
    }
    c.timeScale().fitContent()

    const byDate = new Map(p.t.map((d, i) => [d, i]))
    const at = (i: number): Legend => ({ date: stamp(p.t[i]), o: p.o[i], h: p.h[i], l: p.l[i], c: p.c[i], v: p.v[i], prev: p.c[i - 1] })
    const lastLegend = (): Legend => {
      return at(p.t.length - 1)
    }
    setLegend(mode === 'compare' ? null : lastLegend())
    const onMove = (ev: Parameters<Parameters<IChartApi['subscribeCrosshairMove']>[0]>[0]) => {
      if (!ev.time) { setLegend(mode === 'compare' ? null : lastLegend()); return }
      const d = typeof ev.time === 'string' ? ev.time : minutes ? ev.time as UTCTimestamp : isoDay(ev.time as UTCTimestamp)
      if (mode === 'compare') {
        setLegend({ date: String(d), compare: cmp.map(x => ({ s: x.s, v: (ev.seriesData.get(x.api) as { value?: number } | undefined)?.value ?? NaN })) })
        return
      }
      const i = byDate.get(d)
      setLegend(i == null ? { date: stamp(d) } : at(i))
    }
    c.subscribeCrosshairMove(onMove)
    const onPick: Parameters<IChartApi['subscribeClick']>[0] = ev => {
      if (mode === 'compare' || !stage.current || !ev.point || ev.paneIndex) return
      setChosen(hit(stage.current, paint.current.list, ev.point.x, ev.point.y)?.id ?? null)
    }
    c.subscribeClick(onPick)
    return () => { c.unsubscribeCrosshairMove(onMove); c.unsubscribeClick(onPick); stage.current = null; layer.current = null }
  }, [s, minutes, future, prevClose, bars, type, overlays, studies, mode, horizon, others, theme, levels, gaps, trades])

  const chg = legend?.prev && legend.c != null ? legend.c / legend.prev - 1 : null
  const save = () => {
    const shot = chart.current?.takeScreenshot(true)
    if (!shot) return
    const out = document.createElement('canvas'), k = devicePixelRatio || 1, head = 44 * k, g = out.getContext('2d')!
    out.width = shot.width; out.height = shot.height + head
    g.fillStyle = C.sheet; g.fillRect(0, 0, out.width, out.height)
    g.drawImage(shot, 0, head)
    g.fillStyle = C.ink; g.font = `700 ${16 * k}px 'Archivo Variable', sans-serif`; g.fillText(label, 14 * k, 28 * k)
    g.fillStyle = C.text; g.font = `400 ${13 * k}px 'Archivo Variable', sans-serif`; g.textAlign = 'right'; g.fillText(`TrendLens, prices to ${stamp(s.t[s.t.length - 1])}`, out.width - 14 * k, 28 * k)
    const a = document.createElement('a')
    a.download = `trendlens-${s.s}.png`; a.href = out.toDataURL('image/png'); a.click()
  }
  const full = () => { if (document.fullscreenElement) document.exitFullscreen(); else frame.current?.requestFullscreen?.() }
  const tip = tool ? (first ? 'Now pick the second point. Esc cancels.' : TOOLS.find(x => x.k === tool)!.hint) : ''
  return (
    <figure className="pro" aria-label={label} ref={frame}>
        <div className="draw" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
          {mode !== 'compare' && TOOLS.map(x => <button key={x.k} type="button" aria-label={x.label} data-tip={x.label} aria-pressed={tool === x.k} onClick={() => { const on = tool === x.k; quit(); setChosen(null); if (!on) setTool(x.k) }}><Icon k={x.k} /></button>)}
          {mode !== 'compare' && <button type="button" aria-label="Undo the last drawing" data-tip="Undo" disabled={!list.length} onClick={() => { quit(); setChosen(null); change(list.slice(0, -1)) }}><Icon k="undo" /></button>}
          {mode !== 'compare' && <button type="button" aria-label={chosen != null ? 'Delete the chosen drawing' : 'Clear all drawings'} data-tip={chosen != null ? 'Delete it' : 'Clear all'} disabled={!list.length} onClick={() => { quit(); change(chosen != null ? list.filter(d => d.id !== chosen) : []); setChosen(null) }}><Icon k="clear" /></button>}
          <span className="draw-gap" />
          <button type="button" aria-label="Save the chart as a picture" data-tip="Save picture" onClick={save}><Icon k="save" /></button>
          {document.fullscreenEnabled && <button type="button" aria-label="Full screen" data-tip="Full screen" onClick={full}><Icon k="full" /></button>}
        </div>
      <div className="pro-stage">
      <p className="draw-hint" role="status">{tip}</p>
      <div className="pro-legend" aria-hidden="true">
        {legend?.compare ? (
          <>
            <span className="lg-date">{legend.date}</span>
            {legend.compare.map((x, k) => (
              <span key={x.s} style={{ color: compareColours[k] }}><b>{x.s}</b> {Number.isFinite(x.v) ? `${x.v > 0 ? '+' : ''}${x.v.toFixed(1)}%` : '–'}</span>
            ))}
          </>
        ) : legend && legend.c != null ? (
          <>
            <span className="lg-date">{legend.date}</span>
            <span>O <b>{legend.o?.toFixed(2)}</b></span><span>H <b>{legend.h?.toFixed(2)}</b></span>
            <span>L <b>{legend.l?.toFixed(2)}</b></span><span>C <b>{legend.c.toFixed(2)}</b></span>
            {chg != null && <span className={chg >= 0 ? 'up' : 'down'}>{chg >= 0 ? '+' : ''}{(chg * 100).toFixed(2)}%</span>}
          </>
        ) : legend ? <span className="lg-date">{legend.date} · forecast</span> : null}
      </div>
      <div className="pro-box" ref={box} style={{ ['--extra' as string]: `${mode === 'compare' ? 0 : studies.filter(x => x === 'rsi' || x === 'macd').length * PANE}px` }} />
      {tool && <div className="draw-pad" onPointerDown={onDown} onPointerMove={onDraw} onPointerUp={onUp} onPointerCancel={() => { down.current = null }} />}
      </div>
      <figcaption className="sr">{label}. Last close {money(s.c[s.c.length - 1])}.</figcaption>
    </figure>
  )
}

import { useEffect, useRef, useState } from 'react'
import {
  AreaSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart,
  type IChartApi, type ISeriesApi, type ISeriesPrimitive, type SeriesAttachedParameter, type Time, type UTCTimestamp,
} from 'lightweight-charts'
import { bollinger, ema, macd, rsi, sma } from '../lib/indicators'
import { tradingDaysAfter, type Series } from '../lib/data'
import { money } from '../lib/format'
import { dayAndClock, isoDay, type Bars } from '../lib/minutes'

export type Overlay = 'sma20' | 'sma50' | 'sma200' | 'ema12' | 'ema26' | 'bb'
export type Study = 'volume' | 'profile' | 'rsi' | 'macd'
export type Mode = 'ahead' | 'back' | 'compare' | 'minutes'

const C = {
  sheet: '#F8FBF6', grid: '#E3ECDF', axis: '#A9C7A4', text: '#55627A', ink: '#17233E', pencil: '#2E5AD1',
  up: '#1C7546', down: '#B02A22', actual: '#C2410C', band: 'rgba(46,90,209,.16)', bandEdge: 'rgba(46,90,209,.5)',
}
export const OVERLAY_COLOURS: Record<Overlay, string> = {
  sma20: '#B7791F', sma50: '#6B46C1', sma200: '#17233E', ema12: '#0E7490', ema26: '#BE185D', bb: '#64748B',
}
const PANE = 130
export const COMPARE_COLOURS = ['#17233E', '#2E5AD1', '#C2410C', '#1C7546']

const t = (d: string | number) => d as Time
const stamp = (d: string | number) => typeof d === 'number' ? dayAndClock(d) : d
const line = (dates: (string | number)[], ys: number[]) => dates.map((d, i) => Number.isFinite(ys[i]) ? { time: t(d), value: ys[i] } : { time: t(d) })

/** Fills the space between two price lines over future dates: the likely range. */
class Band implements ISeriesPrimitive<Time> {
  private p: SeriesAttachedParameter<Time> | null = null
  constructor(private dates: string[], private low: number[], private high: number[]) {}
  attached(p: SeriesAttachedParameter<Time>) { this.p = p }
  detached() { this.p = null }
  updateAllViews() {}
  paneViews() {
    return [{
      zOrder: () => 'bottom' as const,
      renderer: () => ({
        draw: (target: { useBitmapCoordinateSpace: (f: (s: { context: CanvasRenderingContext2D; horizontalPixelRatio: number; verticalPixelRatio: number }) => void) => void }) => {
          const p = this.p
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
  constructor(private v: ReturnType<typeof volumeByPrice>) {}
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
              ctx.fillStyle = i === top ? 'rgba(183,121,31,.55)' : 'rgba(183,121,31,.24)'
              ctx.fillRect(0, a * vr, (v / sum[top]) * bitmapSize.width * 0.24, Math.max((b - a) * vr - 1, 1))
            })
          })
        },
      }),
    }]
  }
}

export interface Legend { date: string; o?: number; h?: number; l?: number; c?: number; v?: number; prev?: number; compare?: { s: string; v: number }[] }

interface Props {
  s: Series
  minutes?: Bars | null        // bars to draw instead of the daily ones, in 'minutes' mode
  future?: number[]            // times still hidden during a replay, so the chart keeps its width
  prevClose?: number | null    // the close before the day shown, drawn as a dashed line
  bars: number                 // how many recent candles to show
  type: 'candles' | 'line'
  overlays: Overlay[]
  studies: Study[]
  mode: Mode
  horizon: number              // forecast days drawn in 'ahead' mode
  others: Series[]             // extra companies in 'compare' mode
  label: string
}

export default function ProChart({ s, minutes = null, future, prevClose = null, bars, type, overlays, studies, mode, horizon, others, label }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const [legend, setLegend] = useState<Legend | null>(null)

  useEffect(() => {
    const el = box.current!
    const c = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: C.sheet }, textColor: C.text, fontFamily: "'Archivo Variable', system-ui, sans-serif", fontSize: 12, attributionLogo: false, panes: { separatorColor: C.axis, enableResize: true } },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.axis },
      timeScale: { borderColor: C.axis, rightOffset: 4, minBarSpacing: 2 },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: C.text, labelBackgroundColor: C.ink }, horzLine: { color: C.text, labelBackgroundColor: C.ink } },
    })
    chart.current = c
    return () => { c.remove(); chart.current = null }
  }, [])

  useEffect(() => {
    const c = chart.current
    if (!c) return
    for (const p of [...c.panes()].reverse()) for (const se of p.getSeries()) c.removeSeries(se)

    const p: Omit<Bars, 't'> & { t: (string | number)[] } = minutes ?? s
    const n = Math.min(bars, p.t.length)
    const start = p.t.length - n
    const dates = p.t.slice(start)
    c.applyOptions({ timeScale: { timeVisible: !!minutes, secondsVisible: false, minBarSpacing: minutes ? 0.4 : 2 } })
    const sl = (xs: number[]) => xs.slice(start)
    const key: { series: ISeriesApi<'Candlestick' | 'Line' | 'Area'> | null } = { series: null }
    const cmp: { s: string; api: ISeriesApi<'Line'> }[] = []

    if (mode === 'compare') {
      const all = [s, ...others]
      const common = s.t.slice(start).filter(d => all.every(x => x.t.includes(d)))
      all.forEach((x, k) => {
        const by = new Map(x.t.map((d, i) => [d, x.c[i]]))
        const base = by.get(common[0])!
        const api = c.addSeries(LineSeries, {
          color: COMPARE_COLOURS[k], lineWidth: k ? 2 : 3, priceLineVisible: false, lastValueVisible: true, title: x.s,
          priceFormat: { type: 'custom', formatter: (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`, minMove: 0.1 },
        })
        api.setData(common.map(d => ({ time: t(d), value: (by.get(d)! / base - 1) * 100 })))
        cmp.push({ s: x.s, api })
      })
      cmp[0]?.api.createPriceLine({ price: 0, color: C.axis, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' })
    } else {
      const closes = p.c
      if (type === 'candles') {
        const api = c.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, wickUpColor: C.up, wickDownColor: C.down, borderVisible: false, priceLineColor: C.ink })
        api.setData(dates.map((d, i) => ({ time: t(d), open: p.o[start + i], high: p.h[start + i], low: p.l[start + i], close: p.c[start + i] })))
        key.series = api
      } else {
        const api = c.addSeries(AreaSeries, { lineColor: C.ink, lineWidth: 2, topColor: 'rgba(23,35,62,.12)', bottomColor: 'rgba(23,35,62,0)', priceLineColor: C.ink })
        api.setData(line(dates, sl(closes)))
        key.series = api
      }
      if (future?.length) key.series.setData([...key.series.data(), ...future.map(d => ({ time: t(d) }))] as never)
      if (studies.includes('profile')) key.series.attachPrimitive(new Profile(volumeByPrice(sl(p.l), sl(p.h), sl(p.v))))
      if (minutes && prevClose != null) key.series.createPriceLine({ price: prevClose, color: C.text, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'Previous close' })
      // Overlays use the full history so the first visible values are already warmed up.
      const add = (ys: number[], color: string, width = 1.5, style = LineStyle.Solid) => {
        const api = c.addSeries(LineSeries, { color, lineWidth: width as 1, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
        api.setData(line(dates, ys.slice(start)))
      }
      if (overlays.includes('sma20')) add(sma(closes, 20), OVERLAY_COLOURS.sma20)
      if (overlays.includes('sma50')) add(sma(closes, 50), OVERLAY_COLOURS.sma50)
      if (overlays.includes('sma200')) add(sma(closes, 200), OVERLAY_COLOURS.sma200, 2)
      if (overlays.includes('ema12')) add(ema(closes, 12), OVERLAY_COLOURS.ema12)
      if (overlays.includes('ema26')) add(ema(closes, 26), OVERLAY_COLOURS.ema26)
      if (overlays.includes('bb')) {
        const b = bollinger(closes)
        add(b.upper, OVERLAY_COLOURS.bb, 1, LineStyle.Dashed); add(b.mid, OVERLAY_COLOURS.bb, 1, LineStyle.Dotted); add(b.lower, OVERLAY_COLOURS.bb, 1, LineStyle.Dashed)
      }

      const last = s.t[s.t.length - 1]
      if (mode === 'ahead') {
        const future = tradingDaysAfter(last, horizon)
        const mid = c.addSeries(LineSeries, { color: C.pencil, lineWidth: 2, lineStyle: LineStyle.Solid, priceLineVisible: false, lastValueVisible: true, title: `${horizon}d middle` })
        mid.setData([{ time: t(last), value: s.c[s.c.length - 1] }, ...future.map((d, i) => ({ time: t(d), value: s.mid[i] }))])
        mid.attachPrimitive(new Band([last, ...future], [s.c[s.c.length - 1], ...s.low.slice(0, horizon)], [s.c[s.c.length - 1], ...s.high.slice(0, horizon)]))
      } else if (mode === 'back' && s.bt) {
        const bt = s.bt
        const mid = c.addSeries(LineSeries, { color: C.pencil, lineWidth: 2, priceLineVisible: false, lastValueVisible: false })
        mid.setData([{ time: t(bt.origin), value: bt.last }, ...bt.dates.map((d, i) => ({ time: t(d), value: bt.mid[i] }))])
        mid.attachPrimitive(new Band([bt.origin, ...bt.dates], [bt.last, ...bt.low], [bt.last, ...bt.high]))
        const act = c.addSeries(LineSeries, { color: C.actual, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, title: 'actual' })
        act.setData([{ time: t(bt.origin), value: bt.last }, ...bt.dates.map((d, i) => ({ time: t(d), value: bt.actual[i] }))])
      }

      if (studies.includes('volume')) {
        const vol = c.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false })
        vol.setData(dates.map((d, i) => ({ time: t(d), value: p.v[start + i], color: p.c[start + i] >= p.o[start + i] ? 'rgba(28,117,70,.28)' : 'rgba(176,42,34,.28)' })))
        c.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
      }
      let pane = 1
      if (studies.includes('rsi')) {
        const r = c.addSeries(LineSeries, { color: '#6B46C1', lineWidth: 2, priceLineVisible: false, title: 'RSI 14', priceFormat: { type: 'price', precision: 0, minMove: 1 } }, pane)
        r.setData(line(dates, rsi(closes).slice(start)))
        r.createPriceLine({ price: 70, color: C.down, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' })
        r.createPriceLine({ price: 30, color: C.up, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' })
        pane++
      }
      if (studies.includes('macd')) {
        const m = macd(closes)
        const h = c.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, title: 'MACD 12 26 9' }, pane)
        h.setData(dates.map((d, i) => { const v = m.hist[start + i]; return Number.isFinite(v) ? { time: t(d), value: v, color: v >= 0 ? 'rgba(28,117,70,.55)' : 'rgba(176,42,34,.55)' } : { time: t(d) } }))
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
    return () => c.unsubscribeCrosshairMove(onMove)
  }, [s, minutes, future, prevClose, bars, type, overlays, studies, mode, horizon, others])

  const chg = legend?.prev && legend.c != null ? legend.c / legend.prev - 1 : null
  return (
    <figure className="pro" aria-label={label}>
      <div className="pro-legend" aria-hidden="true">
        {legend?.compare ? (
          <>
            <span className="lg-date">{legend.date}</span>
            {legend.compare.map((x, k) => (
              <span key={x.s} style={{ color: COMPARE_COLOURS[k] }}><b>{x.s}</b> {Number.isFinite(x.v) ? `${x.v > 0 ? '+' : ''}${x.v.toFixed(1)}%` : '–'}</span>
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
      <figcaption className="sr">{label}. Last close {money(s.c[s.c.length - 1])}.</figcaption>
    </figure>
  )
}

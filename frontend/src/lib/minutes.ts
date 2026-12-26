/** One-minute and five-minute bars written by backend/scripts/export_static.py.
 *  Times are New York wall-clock times stored as Unix seconds, so reading them as UTC shows New York time. */
export interface Bars { t: number[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[] }
export interface Minutes { one: Bars; five: Bars }
export type Span = '1D' | '5D'
export type Step = 1 | 5 | 15 | 30 | 60

export const STEPS: Record<Span, Step[]> = { '1D': [1, 5, 15, 30], '5D': [5, 15, 30, 60] }
export const stepName = (s: Step) => s === 60 ? '1 hour' : `${s} min`
const DAY = 86400, OPEN = 570 * 60

export async function loadMinutes(symbol: string): Promise<Minutes> {
  const r = await fetch(`/data/i/${encodeURIComponent(symbol)}.json`)
  // A missing file comes back as the site's own page, not as a 404.
  if (!r.ok || !r.headers.get('content-type')?.includes('json')) throw new Error('no minute prices')
  return r.json()
}

/** Join bars into longer ones. Counting from 9:30 keeps every bar inside its own day. */
export function join(b: Bars, step: Step): Bars {
  const out: Bars = { t: [], o: [], h: [], l: [], c: [], v: [] }
  b.t.forEach((t, i) => {
    const day = Math.floor(t / DAY) * DAY
    const at = day + OPEN + Math.floor((t - day - OPEN) / (step * 60)) * step * 60
    const k = out.t.length - 1
    if (out.t[k] === at) {
      out.h[k] = Math.max(out.h[k], b.h[i]); out.l[k] = Math.min(out.l[k], b.l[i]); out.c[k] = b.c[i]; out.v[k] += b.v[i]
    } else {
      out.t.push(at); out.o.push(b.o[i]); out.h.push(b.h[i]); out.l.push(b.l[i]); out.c.push(b.c[i]); out.v.push(b.v[i])
    }
  })
  return out
}

/** Bars for a view and how many of them to show. The rest are earlier days, used to warm up the indicators. */
export function view(m: Minutes, span: Span, step: Step): { bars: Bars; show: number } {
  const bars = step === 1 ? m.one : step === 5 ? m.five : join(m.five, step)
  const lastDay = Math.floor(bars.t[bars.t.length - 1] / DAY)
  return { bars, show: span === '5D' ? bars.t.length : bars.t.filter(t => Math.floor(t / DAY) === lastDay).length }
}

export const isoDay = (t: number) => new Date(t * 1000).toISOString().slice(0, 10)
export const clock = (t: number) => new Date(t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
export const dayAndClock = (t: number) => `${new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}, ${clock(t)}`

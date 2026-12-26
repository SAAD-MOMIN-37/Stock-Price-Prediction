/** Shapes of the JSON files written by backend/scripts/export_static.py. */
export interface Row {
  s: string; n: string; sec: string; ind: string; last: number; date: string
  r1d: number | null; r1w: number | null; r1m: number | null; r3m: number | null; r1y: number | null
  sp?: number          // 1 for S&P 500 members
  cap?: number | null  // company value, millions of dollars
  vol: number | null; av: number | null; offhi: number | null; rsi: number | null; a50: boolean; a200: boolean
  l30: number; m30: number; h30: number; sw: number; risk: number; spark: number[]
}
export interface Backtest { origin: string; dates: string[]; last: number; mid: number[]; low: number[]; high: number[]; actual: number[] }
export interface Series {
  s: string; n: string; sector: string; industry: string
  t: string[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[]
  mid: number[]; low: number[]; high: number[]; bt?: Backtest
}
export interface SectorTile { sector: string; companies: number; r1d: number; r1m: number; swing30: number; leaders: string[]; laggards: string[] }
export interface Overview { date: string; advancers: number; decliners: number; sectors: SectorTile[] }
export interface Meta {
  data_end: string; built: string; companies: number
  fetched_at?: string | null; intraday?: boolean            // intraday: the last candle is today's, still trading
  model?: { architecture?: string; trained_on?: [string, string] }
}
export interface HorizonResult { model_error: number; no_change_error: number; inside_range: number; range_width: number; direction_right: number; range_score: number }
export interface RuleResult { inside_range: number; range_width: number; range_score: number }
export interface Report {
  forecasts: number; companies: number; origins: [string, string]
  model_error: number; no_change_error: number; inside_range: number; range_width: number; range_score: number
  simple_rule: RuleResult & { by_horizon: Record<string, RuleResult> }
  by_horizon: Record<string, HorizonResult>; data_end: string; backtest_origin: string; backtest_dates: string[]
  architecture?: string; train_forecasts?: number
  selection?: Record<string, { val_loss: number; epochs: number; params?: number; members?: string[]; simple_rule?: number }>
}

/** Up to 40 companies for a search box, the biggest first. A list of every company would slow the page down. */
export function suggest(rows: Row[], typed: string): Row[] {
  const q = typed.trim().toLowerCase()
  const hits = q ? rows.filter(r => r.s.toLowerCase().startsWith(q) || r.n.toLowerCase().includes(q)) : rows
  return [...hits].sort((a, b) => Number(b.s.toLowerCase() === q) - Number(a.s.toLowerCase() === q) || (b.cap ?? 0) - (a.cap ?? 0)).slice(0, 40)
}

const cache = new Map<string, Promise<unknown>>()
const getJson = <T,>(url: string): Promise<T> => {
  if (!cache.has(url)) {
    const p = fetch(url).then(r => { if (!r.ok) throw new Error(`${r.status}`); return r.json() })
    p.catch(() => cache.delete(url))  // let a failed file be retried
    cache.set(url, p)
  }
  return cache.get(url) as Promise<T>
}
export const loadRows = () => getJson<Row[]>('/data/index.json')
export const loadSeries = (symbol: string) => getJson<Series>(`/data/c/${encodeURIComponent(symbol)}.json`)
export const loadReport = () => getJson<Report>('/data/report.json')
export const loadOverview = () => getJson<Overview>('/data/overview.json')
export const loadMeta = () => getJson<Meta>('/data/meta.json')

/** Asks the site whether it has been rebuilt since these prices were loaded. When it has, everything loaded so far is
 *  forgotten, so the next load gets the new files. */
export async function newer(than: Meta): Promise<boolean> {
  const r = await fetch('/data/meta.json', { cache: 'no-store' })
  if (!r.ok) return false
  const m = await r.json() as Meta
  if (m.built === than.built && m.fetched_at === than.fetched_at) return false
  cache.clear()
  return true
}

/** Weekdays after the last close. Exchange holidays are not modelled. */
export function tradingDaysAfter(last: string, count: number) {
  const out: string[] = []
  const d = new Date(last + 'T00:00:00Z')
  while (out.length < count) {
    d.setUTCDate(d.getUTCDate() + 1)
    const wd = d.getUTCDay()
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10))
  }
  return out
}

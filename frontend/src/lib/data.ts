export interface Company { s: string; n: string; sector: string; last: number; end: string; m30: number; l30: number; h30: number }
export interface Backtest { origin: string; last: number; mid: number[]; low: number[]; high: number[]; actual: number[] }
export interface Series { s: string; n: string; sector: string; dates: string[]; hist: number[]; mid: number[]; low: number[]; high: number[]; bt?: Backtest }
export interface HorizonResult { model_error: number; no_change_error: number; inside_range: number; range_width: number; direction_right: number; range_score: number }
export interface RuleResult { inside_range: number; range_width: number; range_score: number }
export interface Report {
  forecasts: number; companies: number; origins: [string, string]
  model_error: number; no_change_error: number; inside_range: number; range_width: number; range_score: number
  simple_rule: RuleResult & { by_horizon: Record<string, RuleResult> }
  by_horizon: Record<string, HorizonResult>; data_end: string; backtest_origin: string; backtest_dates: string[]
}

const getJson = async <T,>(url: string): Promise<T> => {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${r.status}`)
  return r.json() as Promise<T>
}
export const loadCompanies = () => getJson<Company[]>('/data/index.json')
export const loadSeries = (symbol: string) => getJson<Series>(`/data/${encodeURIComponent(symbol)}.json`)
export const loadReport = () => getJson<Report>('/data/report.json')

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

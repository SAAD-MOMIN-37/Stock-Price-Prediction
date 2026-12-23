export interface Company { s: string; n: string; sector: string; last: number; p30: number; end: string }
export interface Series { s: string; n: string; sector: string; dates: string[]; hist: number[]; pred: number[] }

const getJson = async <T,>(url: string): Promise<T> => {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${r.status}`)
  return r.json() as Promise<T>
}
export const loadCompanies = () => getJson<Company[]>('/data/index.json')
export const loadSeries = (symbol: string) => getJson<Series>(`/data/${encodeURIComponent(symbol)}.json`)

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

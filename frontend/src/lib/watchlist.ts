import { useCallback, useEffect, useState } from 'react'

const KEY = 'trendlens.watchlist'
const read = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [] } catch { return [] }
}

/** Starred tickers, saved in this browser only. Kept in step across tabs. */
export function useWatchlist() {
  const [list, setList] = useState<string[]>(read)
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === KEY) setList(read()) }
    addEventListener('storage', on)
    return () => removeEventListener('storage', on)
  }, [])
  const toggle = useCallback((s: string) => setList(cur => {
    const next = cur.includes(s) ? cur.filter(x => x !== s) : [...cur, s]
    localStorage.setItem(KEY, JSON.stringify(next))
    return next
  }), [])
  return { list, has: (s: string) => list.includes(s), toggle }
}

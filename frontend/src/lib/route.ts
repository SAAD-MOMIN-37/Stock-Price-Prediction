import { useEffect, useState } from 'react'

export type Route = { page: 'home' } | { page: 'chart'; symbol: string } | { page: 'screener' } | { page: 'heatmap' } | { page: 'live'; symbol: string }

export function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/')
  if (parts[0] === 'chart') return { page: 'chart', symbol: (parts[1] || 'MSFT').toUpperCase() }
  if (parts[0] === 'screener') return { page: 'screener' }
  if (parts[0] === 'heatmap') return { page: 'heatmap' }
  if (parts[0] === 'live') return { page: 'live', symbol: (parts[1] || 'XAUUSDT').toUpperCase() }
  const old = new URLSearchParams(hash.slice(1)).get('s')  // links from the previous site: #s=AAPL
  if (old) return { page: 'chart', symbol: old.toUpperCase() }
  return { page: 'home' }
}

export const href = (r: Route) => r.page === 'chart' ? `#/chart/${r.symbol}` : r.page === 'live' ? `#/live/${r.symbol}` : r.page === 'screener' ? '#/screener' : r.page === 'heatmap' ? '#/heatmap' : '#/'

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(location.hash))
  useEffect(() => {
    const on = () => setRoute(parse(location.hash))
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return route
}

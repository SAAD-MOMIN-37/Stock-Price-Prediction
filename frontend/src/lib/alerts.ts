/** Price alerts, kept in this browser. They are checked whenever this page gets new prices. */
import { useCallback, useEffect, useState } from 'react'
import type { Row } from './data'

export interface Alert { id: number; s: string; dir: 'above' | 'below'; p: number; hit?: { p: number; date: string }; seen?: boolean }

/** Marks the alerts whose price has been reached. Returns the same list when nothing changed. */
export function check(list: Alert[], rows: Pick<Row, 's' | 'last' | 'date'>[]): Alert[] {
  if (!list.some(a => !a.hit)) return list
  const by = new Map(rows.map(r => [r.s, r]))
  let changed = false
  const next = list.map(a => {
    const r = a.hit ? undefined : by.get(a.s)
    if (!r || (a.dir === 'above' ? r.last < a.p : r.last > a.p)) return a
    changed = true
    return { ...a, hit: { p: r.last, date: r.date } }
  })
  return changed ? next : list
}

const KEY = 'tl.alerts'
const read = (): Alert[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
export function useAlerts(rows: Row[]) {
  const [list, setList] = useState<Alert[]>(read)
  useEffect(() => { if (rows.length) setList(xs => check(xs, rows)) }, [rows, list])
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* storage is off */ } }, [list])
  const add = useCallback((s: string, p: number, last: number) => setList(xs => [...xs, { id: Math.max(0, ...xs.map(a => a.id)) + 1, s, p, dir: p >= last ? 'above' : 'below' }]), [])
  const remove = useCallback((id: number) => setList(xs => xs.filter(a => a.id !== id)), [])
  const see = useCallback((id: number) => setList(xs => xs.map(a => a.id === id ? { ...a, seen: true } : a)), [])
  return { list, add, remove, see }
}

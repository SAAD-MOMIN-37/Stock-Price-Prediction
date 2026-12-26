/** A practice account with pretend money, kept in this browser. Orders fill at the last price on the site. */
import { useCallback, useEffect, useState } from 'react'

export const STAKE = 100_000
export interface Order { id: number; s: string; side: 'buy' | 'sell'; n: number; p: number; at: string; date: string; gain?: number }
export interface Account { cash: number; held: Record<string, { n: number; cost: number }>; log: Order[] }
export const blank = (): Account => ({ cash: STAKE, held: {}, log: [] })

/** Why an order cannot be placed, or an empty string when it can. */
export function problem(a: Account, side: 'buy' | 'sell', s: string, n: number, p: number): string {
  if (!Number.isInteger(n) || n < 1) return 'Enter a whole number of shares, 1 or more.'
  if (side === 'buy' && n * p > a.cash + 1e-6) return `You have cash for ${Math.floor(a.cash / p).toLocaleString('en-US')} shares.`
  const have = a.held[s]?.n ?? 0
  if (side === 'sell' && n > have) return have ? `You own ${have.toLocaleString('en-US')} shares.` : `You do not own any ${s}.`
  return ''
}

/** The account after an order. cost is the average price paid per share. */
export function place(a: Account, side: 'buy' | 'sell', s: string, n: number, p: number, date: string, at = new Date().toISOString()): Account {
  if (problem(a, side, s, n, p)) return a
  const held = { ...a.held }, had = held[s] ?? { n: 0, cost: 0 }
  const order: Order = { id: (a.log[0]?.id ?? 0) + 1, s, side, n, p, at, date }
  if (side === 'buy') held[s] = { n: had.n + n, cost: (had.n * had.cost + n * p) / (had.n + n) }
  else {
    order.gain = (p - had.cost) * n
    if (had.n === n) delete held[s]
    else held[s] = { n: had.n - n, cost: had.cost }
  }
  return { cash: a.cash + (side === 'buy' ? -1 : 1) * n * p, held, log: [order, ...a.log].slice(0, 500) }
}

const KEY = 'tl.practice'
const read = (): Account => {
  try { const a = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return a && typeof a.cash === 'number' && a.held && Array.isArray(a.log) ? a : blank() } catch { return blank() }
}
const write = (a: Account) => { try { localStorage.setItem(KEY, JSON.stringify(a)) } catch { /* storage is off: it lasts until the page closes */ } }
export function usePractice() {
  const [account, setAccount] = useState(read)
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === KEY) setAccount(read()) }
    addEventListener('storage', on)
    return () => removeEventListener('storage', on)
  }, [])
  const set = useCallback((a: Account) => { write(a); setAccount(a) }, [])
  return { account, set }
}

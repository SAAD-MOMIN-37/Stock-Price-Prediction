/** Tests simple buy-and-sell rules on past daily prices. A rule decides at a close and trades at the next open, so it
 *  never uses a price it could not have known. It is either fully in the stock or fully in cash. */
import { rsi, sma } from './indicators'

export type RuleKey = 'cross' | 'trend' | 'breakout' | 'dip'
export const RULES: { k: RuleKey; label: string; how: string }[] = [
  { k: 'cross', label: 'Average crossover', how: 'Buy when the 20-day average rises above the 50-day. Sell when it falls below.' },
  { k: 'trend', label: 'Above the 200-day', how: 'Own the stock while it closes above its 200-day average. Otherwise hold cash.' },
  { k: 'breakout', label: '20-day breakout', how: 'Buy on a close above the last 20 days’ highs. Sell on a close below the last 10 days’ lows.' },
  { k: 'dip', label: 'Buy the dip', how: 'Buy when RSI falls below 30. Sell when it is back above 55.' },
]
export const COST = 0.001        // paid on every buy and every sell
export const WARM_UP = 200       // days every rule needs before its first decision, so all are tested on the same days

export interface Trade { in: string; out: string | null; from: number; to: number; gain: number }
export interface Result {
  start: string; end: string; days: number; rule: number; hold: number; dropRule: number; dropHold: number
  trades: Trade[]; wins: number; invested: number; curve: number[]; holdCurve: number[]
}
interface Prices { t: string[]; o: number[]; h: number[]; l: number[]; c: number[] }

/** Whether the rule wants to own the stock after each close. */
export function wants(rule: RuleKey, x: Prices): boolean[] {
  const { c, h, l } = x, out = new Array<boolean>(c.length).fill(false)
  const a20 = sma(c, 20), a50 = sma(c, 50), a200 = sma(c, 200), r = rsi(c)
  for (let i = 1; i < c.length; i++) {
    if (rule === 'cross') out[i] = a20[i] > a50[i]
    else if (rule === 'trend') out[i] = c[i] > a200[i]
    else if (rule === 'breakout') {
      out[i] = out[i - 1]
      if (i >= 20 && c[i] > Math.max(...h.slice(i - 20, i))) out[i] = true
      else if (i >= 10 && c[i] < Math.min(...l.slice(i - 10, i))) out[i] = false
    } else {
      out[i] = out[i - 1]
      if (r[i] < 30) out[i] = true
      else if (r[i] > 55) out[i] = false
    }
  }
  return out
}

const drop = (xs: number[]) => { let top = 1, worst = 0; for (const x of xs) { top = Math.max(top, x); worst = Math.min(worst, x / top - 1) } return worst }

export function testRule(rule: RuleKey, x: Prices): Result | null {
  const n = x.c.length, start = WARM_UP
  if (n < start + 40) return null
  const want = wants(rule, x), trades: Trade[] = [], curve: number[] = [], holdCurve: number[] = []
  let cash = 1, shares = 0, inside = 0
  const held = 1 / (x.o[start] * (1 + COST))
  for (let i = start; i < n; i++) {
    if (want[i - 1] && !shares) {
      const p = x.o[i] * (1 + COST)
      shares = cash / p; cash = 0
      trades.push({ in: x.t[i], out: null, from: p, to: p, gain: 0 })
    } else if (!want[i - 1] && shares) {
      const p = x.o[i] * (1 - COST), d = trades[trades.length - 1]
      cash = shares * p; shares = 0
      d.out = x.t[i]; d.to = p; d.gain = p / d.from - 1
    }
    if (shares) inside++
    curve.push(cash + shares * x.c[i]); holdCurve.push(held * x.c[i])
  }
  const open = trades[trades.length - 1]
  if (open && !open.out) { open.to = x.c[n - 1]; open.gain = open.to / open.from - 1 }
  return {
    start: x.t[start], end: x.t[n - 1], days: n - start, rule: curve[curve.length - 1] - 1, hold: holdCurve[holdCurve.length - 1] - 1,
    dropRule: drop(curve), dropHold: drop(holdCurve), trades, wins: trades.filter(d => d.gain > 0).length, invested: inside / (n - start), curve, holdCurve,
  }
}

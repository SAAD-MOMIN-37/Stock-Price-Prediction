/** Same formulas as backend/app/indicators.py. Arrays are oldest first; NaN until there is enough history. */
export function sma(x: number[], n: number): number[] {
  const out = new Array<number>(x.length).fill(NaN)
  let sum = 0
  for (let i = 0; i < x.length; i++) {
    sum += x[i]
    if (i >= n) sum -= x[i - n]
    if (i >= n - 1) out[i] = sum / n
  }
  return out
}

export function ema(x: number[], n: number): number[] {
  const out = new Array<number>(x.length).fill(NaN)
  if (x.length < n) return out
  const k = 2 / (n + 1)
  out[n - 1] = x.slice(0, n).reduce((a, b) => a + b, 0) / n
  for (let i = n; i < x.length; i++) out[i] = x[i] * k + out[i - 1] * (1 - k)
  return out
}

export function rsi(x: number[], n = 14): number[] {
  const out = new Array<number>(x.length).fill(NaN)
  if (x.length <= n) return out
  let g = 0, l = 0
  for (let i = 1; i <= n; i++) { const d = x[i] - x[i - 1]; g += Math.max(d, 0); l += Math.max(-d, 0) }
  g /= n; l /= n
  for (let i = n; i < x.length; i++) {
    if (i > n) {
      const d = x[i] - x[i - 1]
      g = (g * (n - 1) + Math.max(d, 0)) / n
      l = (l * (n - 1) + Math.max(-d, 0)) / n
    }
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l)
  }
  return out
}

export function macd(x: number[], fast = 12, slow = 26, signal = 9) {
  const f = ema(x, fast), s = ema(x, slow)
  const line = x.map((_, i) => f[i] - s[i])
  const first = line.findIndex(Number.isFinite)
  const sig = new Array<number>(x.length).fill(NaN)
  if (first >= 0) ema(line.slice(first), signal).forEach((v, i) => { sig[first + i] = v })
  return { line, signal: sig, hist: line.map((v, i) => v - sig[i]) }
}

export function bollinger(x: number[], n = 20, k = 2) {
  const mid = sma(x, n)
  const upper = new Array<number>(x.length).fill(NaN), lower = new Array<number>(x.length).fill(NaN)
  for (let i = n - 1; i < x.length; i++) {
    let v = 0
    for (let j = i - n + 1; j <= i; j++) v += (x[j] - mid[i]) ** 2
    const sd = Math.sqrt(v / n)
    upper[i] = mid[i] + k * sd; lower[i] = mid[i] - k * sd
  }
  return { mid, upper, lower }
}

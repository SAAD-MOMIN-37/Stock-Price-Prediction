export const money = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const pctChange = (from: number, to: number) => (to / from - 1) * 100
export const longDate = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
export const shortDate = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const pct = (v: number | null | undefined, digits = 1, sign = true) =>
  v == null || !Number.isFinite(v) ? '–' : `${sign && v > 0 ? '+' : ''}${(v * 100).toFixed(digits)}%`
export const tone = (v: number | null | undefined) => v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : ''
export const compact = (v: number | null | undefined) =>
  v == null ? '–' : v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}K` : `${v}`
export const nyTime = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })

export interface Box { x: number; y: number; w: number; h: number }

/** Squarified treemap (Bruls, Huizing and van Wijk): boxes whose areas follow the values, kept as square as possible.
 *  Values must be sorted from large to small. */
export function treemap(values: number[], area: Box): Box[] {
  const total = values.reduce((a, b) => a + b, 0)
  const out: Box[] = []
  if (!total || area.w <= 0 || area.h <= 0) return values.map(() => ({ x: area.x, y: area.y, w: 0, h: 0 }))
  const sizes = values.map(v => (v / total) * area.w * area.h)
  let { x, y, w, h } = area
  let i = 0
  const worst = (sum: number, big: number, small: number, side: number) =>
    Math.max((side * side * big) / (sum * sum), (sum * sum) / (side * side * small))
  while (i < sizes.length) {
    const side = Math.min(w, h)
    let end = i + 1, sum = sizes[i]
    while (end < sizes.length && worst(sum + sizes[end], sizes[i], sizes[end], side) <= worst(sum, sizes[i], sizes[end - 1], side)) sum += sizes[end++]
    const thick = side > 0 ? sum / side : 0
    let at = 0
    for (; i < end; i++) {
      const len = thick > 0 ? sizes[i] / thick : 0
      out.push(w >= h ? { x, y: y + at, w: thick, h: len } : { x: x + at, y, w: len, h: thick })
      at += len
    }
    if (w >= h) { x += thick; w = Math.max(0, w - thick) } else { y += thick; h = Math.max(0, h - thick) }
  }
  return out
}

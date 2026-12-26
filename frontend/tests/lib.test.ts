import assert from 'node:assert/strict'
import test from 'node:test'
import { check } from '../src/lib/alerts'
import { Book, niceStep } from '../src/lib/book'
import { findGaps, findLevels } from '../src/lib/levels'
import { blank, place, problem, STAKE } from '../src/lib/practice'
import { COST, RULES, testRule, wants, WARM_UP } from '../src/lib/rules'

const day = (i: number) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10)
const candles = (c: number[], wick = 0.5) => ({ t: c.map((_, i) => day(i)), o: c.map((v, i) => i ? c[i - 1] : v), h: c.map((v, i) => Math.max(v, i ? c[i - 1] : v) + wick), l: c.map((v, i) => Math.min(v, i ? c[i - 1] : v) - wick), c })
const wave = (n: number) => candles(Array.from({ length: n }, (_, i) => 100 + 10 * Math.sin(i / 8)))

test('levels sit where a wave keeps turning', () => {
  const xs = findLevels(wave(300))
  assert.ok(xs.some(l => Math.abs(l.price - 110.5) < 0.6 && l.touches >= 3))
  assert.ok(xs.some(l => Math.abs(l.price - 89.5) < 0.6 && l.touches >= 3))
  assert.deepEqual(findLevels(wave(6)), [])
})

test('a gap is kept until it is traded through, and shrinks when partly filled', () => {
  const x = candles([10, 10, 10, 20, 20, 20], 0.1)
  x.o[3] = 19.9; x.l[3] = 19.8  // opens away from the last close
  const [g, ...rest] = findGaps(x)
  assert.equal(rest.length, 0)
  assert.ok(g.up && Math.abs(g.low - 10.1) < 1e-9 && Math.abs(g.high - 19.9) < 1e-9)
  x.l[5] = 15
  assert.equal(findGaps(x)[0].high, 15)
  x.l[5] = 9
  assert.equal(findGaps(x).length, 0)
})

test('a rule trades at the open after its signal and pays costs', () => {
  const c = [...Array(WARM_UP + 10).fill(100), ...Array.from({ length: 60 }, (_, i) => 101 + i)]
  const x = candles(c), r = testRule('trend', x)!, i = wants('trend', x).indexOf(true)
  assert.equal(r.trades.length, 1)
  assert.equal(r.trades[0].in, x.t[i + 1])
  assert.ok(Math.abs(r.trades[0].from - x.o[i + 1] * (1 + COST)) < 1e-9)
  assert.ok(Math.abs(r.rule - (c[c.length - 1] / r.trades[0].from - 1)) < 1e-9)
})

test('later prices never change earlier decisions', () => {
  const full = wave(420), cut = 320
  const part = { t: full.t.slice(0, cut), o: full.o.slice(0, cut), h: full.h.slice(0, cut), l: full.l.slice(0, cut), c: full.c.slice(0, cut) }
  for (const { k } of RULES) assert.deepEqual(wants(k, full).slice(0, cut), wants(k, part))
})

test('too little history gives no result', () => assert.equal(testRule('cross', wave(210)), null))

test('the practice account keeps its books straight', () => {
  let a = place(blank(), 'buy', 'AAA', 100, 50, '2026-01-02')
  a = place(a, 'buy', 'AAA', 100, 70, '2026-01-03')
  assert.deepEqual(a.held.AAA, { n: 200, cost: 60 })
  a = place(a, 'sell', 'AAA', 200, 65, '2026-01-04')
  assert.equal(a.log[0].gain, 1000)
  assert.equal(a.cash, STAKE + 1000)
  assert.equal(a.held.AAA, undefined)
  assert.ok(problem(a, 'sell', 'AAA', 1, 65))
  assert.ok(problem(a, 'buy', 'AAA', 1e6, 65))
  assert.ok(problem(a, 'buy', 'AAA', 1.5, 65))
  assert.equal(place(a, 'buy', 'AAA', 1e6, 65, ''), a)
})

test('an alert fires once, on the right side of its price', () => {
  const list = [{ id: 1, s: 'AAA', dir: 'above' as const, p: 10 }, { id: 2, s: 'AAA', dir: 'below' as const, p: 5 }]
  const row = (last: number) => [{ s: 'AAA', last, date: '2026-01-02' }]
  assert.equal(check(list, row(7)), list)
  const hit = check(list, row(11))
  assert.equal(hit[0].hit?.p, 11)
  assert.equal(hit[1].hit, undefined)
  assert.equal(check(hit, row(12)), hit)
})

test('the order book follows its changes and notices a missed one', () => {
  const b = new Book(), d = (U: number, u: number, pu: number, bid: [string, string][]) => ({ U, u, pu, b: bid, a: [] })
  b.push(d(8, 10, 7, [['99', '9']]))          // older than the copy: ignored
  b.push(d(11, 13, 10, [['99', '4']]))        // spans the copy: applied
  assert.ok(b.reset({ lastUpdateId: 12, bids: [['99', '1'], ['98', '2']], asks: [['101', '3']] }))
  assert.equal(b.bids.get(99), 4)
  assert.ok(b.push(d(14, 15, 13, [['98', '0'], ['99.5', '1']])))
  assert.equal(b.bids.has(98), false)
  assert.deepEqual(b.best(), { bid: 99.5, ask: 101 })
  assert.deepEqual([...b.bins(1).size], [0, 5, 0, 3])
  assert.equal(b.push(d(20, 21, 19, [])), false)
  assert.equal(b.ready, false)
})

test('a copy older than the changes still held is refused', () => {
  const b = new Book()
  b.push({ U: 20, u: 22, pu: 19, b: [], a: [] })
  assert.equal(b.reset({ lastUpdateId: 5, bids: [['1', '1']], asks: [['2', '1']] }), false)
})

test('price steps are round', () => { assert.equal(niceStep(30, 130), 0.5); assert.equal(niceStep(100, 100), 1) })

test('a copy newer than every change so far does not count as a missed change', () => {
  const b = new Book(), d = (U: number, u: number, pu: number) => ({ U, u, pu, b: [] as [string, string][], a: [] as [string, string][] })
  b.push(d(1, 5, 0))
  assert.ok(b.reset({ lastUpdateId: 8, bids: [['1', '1']], asks: [['2', '1']] }))
  assert.ok(b.push(d(6, 10, 5)))
  assert.ok(b.push(d(11, 12, 10)))
  assert.equal(b.push(d(20, 22, 19)), false)
})

import { useEffect, useMemo, useRef, useState } from 'react'
import { suggest, type Row } from '../lib/data'
import { money, pct, tone } from '../lib/format'

export interface Action { label: string; hint: string; run: () => void }
interface Props { rows: Row[]; actions: Action[]; onOpen: (s: string) => void; onClose: () => void }

/** Search for a company, a page or a setting from anywhere. Opened with Ctrl+K or the search button. */
export default function Palette({ rows, actions, onOpen, onClose }: Props) {
  const box = useRef<HTMLDialogElement>(null), list = useRef<HTMLUListElement>(null)
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  useEffect(() => { box.current?.showModal() }, [])
  const items = useMemo(() => {
    const n = q.trim().toLowerCase()
    const found = suggest(rows, q).slice(0, n ? 8 : 6).map(r => ({ key: r.s, row: r, run: () => onOpen(r.s) }))
    const acts = actions.filter(a => !n || a.label.toLowerCase().includes(n)).map(a => ({ key: a.label, act: a, run: a.run }))
    return [...found, ...acts] as { key: string; row?: Row; act?: Action; run: () => void }[]
  }, [rows, actions, q, onOpen])
  useEffect(() => setAt(0), [q])
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [at])
  const pick = (i: number) => { const x = items[i]; if (x) { onClose(); x.run() } }
  return (
    <dialog className="pal" ref={box} aria-label="Search" onClose={onClose} onClick={e => { if (e.target === box.current) onClose() }}>
      <input autoFocus role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={items[at] && `pal-${at}`} aria-label="Company, ticker or page"
        placeholder="Company, ticker or page" value={q} onChange={e => setQ(e.target.value)} autoComplete="off" spellCheck={false}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt(a => items.length ? (a + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length : 0) }
          if (e.key === 'Enter') { e.preventDefault(); pick(at) }
        }} />
      <ul id="pal-list" role="listbox" ref={list}>
        {items.map((x, i) => (
          <li key={x.key} id={`pal-${i}`} role="option" aria-selected={i === at} onMouseMove={() => setAt(i)} onClick={() => pick(i)}>
            {x.row ? <><b>{x.row.s}</b><span>{x.row.n}</span><em>{money(x.row.last)}</em><em className={tone(x.row.r1d)}>{pct(x.row.r1d, 2)}</em></>
              : <><b className="pal-act">{x.act!.label}</b><span>{x.act!.hint}</span></>}
          </li>
        ))}
        {!items.length && <li className="pal-none">Nothing matches “{q}”.</li>}
      </ul>
    </dialog>
  )
}

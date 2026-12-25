import { useEffect, useMemo, useRef, useState } from 'react'
import type { Company } from '../lib/data'

interface Props { companies: Company[]; selected: string; onSelect: (s: string) => void }

export default function CompanyList({ companies, selected, onSelect }: Props) {
  const [query, setQuery] = useState('')
  const list = useRef<HTMLUListElement>(null)
  // Scroll only the list, never the page.
  useEffect(() => {
    const ul = list.current, el = ul?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!ul || !el) return
    const top = el.offsetTop - ul.offsetTop
    if (top < ul.scrollTop || top + el.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTop = top - ul.clientHeight / 2
  }, [selected, companies.length])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? companies.filter(c => c.s.toLowerCase().startsWith(q) || c.n.toLowerCase().includes(q)) : companies
  }, [companies, query])
  return (
    <aside className="rail" aria-label="Companies">
      <label className="search">
        <span className="sr">Find a company</span>
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a company or ticker" autoComplete="off" />
      </label>
      <p className="count">{companies.length ? `${shown.length} of ${companies.length} companies, with their likely 30-day swing` : "Loading companies…"}</p>
      <ul className="tickers" ref={list}>
        {shown.map(c => {
          const swing = ((c.h30 - c.l30) / 2 / c.last) * 100
          return (
            <li key={c.s}>
              <button aria-current={c.s === selected} onClick={() => onSelect(c.s)}>
                <span className="tk">{c.s}</span>
                <span className="nm">{c.n}</span>
                <span className="mv" title="Likely swing either way over 30 trading days">±{swing.toFixed(1)}%</span>
              </button>
            </li>
          )
        })}
        {companies.length > 0 && shown.length === 0 && <li className="empty">No company or ticker matches “{query}”.</li>}
      </ul>
    </aside>
  )
}

import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Nav from '../components/Nav.jsx'
import Cover from '../components/Cover.jsx'
import GameSearch from '../components/GameSearch.jsx'
import { api } from '../api.js'
import { C, ui, money, STORE_TYPE_LABEL } from '../ui.js'

// browse / search every game we have, filtered by tag (mod, vr,
// obscure...) and store type (pc, mobile...). filters live in the url
// like on the dashboard, so links like /browse?tag=mod work.

const QUICK_TAGS = ['mod', 'vr', 'co-op', 'obscure']

export default function Browse() {
  const [params, setParams] = useSearchParams()
  const q         = params.get('q') || ''
  const tag       = params.get('tag') || ''
  const storeType = params.get('store_type') || ''
  const [results, setResults] = useState(null)
  const [error, setError]     = useState('')

  const update = (changes) => {
    const next = new URLSearchParams(params)
    Object.entries(changes).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)))
    setParams(next, { replace: true })
  }

  useEffect(() => {
    setError('')
    if (q.trim().length < 2 && !tag && !storeType) { setResults(null); return }
    const qs = new URLSearchParams()
    if (q.trim()) qs.set('q', q.trim())
    if (tag) qs.set('tag', tag)
    if (storeType) qs.set('store_type', storeType)
    api(`/api/search?${qs}`).then((d) => setResults(d.results)).catch((e) => setError(e.message))
  }, [q, tag, storeType])

  return (
    <div style={ui.page}>
      <Nav />
      <div style={ui.body}>
        <div style={{ margin: '1rem 0 1.5rem' }}>
          <h1 style={ui.h1}>Browse games</h1>
          <p style={ui.sub}>Search everything we track, including mods and games people added themselves.</p>
        </div>

        <div style={{ ...ui.row, marginBottom: '1.5rem' }}>
          <GameSearch initial={q} onSearch={(text) => update({ q: text })} placeholder="Search by title" style={{ flex: '1 1 280px' }} />
          <select style={{ ...ui.input, height: 36, padding: '0 0.6rem' }} value={storeType} onChange={(e) => update({ store_type: e.target.value })} aria-label="Store type">
            <option value="">All stores</option>
            {Object.entries(STORE_TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select style={{ ...ui.input, height: 36, padding: '0 0.6rem' }} value={tag} onChange={(e) => update({ tag: e.target.value })} aria-label="Tag">
            <option value="">Any tag</option>
            {[...new Set([...QUICK_TAGS, ...(tag ? [tag] : [])])].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>

        {error && <p style={ui.error}>{error}</p>}
        {results === null && !error && <p style={ui.muted}>Type at least 2 letters, or pick a store type or tag.</p>}

        {results && (
          <div style={{ borderBottom: `1px solid ${C.border}` }}>
            {results.map((g) => (
              <Link key={g.game_id} to={`/games/${g.game_id}`} className="gb-row" style={s.result}>
                <Cover game={g} width={40} />
                <span style={{ color: C.text, fontWeight: 600, flex: 1, minWidth: 0 }}>{g.title}</span>
                {g.on_watchlist && <span className="gb-hide-phone" style={ui.tag}>watching</span>}
                <span className="gb-hide-phone" style={{ ...ui.muted, width: 80, textAlign: 'right' }}>{g.stores_found} {g.stores_found === 1 ? 'store' : 'stores'}</span>
                <span style={{ color: C.text, fontWeight: 700, textAlign: 'right' }} className="gb-price">
                  {g.best_price != null ? <>{money(g.best_price)} <span className="gb-store" style={ui.muted}>on {g.best_store}</span></> : <span style={ui.muted}>no price yet</span>}
                </span>
              </Link>
            ))}
            {results.length === 0 && <p style={ui.muted}>Nothing found.</p>}
          </div>
        )}

        <p style={{ ...ui.muted, marginTop: '2rem' }}>
          Can't find it? <Link to="/games/new" style={ui.link}>Add it yourself</Link>. Mods, obscure or delisted games are all welcome.
        </p>
      </div>
    </div>
  )
}

const s = {
  result: { display: 'flex', alignItems: 'center', gap: '1rem', borderTop: `1px solid ${C.border}`, padding: '0.55rem 0.4rem', textDecoration: 'none', fontSize: '1rem', fontVariantNumeric: 'tabular-nums' },
}

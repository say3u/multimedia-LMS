import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import Nav from '../components/Nav.jsx'
import Cover from '../components/Cover.jsx'
import KeyArt from '../components/KeyArt.jsx'
import GameSearch from '../components/GameSearch.jsx'
import { api } from '../api.js'
import { C, ui, money, STORE_TYPE_LABEL } from '../ui.js'

// the catalogue: filters on the left, games on the right. with nothing
// picked it starts with the biggest discounts. everything lives in the url
// so links like /browse?tag=mod and the back button work.

const SORTS = [['popular', 'Most popular'], ['discount', 'Biggest discount'], ['price_asc', 'Lowest price'],
               ['price_desc', 'Highest price'], ['new', 'Newest'], ['name', 'Name A–Z']]
const PRICES = [['', 'Any price'], ['5', 'Under $5'], ['10', 'Under $10'], ['20', 'Under $20'], ['40', 'Under $40']]
const FILTERS = ['q', 'genre', 'tag', 'store_type', 'max_price', 'on_sale']

export default function Browse() {
  const [params, setParams] = useSearchParams()
  const get   = (k) => params.get(k) || ''
  const page  = Number(get('page')) || 1
  const sort  = get('sort') || 'popular'
  const plain = FILTERS.every((k) => !get(k)) && sort === 'popular' && page === 1

  const [data, setData]       = useState(null)
  const [deals, setDeals]     = useState([])
  const [options, setOptions] = useState({ genres: [], tags: [], store_types: [] })
  const [error, setError]     = useState('')
  const [showFilters, setShowFilters] = useState(false)  // phones only

  const set = (changes) => {
    const next = new URLSearchParams(params)
    next.delete('page')
    Object.entries(changes).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)))
    setParams(next)
  }
  const goPage = (n) => { set({ page: n > 1 ? String(n) : '' }); window.scrollTo(0, 0) }

  useEffect(() => { api('/api/browse/filters').then(setOptions).catch(() => {}) }, [])

  useEffect(() => {
    let stale = false
    setError('')
    api(`/api/browse?${params}`)
      .then((d) => { if (!stale) setData(d) })
      .catch((e) => { if (!stale) setError(e.message) })
    return () => { stale = true }
  }, [params])

  useEffect(() => {
    if (plain) api('/api/browse?on_sale=1&sort=discount').then((d) => setDeals(d.games.slice(0, 5))).catch(() => {})
  }, [plain])

  const picked = FILTERS.filter(get)
  const title = get('q') ? `Results for “${get('q')}”` : get('on_sale') ? 'On sale' : 'All games'

  return (
    <div style={ui.page}>
      <Nav />
      {plain && deals[0] && <Feature g={deals[0]} />}
      <div style={{ ...ui.body, maxWidth: 1320 }}>
        <div className="gb-phone-search"><GameSearch /></div>

        {plain && deals.length > 1 && (
          <section style={{ margin: '1.25rem 0 2.5rem' }}>
            <div style={s.bar}>
              <h2 style={{ ...ui.h1, fontSize: '1.6rem' }}>More deals</h2>
              <button style={s.textBtn} onClick={() => set({ on_sale: '1', sort: 'discount' })}>See all deals</button>
            </div>
            <div className="gb-deals">{deals.slice(1).map((g) => <Deal key={g.game_id} g={g} />)}</div>
          </section>
        )}

        <div className="gb-browse">
          <aside>
            <button type="button" className="gb-filter-toggle" style={ui.ghost} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
              {showFilters ? 'Hide filters' : `Filters${picked.length ? ` (${picked.length})` : ''}`}
            </button>
            <div className={showFilters ? 'gb-filters open' : 'gb-filters'}>
              <label style={s.check}>
                <input type="checkbox" checked={get('on_sale') === '1'} onChange={(e) => set({ on_sale: e.target.checked ? '1' : '' })} style={{ accentColor: C.green }} />
                On sale only
              </label>
              <Group title="Price">
                {PRICES.map(([v, l]) => <Option key={v} on={get('max_price') === v} onClick={() => set({ max_price: v })}>{l}</Option>)}
              </Group>
              <Group title="Store type">
                <Option on={!get('store_type')} onClick={() => set({ store_type: '' })}>Any store</Option>
                {options.store_types.map((t) => (
                  <Option key={t.name} count={t.games} on={get('store_type') === t.name} onClick={() => set({ store_type: t.name })}>{STORE_TYPE_LABEL[t.name] || t.name}</Option>
                ))}
              </Group>
              <Group title="Genre">
                <Option on={!get('genre')} onClick={() => set({ genre: '' })}>Any genre</Option>
                {options.genres.slice(0, 12).map((g) => (
                  <Option key={g.name} count={g.games} on={get('genre') === g.name} onClick={() => set({ genre: g.name })}>{g.name}</Option>
                ))}
              </Group>
              {(options.tags.length > 0 || get('tag')) && (
                <Group title="Tag">
                  <Option on={!get('tag')} onClick={() => set({ tag: '' })}>Any tag</Option>
                  {options.tags.map((t) => <Option key={t.name} count={t.games} on={get('tag') === t.name} onClick={() => set({ tag: t.name })}>{t.name}</Option>)}
                </Group>
              )}
            </div>
          </aside>

          <main style={{ minWidth: 0 }}>
            <div style={s.bar}>
              <h1 style={{ ...ui.h1, fontSize: '1.6rem' }}>
                {title} {data && <span style={s.count}>{data.total}</span>}
              </h1>
              <div style={{ ...ui.row, gap: '1.2rem' }}>
                {picked.length > 0 && <button style={s.textBtn} onClick={() => setParams({})}>Clear filters</button>}
                <select style={{ ...ui.input, height: 38, padding: '0 0.6rem' }} value={sort} onChange={(e) => set({ sort: e.target.value === 'popular' ? '' : e.target.value })} aria-label="Sort by">
                  {SORTS.map(([v, l]) => <option key={v} value={v}>{v === 'popular' && get('q') ? 'Best match' : l}</option>)}
                </select>
              </div>
            </div>

            {error && <p style={ui.error}>{error}</p>}
            {data && data.games.length > 0 && <div className="gb-grid">{data.games.map((g) => <Card key={g.game_id} g={g} />)}</div>}
            {data && data.games.length === 0 && (
              <p style={{ ...ui.muted, padding: '2rem 0' }}>No games match{picked.length > 1 ? ' all of those filters' : ''}.</p>
            )}

            {data?.pages > 1 && (
              <div style={{ ...ui.row, justifyContent: 'center', marginTop: '2.5rem' }}>
                <button style={{ ...ui.ghost, opacity: page > 1 ? 1 : 0.4 }} disabled={page <= 1} onClick={() => goPage(page - 1)}>Previous</button>
                <span style={ui.muted}>Page {page} of {data.pages}</span>
                <button style={{ ...ui.ghost, opacity: page < data.pages ? 1 : 0.4 }} disabled={page >= data.pages} onClick={() => goPage(page + 1)}>Next</button>
              </div>
            )}

            {get('q') && <OnSteam q={get('q')} />}
            <p style={{ ...ui.muted, marginTop: '2.5rem' }}>
              Not on any store? <Link to="/games/new" style={ui.link}>Add a game or mod yourself</Link>
            </p>
          </main>
        </div>
      </div>
    </div>
  )
}

function Group({ title, children }) {
  return <div style={{ marginTop: '1.5rem' }}><h3 style={{ ...ui.h2, fontSize: '1rem', margin: '0 0 0.35rem' }}>{title}</h3>{children}</div>
}

function Option({ on, count, onClick, children }) {
  return (
    <button type="button" className="gb-option" style={{ ...s.option, ...(on ? s.optionOn : {}) }} aria-pressed={on} onClick={onClick}>
      <span>{children}</span>{count != null && <span style={s.num}>{count}</span>}
    </button>
  )
}

function Price({ g, big }) {
  if (g.best_price == null) return <span style={ui.muted}>No price yet</span>
  const off = g.discount_percent > 0
  return (
    <span style={{ display: 'flex', alignItems: 'baseline', gap: '0.45rem', flexWrap: 'wrap', fontVariantNumeric: 'tabular-nums' }}>
      <span className="gb-price-now" style={{ fontSize: big ? '1.35rem' : '1.1rem', color: C.text }}>{g.best_price === 0 ? 'Free' : money(g.best_price)}</span>
      {off && <span style={s.was}>{money(g.regular_price)}</span>}
      {off && <span className="gb-off" style={{ fontSize: '0.9rem' }}>−{g.discount_percent}%</span>}
    </span>
  )
}

function Card({ g }) {
  return (
    <Link to={`/games/${g.game_id}`} className="gb-card" style={s.card}>
      <Cover game={g} width="100%" />
      <span style={s.cardTitle}>{g.title}</span>
      <Price g={g} />
      <span style={s.small}>{g.my_status === 'want_to_play' ? 'On your watchlist' : g.my_status ? 'In your library' : g.store ? `on ${g.store}` : g.base_game_id ? 'Mod' : ''}</span>
    </Link>
  )
}

function Feature({ g }) {
  return (
    <section className="gb-hero" aria-label="Biggest discount right now">
      <KeyArt game={g} />
      <div className="gb-hero-in gb-feature">
        <p style={{ color: '#c9d0cc', margin: 0 }}>Biggest discount right now</p>
        <h2>{g.title}</h2>
        <div style={{ margin: '0.25rem 0 0.75rem', fontSize: '1.15rem' }}><Price g={g} big /></div>
        <Link className="gb-btn" to={`/games/${g.game_id}`}>View deal</Link>
      </div>
    </section>
  )
}

function Deal({ g }) {
  return (
    <Link to={`/games/${g.game_id}`} className="gb-card" style={s.card}>
      <Cover game={{ ...g, icon_url: g.banner_url || g.icon_url }} width="100%" style={{ aspectRatio: '460/215' }} />
      <span style={s.cardTitle}>{g.title}</span>
      <Price g={g} big />
    </Link>
  )
}

// games steam has for this search that we don't have yet
function OnSteam({ q }) {
  const navigate = useNavigate()
  const [games, setGames]   = useState([])
  const [adding, setAdding] = useState(null)
  const [error, setError]   = useState('')

  useEffect(() => {
    let stale = false
    setGames([]); setError('')
    api(`/api/suggest?q=${encodeURIComponent(q)}`)
      .then((d) => { if (!stale) setGames(d.games.filter((g) => !g.game_id)) }).catch(() => {})
    return () => { stale = true }
  }, [q])

  const add = async (g) => {
    setAdding(g.steam_appid); setError('')
    try { navigate(`/games/${(await api('/api/games/import', { method: 'POST', body: { steam_appid: g.steam_appid } })).game_id}`) }
    catch (e) { setError(e.message); setAdding(null) }
  }

  if (!games.length) return null
  return (
    <section style={{ ...ui.section, marginTop: '2.5rem' }}>
      <h2 style={ui.h2}>Also on Steam</h2>
      {games.map((g) => (
        <div key={g.steam_appid} style={s.steamRow}>
          {g.image && <img src={g.image} alt="" style={{ width: 104, height: 48, objectFit: 'cover', borderRadius: 2 }} />}
          <span style={{ flex: 1, minWidth: 0, color: C.text }}>{g.title}</span>
          <span className="gb-hide-phone" style={ui.muted}>{g.price != null && money(g.price)}</span>
          <button style={ui.ghost} disabled={adding !== null} onClick={() => add(g)}>{adding === g.steam_appid ? 'Adding…' : 'Track this'}</button>
        </div>
      ))}
      {error && <p style={ui.error}>{error}</p>}
    </section>
  )
}

const s = {
  bar:       { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1.1rem' },
  count:     { color: C.muted, fontSize: '1.1rem', fontWeight: 400, marginLeft: '0.3rem' },
  textBtn:   { background: 'none', border: 'none', color: C.green, fontSize: '0.95rem', cursor: 'pointer', padding: 0 },
  check:     { display: 'flex', alignItems: 'center', gap: '0.55rem', color: C.text, cursor: 'pointer' },
  option:    { display: 'flex', justifyContent: 'space-between', width: '100%', background: 'none', border: 'none', padding: '0.28rem 0', color: C.muted, fontSize: '0.95rem', textAlign: 'left', cursor: 'pointer' },
  optionOn:  { color: C.green, fontWeight: 600 },
  num:       { color: '#6c7571', fontWeight: 400, fontVariantNumeric: 'tabular-nums' },
  card:      { display: 'flex', flexDirection: 'column', gap: '0.15rem', textDecoration: 'none', minWidth: 0 },
  cardTitle: { color: C.text, fontWeight: 500, marginTop: '0.45rem', lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  was:       { color: C.muted, fontSize: '0.9rem', textDecoration: 'line-through' },
  small:     { color: C.muted, fontSize: '0.88rem', minHeight: '1.3em' },
  steamRow:  { display: 'flex', alignItems: 'center', gap: '1rem', padding: '0.5rem 0' },
}

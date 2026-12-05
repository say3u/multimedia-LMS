import { useEffect, useState, useCallback, useMemo } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import Nav from '../components/Nav.jsx'
import Cover from '../components/Cover.jsx'
import KeyArt from '../components/KeyArt.jsx'
import GameSearch from '../components/GameSearch.jsx'
import AddGameModal from '../components/AddGameModal.jsx'
import DashboardControls from '../components/DashboardControls.jsx'

const TAB_STATUSES = {
  Watchlist:   ['want_to_play'],
  'My Library': ['backlog', 'playing', 'completed'],
}

const STATUS_LABEL = {
  want_to_play: 'Want to Play',
  backlog:      'Own it, not played yet',
  playing:      'Playing',
  completed:    'Completed',
}

export default function Dashboard() {
  const navigate             = useNavigate()
  const [user, setUser]      = useState(JSON.parse(localStorage.getItem('user') || 'null'))
  const [searchParams, setSearchParams] = useSearchParams()
  const tab                  = searchParams.get('tab') || 'Watchlist'
  const [showAddGame, setShowAddGame] = useState(false)
  const [games, setGames]    = useState([])
  const [loading, setLoading] = useState(true)

  /* filter/sort state lives in URL so it survives refresh */
  const search            = searchParams.get('q') || ''
  const sort              = searchParams.get('sort') || 'recently_added'
  const selectedPlatforms = useMemo(() => {
    const p = searchParams.get('platform'); return p ? p.split(',') : []
  }, [searchParams])
  const filterSale        = searchParams.get('sale') === '1'

  const updateParams = useCallback((updates) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      Object.entries(updates).forEach(([k, v]) => {
        const empty = v === '' || v === null || v === false || (Array.isArray(v) && v.length === 0)
        if (empty) next.delete(k)
        else next.set(k, Array.isArray(v) ? v.join(',') : v === true ? '1' : String(v))
      })
      return next
    }, { replace: true })
  }, [setSearchParams])

  useEffect(() => {
    const token = localStorage.getItem('token')
    if (!token) { navigate('/login'); return }
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => {
        if (res.status === 401 || res.status === 422) {
          localStorage.removeItem('token')
          localStorage.removeItem('user')
          navigate('/login')
          return null
        }
        return res.json()
      })
      .then((data) => {
        if (data?.user && localStorage.getItem('token') === token) {
          localStorage.setItem('user', JSON.stringify(data.user))
          setUser(data.user)
        }
      })
      .catch(() => {})
  }, [navigate])

  const fetchGames = useCallback(() => {
    const token    = localStorage.getItem('token')
    const statuses = TAB_STATUSES[tab] || []
    const qs       = statuses.map((s) => `status=${s}`).join('&')
    setLoading(true)
    fetch(`/api/games/user-games?${qs}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((data) => { setGames(data.user_games || []); setLoading(false) })
      .catch(() => setLoading(false))
  }, [tab])

  useEffect(() => { if (user) fetchGames() }, [user, fetchGames])

  // the best deal on your list gets the big spot at the top
  const top = tab === 'Watchlist'
    ? [...games].filter(g => g.price_info?.discount_percent > 0)
        .sort((a, b) => b.price_info.discount_percent - a.price_info.discount_percent)[0]
    : null

  const addLabel = tab === 'Watchlist' ? 'Add to Watchlist' : 'Add to Library'

  const onSaleCount = games.filter(g => g.price_info?.discount_percent > 0).length
  const emptyText   = tab === 'Watchlist' ? 'Add games to get price alerts.' : 'Add games to keep track of what you own.'

  const platformOptions = useMemo(() =>
    [...new Set(games.map(g => g.price_info?.platform).filter(Boolean))].sort()
      .map(p => ({ value: p, label: shortStore(p) }))
  , [games])

  const displayGames = useMemo(() => {
    let list = [...games]
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      list = list.filter(g => g.game.title.toLowerCase().includes(q))
    }
    if (filterSale)              list = list.filter(g => g.price_info?.discount_percent > 0)
    if (selectedPlatforms.length) list = list.filter(g => selectedPlatforms.includes(g.price_info?.platform))
    switch (sort) {
      case 'discount':   list.sort((a, b) => (b.price_info?.discount_percent || 0) - (a.price_info?.discount_percent || 0)); break
      case 'price_asc':  list.sort((a, b) => (a.price_info?.price ?? Infinity) - (b.price_info?.price ?? Infinity)); break
      case 'price_desc': list.sort((a, b) => (b.price_info?.price ?? -Infinity) - (a.price_info?.price ?? -Infinity)); break
      case 'name_asc':   list.sort((a, b) => a.game.title.localeCompare(b.game.title)); break
      default: break
    }
    return list
  }, [games, sort, filterSale, selectedPlatforms, search])

  if (!user) return null

  const hasActiveFilters = !!search || filterSale || selectedPlatforms.length > 0
  const isFiltered = hasActiveFilters
  const subtext = games.length === 0
    ? emptyText
    : isFiltered
      ? `${displayGames.length} of ${games.length} games`
      : `${games.length} ${games.length === 1 ? 'game' : 'games'}${onSaleCount > 0 ? ` · ${onSaleCount} on sale` : ''}`

  const clearFilters = () => updateParams({ q: '', sale: false, platform: [] })

  return (
    <div style={s.page}>
      <Nav />
      {!loading && top && <TopDeal ug={top} />}
      <div style={s.body}>
        <div className="gb-phone-search"><GameSearch /></div>
        {!loading && (
          <div style={s.content}>
            <div style={s.pageHeader}>
              <div>
                <h1 style={s.headerTitle}>{tab === 'Watchlist' ? 'Your watchlist' : 'Your library'}</h1>
                {games.length > 0 && <p style={s.headerSub}>{subtext}</p>}
              </div>
              {games.length > 0 && <button className="gb-btn" onClick={() => setShowAddGame(true)}>{addLabel}</button>}
            </div>
            <div style={s.controlsWrap}>
              {games.length > 0 && <DashboardControls
                placeholder={tab === 'Watchlist' ? 'Filter your watchlist' : 'Filter your library'}
                search={search}            onSearch={v => updateParams({ q: v })}
                sort={sort}                onSort={v => updateParams({ sort: v })}
                platformOptions={platformOptions}
                selectedPlatforms={selectedPlatforms}
                onPlatform={v => updateParams({ platform: v })}
                filterSale={filterSale}    onFilterSale={() => updateParams({ sale: !filterSale })}
                hasActiveFilters={hasActiveFilters}
                onClear={clearFilters}
              />}
            </div>

            {games.length === 0 && (
              <div style={s.empty}>
                <img src="/mascot.png" alt="" style={{ width: 150 }} />
                <h2 style={{ fontSize: '1.4rem' }}>{tab === 'Watchlist' ? 'Nothing on your watchlist yet' : 'Your library is empty'}</h2>
                <p style={{ color: '#98a19d', maxWidth: 380 }}>{tab === 'Watchlist' ? "Add a game and we'll tell you when its price drops." : "Add the games you own to track what you've played and what you saved."}</p>
                <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                  <button className="gb-btn" onClick={() => setShowAddGame(true)}>{addLabel}</button>
                  <Link className="gb-btn dark" to="/browse">Browse games</Link>
                </div>
              </div>
            )}

            <div style={s.grid}>
              {displayGames.map((ug) => (
                <GameCard key={ug.user_game_id} ug={ug} />
              ))}
              {displayGames.length === 0 && games.length > 0 && (
                <div style={s.emptyState}>
                  <p style={s.emptyStateText}>No games match your filters</p>
                  <button style={s.emptyStateClear} onClick={clearFilters}>Clear filters</button>
                </div>
              )}
            </div>
          </div>
        )}

        {showAddGame && (
          <AddGameModal onClose={() => { setShowAddGame(false); fetchGames() }} />
        )}
      </div>
    </div>
  )
}

const STORE_SHORT = {
  'epic games store': 'Epic',
  'steam':            'Steam',
  'gog':              'GOG',
  'gog.com':          'GOG',
  'playstation store':'PS Store',
  'xbox':             'Xbox',
  'microsoft store':  'Xbox',
  'nintendo eshop':   'eShop',
  'humble store':     'Humble',
  'itch.io':          'itch.io',
}
function shortStore(name) {
  return STORE_SHORT[name?.toLowerCase()] ?? name
}

const EDITION_RE = [
  /(?:\s*[:\-–]\s*|\s+)(Director['']s Cut)$/i,
  /(?:\s*[:\-–]\s*|\s+)(Definitive Edition)$/i,
  /(?:\s*[:\-–]\s*|\s+)(The Final Cut)$/i,
  /(?:\s*[:\-–]\s*|\s+)(Complete Edition)$/i,
  /(?:\s*[:\-–]\s*|\s+)(Game of the Year Edition)$/i,
  /(?:\s*[:\-–]\s*|\s+)(GOTY Edition)$/i,
  /(?:\s*[:\-–]\s*|\s+)(Enhanced Edition)$/i,
  /(?:\s*[:\-–]\s*|\s+)(Remastered)$/i,
  /(?:\s*[:\-–]\s*|\s+)(Anniversary Edition)$/i,
]

function splitTitle(raw) {
  let title = raw
  let edition = null
  for (const re of EDITION_RE) {
    const m = title.match(re)
    if (m) {
      edition = toTitleCase(m[1])
      title = title.slice(0, m.index)
      break
    }
  }
  return { title: fixCase(title.trim()), edition }
}

const MINORS = new Set(['a','an','the','and','but','or','for','nor','on','at','to','by','in','of'])
function toTitleCase(str) {
  return str.toLowerCase().split(' ').map((w, i) =>
    i === 0 || !MINORS.has(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w
  ).join(' ')
}
function fixCase(str) {
  return str === str.toUpperCase() ? toTitleCase(str) : str
}

function TopDeal({ ug }) {
  const { game, price_info: p } = ug
  return (
    <section className="gb-hero" aria-label="Best deal on your watchlist">
      <KeyArt game={game} />
      <div className="gb-hero-in gb-feature">
        <p style={{ color: '#c9d0cc', margin: 0 }}>Best deal on your watchlist</p>
        <h2>{game.title}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', margin: '0.25rem 0 0.75rem', fontSize: '1.15rem' }}>
          <span className="gb-off">−{p.discount_percent}%</span>
          <span style={{ color: '#a3aca8', textDecoration: 'line-through' }}>${p.regular_price.toFixed(2)}</span>
          <span className="gb-price-now" style={{ fontSize: '1.7rem', color: '#fff' }}>{p.price === 0 ? 'Free' : `$${p.price.toFixed(2)}`}</span>
          <span style={{ color: '#a3aca8', fontSize: '1rem' }}>on {shortStore(p.platform)}</span>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          {p.listing_url && <a className="gb-btn" href={p.listing_url} target="_blank" rel="noreferrer">Get it on {shortStore(p.platform)}</a>}
          <Link className={p.listing_url ? 'gb-btn dark' : 'gb-btn'} to={`/games/${game.game_id}`}>View game</Link>
        </div>
      </div>
    </section>
  )
}

function GameCard({ ug }) {
  const { game, status, price_info: p } = ug
  const { title, edition } = splitTitle(game.title)
  const onSale = p?.discount_percent > 0
  const sym    = p?.currency === 'USD' ? '$' : (p?.currency ?? '')

  return (
    <Link to={`/games/${game.game_id}`} className="gb-tile" style={s.card}>
      <div style={s.coverWrap}>
        <Cover game={game} width="100%" />

      </div>

      <div style={s.cardBody}>
        <p style={s.cardTitle}>{title}</p>
        <p style={{ ...s.cardEdition, ...(edition ? {} : { visibility: 'hidden' }) }}>
          {edition || 'x'}
        </p>

        {p && (
          <div style={s.priceSection}>
            <div style={s.priceTop}>
              {onSale ? (
                <>
                  <span className="gb-price-now" style={s.priceMain}>{sym}{p.price.toFixed(2)}</span>
                  <span style={s.priceOriginal}>{sym}{p.regular_price.toFixed(2)}</span>
                  <span className="gb-off" style={{ fontSize: '0.9rem' }}>−{p.discount_percent}%</span>
                </>
              ) : (
                <span className="gb-price-now" style={s.priceMuted}>{sym}{p.price.toFixed(2)}</span>
              )}
            </div>
            <div style={s.priceMeta}>
              {!onSale && p.historical_low != null && p.historical_low < p.price && (
                <span style={s.historicalLow}>Lowest: {sym}{p.historical_low.toFixed(2)}</span>
              )}
              <span style={s.priceStore}>on {shortStore(p.platform)}</span>
            </div>
          </div>
        )}

        {status !== 'want_to_play' && (
          <span style={s.badge}>{STATUS_LABEL[status] || status}</span>
        )}
      </div>
    </Link>
  )
}


const s = {
  page:            { minHeight: '100vh', background: '#0d0f0e', fontFamily: 'Barlow, system-ui, sans-serif', position: 'relative' },
  body:            { padding: '0.5rem clamp(1rem, 4vw, 2.5rem) 4rem', maxWidth: 1320, margin: '0 auto', position: 'relative', zIndex: 1 },
  content:         { display: 'flex', flexDirection: 'column', gap: '1.5rem' },
  controlsWrap:    { marginBottom: '0.5rem' },
  pageHeader:      { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '1rem', marginTop: '1.5rem' },
  emptyState:      { gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '0.75rem', padding: '4rem 2rem', color: 'rgba(255,255,255,0.4)', fontFamily: 'Barlow, system-ui, sans-serif' },
  emptyStateText:  { fontSize: '0.95rem', margin: 0 },
  emptyStateClear: { background: 'none', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 3, padding: '0.4rem 1rem', color: 'rgba(255,255,255,0.6)', fontSize: '0.85rem', fontFamily: 'Barlow, system-ui, sans-serif', cursor: 'pointer' },
  headerTitle:     { fontSize: 'clamp(1.9rem, 4vw, 2.5rem)', fontWeight: 700, color: '#fff', margin: 0, lineHeight: 1.1 },
  headerSub:       { fontSize: 16, color: '#98a19d', margin: 0, fontFamily: 'Barlow, system-ui, sans-serif' },
  grid:            { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(150px, 42%), 1fr))', gap: '1.9rem 1.4rem' },
  card:            { display: 'flex', flexDirection: 'column', textDecoration: 'none', minWidth: 0 },
  coverWrap:       { position: 'relative' },
  cover:           { width: '100%', aspectRatio: '2/3', objectFit: 'cover', display: 'block' },
  coverPlaceholder:{ width: '100%', aspectRatio: '2/3', background: '#1e1e1e' },
  cardBody:        { padding: '0.6rem 0.1rem', display: 'flex', flexDirection: 'column', gap: '0.15rem', flex: 1 },
  cardTitle:       { color: '#e8ebe9', fontSize: '0.98rem', fontWeight: 600, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  cardEdition:     { color: '#98a19d', fontSize: '0.85rem', fontWeight: 500, margin: 0, minHeight: 16, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  priceSection:    { marginTop: '0.1rem', display: 'flex', flexDirection: 'column', gap: '0.2rem' },
  priceTop:        { display: 'flex', alignItems: 'baseline', gap: '0.4rem', flexWrap: 'wrap' },
  priceMain:       { fontSize: '1.15rem', fontWeight: 800, color: '#2fd06a', fontVariantNumeric: 'tabular-nums', lineHeight: 1 },
  priceMuted:      { fontSize: '1.15rem', fontWeight: 800, color: '#e2e8f0', fontVariantNumeric: 'tabular-nums', lineHeight: 1 },
  priceOriginal:   { fontSize: '0.85rem', fontWeight: 500, color: '#98a19d', textDecoration: 'line-through', fontVariantNumeric: 'tabular-nums' },
  priceMeta:       { display: 'flex', alignItems: 'center', gap: '0.5rem' },
  historicalLow:   { fontSize: '0.85rem', color: '#98a19d', fontVariantNumeric: 'tabular-nums' },
  priceStore:      { fontSize: '0.85rem', color: '#98a19d' },
  badge:           { alignSelf: 'flex-start', color: '#98a19d', fontSize: '0.85rem', marginTop: '0.1rem' },
  empty:           { display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '0.5rem', padding: '3rem 1rem 4rem' },
}

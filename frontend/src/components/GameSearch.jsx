import { useEffect, useId, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api.js'
import { C, money } from '../ui.js'

// the search bar. suggests the closest games while you type, like a store:
// banner, title, price. games we don't have yet come from steam and get
// added when you pick them. up/down + enter to pick, esc to close.

export default function GameSearch({ placeholder = 'Search games' }) {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const listId = useId()
  const wrap   = useRef(null)
  const [text, setText]     = useState('')
  const [games, setGames]   = useState([])
  const [found, setFound]   = useState('')  // the text these results are for
  const [open, setOpen]     = useState(false)
  const [pick, setPick]     = useState(-1)
  const [adding, setAdding] = useState(null)
  const [error, setError]   = useState('')

  // show what you searched for while you're on its results, clear it elsewhere
  useEffect(() => {
    setText(pathname === '/browse' ? new URLSearchParams(search).get('q') || '' : '')
    setOpen(false)
  }, [pathname, search])

  // wait until typing pauses, and ignore answers for older text
  useEffect(() => {
    const q = text.trim()
    setError('')
    if (!open || q.length < 2) return
    let stale = false
    const timer = setTimeout(() => {
      api(`/api/suggest?q=${encodeURIComponent(q)}`)
        .then((d) => { if (!stale) { setGames(d.games); setPick(-1); setFound(q) } })
        .catch((e) => { if (!stale) { setGames([]); setFound(q); setError(e.message) } })
    }, 180)
    return () => { stale = true; clearTimeout(timer) }
  }, [text, open])

  useEffect(() => {
    const close = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const go = async (game) => {
    if (adding) return
    if (game.game_id) { setOpen(false); navigate(`/games/${game.game_id}`); return }
    setAdding(game.steam_appid); setError('')
    try {
      const d = await api('/api/games/import', { method: 'POST', body: { steam_appid: game.steam_appid } })
      setOpen(false)
      navigate(`/games/${d.game_id}`)
    } catch (e) { setError(e.message) } finally { setAdding(null) }
  }

  const seeAll = () => {
    setOpen(false)
    const q = text.trim()
    navigate(q ? `/browse?q=${encodeURIComponent(q)}` : '/browse')
  }

  const submit = (e) => {
    e.preventDefault()
    if (show && pick >= 0 && games[pick]) go(games[pick])
    else seeAll()
  }

  const onKey = (e) => {
    if (e.key === 'Escape') setOpen(false)
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && games.length) {
      e.preventDefault(); setOpen(true)
      setPick((i) => (e.key === 'ArrowDown' ? (i + 1) % games.length : (i <= 0 ? games.length : i) - 1))
    }
  }

  // keep the last list up while the next one loads, so it doesn't flicker
  const show = open && text.trim().length >= 2 && found !== ''
  return (
    <form ref={wrap} role="search" onSubmit={submit} style={{ position: 'relative' }}>
      <input
        style={s.input} value={text} placeholder={placeholder} autoComplete="off"
        onChange={(e) => { setText(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)} onKeyDown={onKey}
        role="combobox" aria-label={placeholder} aria-expanded={show} aria-controls={listId}
        aria-autocomplete="list" aria-activedescendant={show && pick >= 0 ? `${listId}-${pick}` : undefined}
      />
      <button type="submit" style={s.go} aria-label="Search">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.6" />
          <path d="M10.6 10.6L14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {show && (
        <div style={s.menu}>
          <div id={listId} role="listbox">
            {games.map((g, i) => (
              <div
                key={g.game_id ?? `steam-${g.steam_appid}`} id={`${listId}-${i}`} role="option" aria-selected={i === pick}
                style={{ ...s.item, ...(i === pick ? s.itemOn : {}) }}
                onMouseEnter={() => setPick(i)} onMouseDown={(e) => { e.preventDefault(); go(g) }}
              >
                {g.image ? <img src={g.image} alt="" style={s.thumb} /> : <span style={s.thumb} />}
                <span style={s.text}>
                  <span style={s.title}>{g.title}</span>
                  <span style={s.meta}>{adding === g.steam_appid && !g.game_id ? 'Adding…' : g.year || (g.game_id ? '' : 'On Steam')}</span>
                </span>
                {g.discount_percent > 0 && <span style={s.off}>−{g.discount_percent}%</span>}
                <span style={s.price}>{g.price === 0 ? 'Free' : g.price != null ? money(g.price) : ''}</span>
              </div>
            ))}
          </div>
          {games.length === 0 && <div style={s.none}>No games match “{found}”</div>}
          {error && <div style={{ ...s.none, color: C.red }}>{error}</div>}
          <button type="button" style={s.all} onMouseDown={(e) => { e.preventDefault(); seeAll() }}>
            See all results for “{text.trim()}”
          </button>
        </div>
      )}
    </form>
  )
}

const s = {
  input:  { width: '100%', height: 38, background: C.field, border: `1px solid ${C.border}`, borderRadius: 3, padding: '0 2.4rem 0 0.8rem', color: C.text, fontSize: '0.95rem' },
  go:     { position: 'absolute', right: 1, top: 1, width: 36, height: 36, background: 'none', border: 'none', color: C.muted, cursor: 'pointer', display: 'grid', placeItems: 'center' },
  menu:   { position: 'absolute', top: 'calc(100% + 3px)', left: 0, right: 0, background: '#181b1a', border: `1px solid ${C.border}`, borderRadius: 3, boxShadow: '0 14px 34px rgba(0,0,0,0.65)', zIndex: 50, overflow: 'hidden' },
  item:   { display: 'flex', alignItems: 'center', gap: '0.8rem', padding: '0.45rem 0.7rem 0.45rem 0.45rem', cursor: 'pointer' },
  itemOn: { background: '#262b29' },
  thumb:  { width: 104, height: 48, objectFit: 'cover', borderRadius: 2, flexShrink: 0, background: '#202423' },
  text:   { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' },
  title:  { color: C.text, fontSize: '0.95rem', fontWeight: 500, lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  meta:   { color: C.muted, fontSize: '0.83rem' },
  off:    { color: C.green, fontSize: '0.9rem', fontWeight: 600 },
  price:  { color: C.text, fontSize: '0.95rem', fontVariantNumeric: 'tabular-nums', minWidth: 52, textAlign: 'right' },
  none:   { padding: '0.8rem', color: C.muted, fontSize: '0.95rem' },
  all:    { width: '100%', background: 'none', border: 'none', borderTop: `1px solid ${C.border}`, padding: '0.65rem 0.8rem', color: C.green, fontSize: '0.92rem', textAlign: 'left', cursor: 'pointer' },
}

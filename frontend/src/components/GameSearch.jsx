import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api.js'
import { C } from '../ui.js'
import Cover from './Cover.jsx'

// search box that suggests the closest games while you type (the backend
// handles typos). up/down + enter to pick, esc to close. with nothing
// picked, enter runs onSearch (or opens browse).

export default function GameSearch({ initial = '', onSearch, placeholder = 'Search games', style }) {
  const navigate = useNavigate()
  const listId   = useId()
  const wrap     = useRef(null)
  const [text, setText]   = useState(initial)
  const [games, setGames] = useState([])
  const [open, setOpen]   = useState(false)
  const [pick, setPick]   = useState(-1)
  const [found, setFound] = useState('')   // the text these results are for

  useEffect(() => { setText(initial) }, [initial])

  // wait until typing pauses, and ignore answers for older text
  useEffect(() => {
    const q = text.trim()
    if (q.length < 2) { setGames([]); setFound(''); return }
    let stale = false
    const timer = setTimeout(() => {
      api(`/api/games?q=${encodeURIComponent(q)}&limit=7`)
        .then((d) => { if (!stale) { setGames(d.games); setPick(-1); setFound(q) } })
        .catch(() => { if (!stale) { setGames([]); setFound('') } })
    }, 150)
    return () => { stale = true; clearTimeout(timer) }
  }, [text])

  useEffect(() => {
    const close = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const go = (game) => { setOpen(false); setText(''); navigate(`/games/${game.game_id}`) }

  const submit = (e) => {
    e.preventDefault()
    if (open && pick >= 0 && games[pick]) { go(games[pick]); return }
    setOpen(false)
    if (onSearch) onSearch(text.trim())
    else if (text.trim().length >= 2) navigate(`/browse?q=${encodeURIComponent(text.trim())}`)
  }

  const onKey = (e) => {
    if (e.key === 'Escape') setOpen(false)
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && games.length) {
      e.preventDefault(); setOpen(true)
      setPick((i) => (e.key === 'ArrowDown' ? (i + 1) % games.length : (i <= 0 ? games.length : i) - 1))
    }
  }

  const show = open && text.trim().length >= 2 && found === text.trim()
  return (
    <form ref={wrap} role="search" onSubmit={submit} style={{ position: 'relative', ...style }}>
      <input
        style={s.input} value={text} placeholder={placeholder} autoComplete="off"
        onChange={(e) => { setText(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)} onKeyDown={onKey}
        role="combobox" aria-label={placeholder} aria-expanded={show} aria-controls={listId}
        aria-autocomplete="list" aria-activedescendant={show && pick >= 0 ? `${listId}-${pick}` : undefined}
      />
      {show && (
        <div id={listId} role="listbox" style={s.menu}>
          {games.map((g, i) => (
            <div
              key={g.game_id} id={`${listId}-${i}`} role="option" aria-selected={i === pick}
              style={{ ...s.item, ...(i === pick ? s.itemOn : {}) }}
              onMouseEnter={() => setPick(i)} onMouseDown={(e) => { e.preventDefault(); go(g) }}
            >
              <Cover game={g} width={30} />
              <span style={s.title}>{g.title}</span>
              {g.release_year && <span style={s.year}>{g.release_year}</span>}
            </div>
          ))}
          {games.length === 0 && <div style={{ ...s.item, color: C.muted, cursor: 'default' }}>No close matches</div>}
        </div>
      )}
    </form>
  )
}

const s = {
  input:  { width: '100%', height: 36, background: C.field, border: `1px solid ${C.border}`, borderRadius: 3, padding: '0 0.75rem', color: C.text, fontSize: '0.95rem' },
  menu:   { position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, minWidth: 260, background: '#181b1a', border: `1px solid ${C.border}`, borderRadius: 3, boxShadow: '0 10px 28px rgba(0,0,0,0.6)', zIndex: 50, overflow: 'hidden' },
  item:   { display: 'flex', alignItems: 'center', gap: '0.7rem', padding: '0.4rem 0.6rem', cursor: 'pointer', color: C.text, fontSize: '0.95rem' },
  itemOn: { background: '#262b29' },
  title:  { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  year:   { color: C.muted, fontSize: '0.85rem' },
}

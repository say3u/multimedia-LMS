import { useState, useRef, useEffect } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import GameSearch from './GameSearch.jsx'

// one menu, the same on every page. on phones the links move to a bar at
// the bottom of the screen (see .gb-tabbar in theme.css)

const ICONS = {
  Browse:    <path d="M3 3h6v6H3zM11 3h6v6h-6zM3 11h6v6H3zM11 11h6v6h-6z" />,
  Watchlist: <path d="M10 3.2l2.1 4.3 4.7.7-3.4 3.3.8 4.7-4.2-2.2-4.2 2.2.8-4.7L3.2 8.2l4.7-.7z" />,
  Library:   <path d="M3 4h3.5v12H3zM8 4h3.5v12H8zM13 4.6l3.2-.9 2 11.6-3.2.9z" />,
  Feed:      <path d="M3 4h14v9H9l-4 4v-4H3z" />,
  Alerts:    <path d="M10 2a5 5 0 0 0-5 5v3.5L3 14v1h14v-1l-2-3.5V7a5 5 0 0 0-5-5zm-2 14a2 2 0 1 0 4 0H8z" />,
}

const LINKS = [
  ['Browse',    '/browse'],
  ['Watchlist', '/dashboard?tab=Watchlist'],
  ['Library',   '/dashboard?tab=My+Library'],
  ['Feed',      '/feed'],
  ['Alerts',    '/alerts'],
]

export default function Nav() {
  const navigate        = useNavigate()
  const { pathname }    = useLocation()
  const [searchParams]  = useSearchParams()
  const user            = JSON.parse(localStorage.getItem('user') || 'null')
  const [open, setOpen] = useState(false)
  const menuRef         = useRef(null)

  const here = pathname === '/dashboard'
    ? (searchParams.get('tab') === 'My Library' ? 'Library' : 'Watchlist')
    : LINKS.find(([, to]) => to === pathname)?.[0] ?? ''

  useEffect(() => {
    const away = (e) => { if (!menuRef.current?.contains(e.target)) setOpen(false) }
    const esc  = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [])

  const logout = () => {
    localStorage.removeItem('token')
    localStorage.removeItem('user')
    navigate('/login')
  }

  const links = LINKS.map(([name, to]) => (
    <Link key={name} to={to} className={`gb-tab${here === name ? ' on' : ''}`} aria-current={here === name ? 'page' : undefined}>
      <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">{ICONS[name]}</svg>
      <span>{name}</span>
    </Link>
  ))

  return (
    <>
      <nav className="gb-nav" aria-label="Main">
        <Link to={user ? '/browse' : '/'} className="gb-logo">
          <img src="/logomark.png" alt="GameBuddy home" />
        </Link>
        {user && <div className="gb-tabs">{links}</div>}
        <div className="gb-nav-right">
          {user ? (
            <>
              <div className="gb-nav-search"><GameSearch /></div>
              <div style={{ position: 'relative' }} ref={menuRef}>
                <button className="gb-me" onClick={() => setOpen((v) => !v)} aria-label="Your account" aria-expanded={open}>
                  {user.username.slice(0, 2).toUpperCase()}
                </button>
                {open && (
                  <div className="gb-menu" onClick={() => setOpen(false)}>
                    <strong>{user.username}</strong>
                    <Link to={`/u/${user.username}`}>Profile</Link>
                    <Link to="/games/new">Add a game</Link>
                    <button onClick={logout}>Sign out</button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <Link to="/about" className="gb-tab"><span>About</span></Link>
              <Link to="/login" className="gb-btn">Sign in</Link>
            </>
          )}
        </div>
      </nav>
      {user && <nav className="gb-tabbar" aria-label="Sections">{links}</nav>}
    </>
  )
}

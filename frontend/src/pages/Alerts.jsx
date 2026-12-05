import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Nav from '../components/Nav.jsx'
import { api } from '../api.js'
import { C, money, ui } from '../ui.js'

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export default function Alerts() {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    api('/api/alerts')
      .then(({ alerts }) => {
        if (active) setResult({ alerts })
      })
      .catch(() => {
        if (active) setResult({ error: true })
      })
    return () => { active = false }
  }, [attempt])

  function retry() {
    setResult(null)
    setAttempt((count) => count + 1)
  }

  return (
    <div style={ui.page}>
      <Nav />
      <main style={ui.narrow}>
        <header style={{ ...ui.row, justifyContent: 'space-between', margin: '1rem 0 1.5rem' }}>
          <h1 style={ui.h1}>Price alerts</h1>
          <Link to="/alerts/categories" style={ui.link}>Manage categories</Link>
        </header>

        {!result && <p role="status" style={ui.muted}>Loading price alerts…</p>}
        {result?.error && (
          <div style={ui.section}>
            <p role="alert" style={ui.error}>Couldn’t load your price alerts.</p>
            <button style={{ ...ui.ghost, marginTop: '0.75rem' }} onClick={retry}>Try again</button>
          </div>
        )}
        {result?.alerts?.length === 0 && (
          <div style={ui.section}>
            <p style={ui.muted}>No price alerts yet.</p>
            <Link to="/dashboard?tab=Watchlist" style={{ ...ui.link, display: 'inline-block', marginTop: '0.75rem' }}>
              Go to your watchlist
            </Link>
          </div>
        )}
        {result?.alerts?.length > 0 && (
          <ul aria-label="Recent price alerts" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {result.alerts.map((alert) => (
              <li key={alert.notification_id} style={ui.section}>
                <div style={{ ...ui.row, justifyContent: 'space-between' }}>
                  <Link to={`/games/${alert.game_id}`} style={{ ...ui.link, fontWeight: 700, overflowWrap: 'anywhere' }}>
                    {alert.title}
                  </Link>
                  <strong style={{ color: C.text }}>{money(alert.price, alert.currency)}</strong>
                </div>
                <div style={{ ...ui.row, ...ui.muted, marginTop: '0.35rem' }}>
                  <span>{alert.store}</span>
                  <time dateTime={alert.triggered_at}>{dateFormat.format(new Date(alert.triggered_at))}</time>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  )
}

import { useEffect, useState } from 'react'

// a game's cover. if it doesn't have one (or the link is broken) you get
// a plain tile with the title's first letter instead of a broken image.
// (steam moved some tall covers, those fall back to the wide banner)
export default function Cover({ game, width, style }) {
  const sources = [game.icon_url, game.banner_url].filter(Boolean)
  const [tries, setTries] = useState(0)
  useEffect(() => setTries(0), [game.icon_url, game.banner_url])
  const box = { width, aspectRatio: '2/3', objectFit: 'cover', borderRadius: 2, flexShrink: 0, display: 'block', background: '#202423', ...style }

  if (tries < sources.length) {
    return <img src={sources[tries]} alt="" loading="lazy" style={box} onError={() => setTries((n) => n + 1)} />
  }
  return (
    <span aria-hidden="true" style={{ ...box, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#5d6663', fontWeight: 700, fontSize: typeof width === 'number' && width < 60 ? '0.9rem' : '2rem' }}>
      {game.title?.[0]?.toUpperCase()}
    </span>
  )
}

import { useEffect, useState } from 'react'

// a game's cover. if it doesn't have one (or the link is broken) you get
// a plain tile with the title's first letter instead of a broken image

export default function Cover({ game, width, style }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [game.icon_url])
  const box = { width, aspectRatio: '2/3', objectFit: 'cover', borderRadius: 2, flexShrink: 0, display: 'block', background: '#202423', ...style }

  if (game.icon_url && !broken) {
    return <img src={game.icon_url} alt="" loading="lazy" style={box} onError={() => setBroken(true)} />
  }
  return (
    <span aria-hidden="true" style={{ ...box, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#5d6663', fontWeight: 700, fontSize: typeof width === 'number' && width < 60 ? '0.9rem' : '2rem' }}>
      {game.title?.[0]?.toUpperCase()}
    </span>
  )
}

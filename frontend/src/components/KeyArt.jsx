import { useEffect, useState } from 'react'

// the big artwork behind a page header, like a console home screen. steam
// has wide "library hero" art for its games, anything else (or a missing
// one) uses the banner / cover we saved

export default function KeyArt({ game }) {
  const appid = (game.icon_url || game.banner_url || '').match(/steam\/apps\/(\d+)\//)?.[1]
  const sources = [
    appid && `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/library_hero.jpg`,
    game.banner_url, game.icon_url,
  ].filter(Boolean)
  const [tries, setTries] = useState(0)
  useEffect(() => setTries(0), [game.game_id])

  if (tries >= sources.length) return null
  return (
    <div className="gb-art" aria-hidden="true">
      <img src={sources[tries]} alt="" onError={() => setTries((n) => n + 1)} />
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { money } from '../ui.js'

// price history chart. a price stays the same until the next check, so
// the lines are steps, not slopes. point at (or tap, or arrow-key along)
// the chart to see the date and every store's price at that moment.
// a "show as a list" table underneath has the same numbers.

// checked with a colour-blind safe palette validator against our dark
// background. fixed order: first store green, second blue, ...
const COLORS = ['#1fa155', '#3a7fdc', '#cf7a1d', '#b05ac9']
const INK = '#e8ebe9', MUTED = '#98a19d', GRID = '#232826', LINE = '#3a413e'
const H = 230, PAD = { top: 16, right: 18, bottom: 30, left: 58 }

const day   = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const dayYr = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

export default function PriceChart({ history }) {
  const box = useRef(null)
  const [width, setWidth] = useState(640)
  const [at, setAt] = useState(null)        // the time being pointed at
  const [table, setTable] = useState(false)

  // draw at the real width so text never gets squished or blown up
  useEffect(() => {
    if (!box.current) return
    const watch = new ResizeObserver(([e]) => setWidth(Math.max(280, e.contentRect.width)))
    watch.observe(box.current)
    return () => watch.disconnect()
  }, [])

  const data = useMemo(() => {
    const points = (history || []).map((h) => ({ t: new Date(h.date).getTime(), price: h.price, store: h.store }))
    const stores = [...new Set(points.map((p) => p.store))]
    const by = stores.map((s, i) => ({ store: s, color: COLORS[i % COLORS.length], points: points.filter((p) => p.store === s) }))
    const times = [...new Set(points.map((p) => p.t))].sort((a, b) => a - b)
    return { points, by, times }
  }, [history])

  if (!data.points.length) return <p style={{ color: MUTED, margin: 0 }}>No price checks in this range yet.</p>

  const { points, by, times } = data
  const t0 = times[0], t1 = Math.max(times[times.length - 1], Date.now())
  let lo = Math.min(...points.map((p) => p.price)), hi = Math.max(...points.map((p) => p.price))
  const flat = lo === hi
  if (flat) { lo = Math.max(0, lo * 0.8); hi = hi * 1.2 || 1 } else { const pad = (hi - lo) * 0.12; lo = Math.max(0, lo - pad); hi += pad }

  const W = width, plotW = W - PAD.left - PAD.right, plotH = H - PAD.top - PAD.bottom
  const x = (t) => PAD.left + (t1 === t0 ? plotW / 2 : ((t - t0) / (t1 - t0)) * plotW)
  const y = (p) => PAD.top + plotH - ((p - lo) / (hi - lo)) * plotH

  // the price each store had at time t = its last check at or before t
  const priceAt = (s, t) => { let v = null; for (const p of s.points) { if (p.t <= t) v = p; else break } return v }

  // step path: flat until the next check, then straight down/up, and the
  // last price carries on to today
  const path = (s) => s.points.map((p, i) => `${i ? `H${x(p.t)}V` : `M${x(p.t)},`}${y(p.price)}`).join('') + `H${x(t1)}`

  // round numbers for the price labels ($20, $40, ...) instead of $33.30
  const raw = (hi - lo) / 3, mag = 10 ** Math.floor(Math.log10(raw || 1))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((v) => v >= raw) || mag
  const yTicks = flat ? [points[0].price]
    : Array.from({ length: 6 }, (_, i) => Math.ceil(lo / step) * step + i * step).filter((v) => v <= hi + 1e-9)
  const yLabel = (v) => (flat || step < 1 ? money(v) : `$${Math.round(v)}`)
  const nX = Math.max(2, Math.min(5, Math.floor(plotW / 110)))
  const xTicks = Array.from({ length: nX }, (_, i) => t0 + ((t1 - t0) * i) / (nX - 1))

  const nearest = (t) => times.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a))
  const point = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const t = t0 + ((e.clientX - r.left - PAD.left) / plotW) * (t1 - t0)
    setAt(nearest(Math.min(Math.max(t, t0), t1)))
  }
  const key = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const i = at == null ? times.length - 1 : times.indexOf(at) + (e.key === 'ArrowRight' ? 1 : -1)
    setAt(times[Math.min(Math.max(i, 0), times.length - 1)])
  }

  const tip = at != null && by.map((s) => ({ ...s, p: priceAt(s, at) })).filter((s) => s.p)
  const tipX = at != null ? x(at) : 0
  const tipLeft = tipX > W - 190

  return (
    <div>
      {flat && (
        <p style={{ color: MUTED, margin: '0 0 0.5rem' }}>
          Same price, <strong style={{ color: INK }}>{money(points[0].price)}</strong>, every time we checked since {dayYr(t0)}.
        </p>
      )}
      {/* width comes from the page, not the chart, so it can shrink on phones */}
      <div ref={box} style={{ position: 'relative', width: '100%', minWidth: 0, overflow: 'hidden', touchAction: 'pan-y' }}>
        <svg
          width={W} height={H} style={{ display: 'block', outline: 'none' }} tabIndex={0}
          role="img" aria-label={`Price history from ${dayYr(t0)} to ${dayYr(times[times.length - 1])}. Use the arrow keys to step through the price checks.`}
          onPointerMove={point} onPointerDown={point} onPointerLeave={(e) => e.pointerType === 'mouse' && setAt(null)}
          onKeyDown={key} onFocus={() => at == null && setAt(times[times.length - 1])} onBlur={() => setAt(null)}
        >
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke={GRID} />
              <text x={PAD.left - 10} y={y(v) + 4} textAnchor="end" fill={MUTED} fontSize="12" style={{ fontVariantNumeric: 'tabular-nums' }}>{yLabel(v)}</text>
            </g>
          ))}
          <line x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom} y2={H - PAD.bottom} stroke={LINE} />
          {xTicks.map((t, i) => (
            <text key={t} x={x(t)} y={H - 9} fill={MUTED} fontSize="12" textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>
              {i === xTicks.length - 1 && t1 > times[times.length - 1] ? 'Today' : day(t)}
            </text>
          ))}
          {by.map((s) => <path key={s.store} d={path(s)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" />)}
          {by.map((s) => s.points.map((p) => (
            <circle key={s.store + p.t} cx={x(p.t)} cy={y(p.price)} r="3.5" fill={s.color} stroke="#0d0f0e" strokeWidth="2" />
          )))}
          {at != null && (
            <g pointerEvents="none">
              <line x1={tipX} x2={tipX} y1={PAD.top} y2={H - PAD.bottom} stroke={MUTED} strokeDasharray="3 3" />
              {tip.map((s) => <circle key={s.store} cx={tipX} cy={y(s.p.price)} r="6" fill={s.color} stroke="#0d0f0e" strokeWidth="2" />)}
            </g>
          )}
          {/* bigger invisible target than the line, so it's easy to hit */}
          <rect x={PAD.left} y={0} width={plotW} height={H - PAD.bottom} fill="transparent" />
        </svg>

        {at != null && (
          <div role="status" style={{ ...s.tip, left: tipLeft ? undefined : tipX + 12, right: tipLeft ? W - tipX + 12 : undefined }}>
            <div style={{ color: MUTED, marginBottom: 4 }}>{dayYr(at)}</div>
            {tip.map((t) => (
              <div key={t.store} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 10, height: 10, background: t.color, flexShrink: 0 }} />
                <span style={{ flex: 1 }}>{t.store}</span>
                <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{money(t.p.price)}</strong>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
        {by.length > 1 && by.map((s) => (
          <span key={s.store} style={{ display: 'flex', alignItems: 'center', gap: 6, color: INK, fontSize: '0.95rem' }}>
            <span style={{ width: 14, height: 3, background: s.color }} /> {s.store}
          </span>
        ))}
        <span style={{ color: MUTED, fontSize: '0.9rem' }}>{points.length} price {points.length === 1 ? 'check' : 'checks'}</span>
        <button type="button" onClick={() => setTable(!table)} aria-expanded={table} style={s.link}>
          {table ? 'Hide list' : 'Show as a list'}
        </button>
      </div>

      {table && (
        <table style={s.table}>
          <thead><tr><th style={s.th}>Date</th><th style={s.th}>Store</th><th style={{ ...s.th, textAlign: 'right' }}>Price</th></tr></thead>
          <tbody>
            {[...points].reverse().map((p, i) => (
              <tr key={i}><td style={s.td}>{dayYr(p.t)}</td><td style={s.td}>{p.store}</td><td style={{ ...s.td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{money(p.price)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

const s = {
  tip:   { position: 'absolute', top: 8, minWidth: 170, background: '#1b201e', border: `1px solid ${LINE}`, padding: '8px 10px', color: INK, fontSize: '0.92rem', pointerEvents: 'none', boxShadow: '0 8px 22px rgba(0,0,0,0.5)' },
  link:  { background: 'none', border: 'none', padding: 0, color: '#2fd06a', fontSize: '0.92rem', cursor: 'pointer', marginLeft: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', marginTop: '0.75rem', fontSize: '0.95rem' },
  th:    { textAlign: 'left', color: MUTED, fontWeight: 500, padding: '0.35rem 0', borderBottom: `1px solid ${LINE}` },
  td:    { padding: '0.35rem 0', borderBottom: `1px solid ${GRID}`, color: INK },
}

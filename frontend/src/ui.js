// shared styles + formatting for the phase 2 pages (game page, browse,
// add game, feed, profile). same colors/fonts as harish's dashboard so
// everything looks like one app.

export const C = {
  bg:      '#0d0f0e',
  card:    '#151817',
  field:   '#171a19',
  border:  '#2b302e',
  text:    '#e8ebe9',
  muted:   '#98a19d',
  green:   '#2fd06a',
  red:     '#f0736a',
}

const font = 'Barlow, system-ui, sans-serif'
const head = "'Barlow Semi Condensed', Barlow, system-ui, sans-serif"

export const ui = {
  page:      { minHeight: '100vh', background: C.bg, fontFamily: font },
  body:      { padding: '0.5rem clamp(1rem, 4vw, 2.5rem) 4rem', maxWidth: 1120, margin: '0 auto' },
  narrow:    { padding: '0.5rem clamp(1rem, 4vw, 2rem) 4rem', maxWidth: 640, margin: '0 auto' },
  h1:        { fontFamily: head, fontSize: 'clamp(1.9rem, 4vw, 2.5rem)', fontWeight: 700, color: '#fff', margin: 0, lineHeight: 1.1 },
  h2:        { fontFamily: head, fontSize: '1.2rem', fontWeight: 700, color: C.text, margin: '0 0 0.75rem' },
  sub:       { fontSize: '1rem', color: C.muted, margin: '0.35rem 0 0' },
  // a section is a heading over a line, not a box
  section:   { borderTop: `1px solid ${C.border}`, padding: '1.1rem 0 1.4rem' },
  label:     { color: C.muted, fontSize: '0.9rem', fontWeight: 500 },
  input:     { background: C.field, border: `1px solid ${C.border}`, borderRadius: 3, padding: '0.5rem 0.75rem', color: C.text, fontSize: '0.95rem', fontFamily: font, boxSizing: 'border-box', colorScheme: 'dark' },
  button:    { background: C.green, border: '1px solid transparent', borderRadius: 3, padding: '0.5rem 1rem', color: '#06170c', fontSize: '0.95rem', fontFamily: font, fontWeight: 600, cursor: 'pointer' },
  ghost:     { background: 'none', border: `1px solid ${C.border}`, borderRadius: 3, padding: '0.5rem 1rem', color: C.text, fontSize: '0.95rem', fontFamily: font, cursor: 'pointer' },
  // plain text tabs, the picked one gets an underline
  pill:      { background: 'none', border: 'none', borderBottom: '2px solid transparent', padding: '0.25rem 0.1rem', marginRight: '0.8rem', color: C.muted, fontSize: '0.95rem', fontFamily: font, cursor: 'pointer' },
  pillOn:    { borderBottom: `2px solid ${C.green}`, color: C.text, fontWeight: 600 },
  tag:       { color: C.green, fontSize: '0.9rem', textDecoration: 'none' },
  link:      { color: C.green, textDecoration: 'none' },
  error:     { color: C.red, fontSize: '0.95rem', margin: 0 },
  muted:     { color: C.muted, fontSize: '0.95rem', margin: 0 },
  row:       { display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' },
}

export function money(n, currency = 'USD') {
  if (n === null || n === undefined) return '—'
  return (currency === 'USD' ? '$' : `${currency} `) + Number(n).toFixed(2)
}

export function timeAgo(iso) {
  if (!iso) return ''
  const secs = (Date.now() - new Date(iso).getTime()) / 1000
  if (secs < 60) return 'just now'
  const steps = [[60, 'minute'], [3600, 'hour'], [86400, 'day'], [604800, 'week'], [2629800, 'month'], [31557600, 'year']]
  let unit = steps[0]
  for (const step of steps) if (secs >= step[0]) unit = step
  const n = Math.floor(secs / unit[0])
  return `${n} ${unit[1]}${n === 1 ? '' : 's'} ago`
}

// activity_events.event_type -> what the feed says
export const EVENT_TEXT = {
  wishlisted: 'added to their wishlist',
  bought:     'bought',
  started:    'started playing',
  finished:   'finished',
  reviewed:   'reviewed',
}

export const STORE_TYPE_LABEL = { pc: 'PC', console: 'Console', vr: 'VR', mobile: 'Mobile', mods: 'Mods' }

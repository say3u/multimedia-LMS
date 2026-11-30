import { Link } from 'react-router-dom'
import LaptopMockup from './LaptopMockup.jsx'

export default function HeroContent() {
  return (
    <div className="hero-inner" style={{ position: 'relative', zIndex: 3 }}>
      <div className="hero-text" style={{ position: 'relative' }}>
        <h1 style={h.headline}>
          <span style={h.meetLine}>Meet</span>
          <span style={h.gameLine}>
            <span style={h.gameWord}>Game</span><span style={h.buddyWord}>Buddy</span>
          </span>
        </h1>

        <p style={h.sub}>
          Discover games you'll love,{' '}
        track prices across every store
          , and manage your backlog.
        </p>

        <Link to="/register" style={h.cta}>Get Started →</Link>
      </div>

      <div className="hero-phone">
        <LaptopMockup />
      </div>
    </div>
  )
}

const h = {
  headline: {
    position: 'relative',
    zIndex: 1,
    margin: '0 0 1.25rem',
    lineHeight: 1.0,
    letterSpacing: '-0.02em',
  },

  meetLine: {
    display: 'block',
    fontSize: 'clamp(1.1rem, 2vw, 1.6rem)',
    fontWeight: 500,
    color: 'rgba(255,255,255,0.45)',
    letterSpacing: '0.01em',
    marginBottom: '0.3rem',
  },

  gameLine: {
    display: 'block',
    fontSize: 'clamp(2.8rem, 5.5vw, 4.5rem)',
    fontWeight: 800,
    lineHeight: 1.0,
  },

  gameWord: {
    color: '#f0f4f8',
  },

  buddyWord: { color: '#2fd06a' },

  sub: {
    position: 'relative',
    zIndex: 1,
    fontSize: 'clamp(0.95rem, 1.4vw, 1.1rem)',
    color: 'rgba(255,255,255,0.72)',
    lineHeight: 1.7,
    margin: '0 0 2rem',
    maxWidth: 400,
  },

  subBold: {
    color: '#fff',
    fontWeight: 700,
  },

  cta: {
    position: 'relative',
    zIndex: 1,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    background: '#2fd06a',
    color: '#03200e',
    fontWeight: 700,
    fontSize: '0.95rem',
    padding: '0.8rem 1.75rem',
    clipPath: 'var(--cut)',
    fontFamily: 'var(--display)',
    textDecoration: 'none',
    letterSpacing: '-0.01em',
  },
}

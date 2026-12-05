import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api.js'
import Nav from '../components/Nav.jsx'
import { ui } from '../ui.js'

export function intervalLabel(minutes) {
  if (minutes == null) return 'Muted'
  if (minutes === 60) return 'Hourly'
  if (minutes === 1440) return 'Daily'
  if (minutes === 10080) return 'Weekly'
  return 'Every ' + minutes.toLocaleString() + ' minutes'
}

export default function Categories() {
  const [categories, setCategories] = useState(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(undefined)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    api('/api/categories')
      .then((data) => { if (active) setCategories(data.categories) })
      .catch((e) => { if (active) setError(e.message) })
    return () => { active = false }
  }, [])

  function open(category) {
    setError('')
    setEditing(category)
  }

  async function save(fields) {
    setError('')
    setBusy(true)
    try {
      const id = editing?.category_id
      const data = await api(id ? '/api/categories/' + id : '/api/categories', {
        method: id ? 'PUT' : 'POST', body: fields,
      })
      setCategories((items) => id
        ? items.map((item) => item.category_id === id ? data : item)
        : [...items, data])
      setEditing(undefined)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function remove(category) {
    setError('')
    setBusy(true)
    try {
      await api('/api/categories/' + category.category_id, { method: 'DELETE' })
      setCategories((items) => items.filter((item) => item.category_id !== category.category_id))
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={ui.page}>
      <Nav />
      <main style={ui.narrow}>
        <header style={{ margin: '1rem 0 1.5rem' }}>
          <Link to="/alerts" style={ui.link}>Back to price alerts</Link>
          <h1 style={{ ...ui.h1, marginTop: '0.5rem' }}>Notification categories</h1>
          <p style={ui.sub}>Set how often GameBuddy checks games in each category. Assign a category from a game’s watchlist settings.</p>
        </header>
        {error && <p role="alert" style={ui.error}>{error}</p>}
        {!categories && !error && <p role="status" style={ui.muted}>Loading categories…</p>}
        {categories && (
          <>
            {editing === undefined && (
              <button style={{ ...ui.button, margin: '0.75rem 0' }} disabled={busy} onClick={() => open(null)}>
                Add category
              </button>
            )}
            {editing !== undefined && (
              <CategoryForm key={editing?.category_id ?? 'new'} category={editing} busy={busy} onSave={save} onCancel={() => open(undefined)} />
            )}
            <ul style={{ listStyle: 'none', padding: 0 }}>
              {categories.map((category) => (
                <li key={category.category_id} style={{ ...ui.row, ...ui.section, justifyContent: 'space-between' }}>
                  <div>
                    <strong>{category.name}</strong>
                    <p style={ui.muted}>{intervalLabel(category.check_interval_minutes)}</p>
                  </div>
                  <div style={ui.row}>
                    <button style={ui.ghost} aria-label={'Edit ' + category.name} disabled={busy}
                      onClick={() => open(category)}>Edit</button>
                    <button style={ui.ghost} aria-label={'Delete ' + category.name} disabled={busy || editing !== undefined}
                      onClick={() => remove(category)}>Delete</button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </div>
  )
}

function CategoryForm({ category, busy, onSave, onCancel }) {
  const [name, setName] = useState(category?.name ?? '')
  const initialInterval = category ? category.check_interval_minutes : 60
  const [interval, setInterval] = useState(initialInterval ?? '')
  const [frequency, setFrequency] = useState(
    initialInterval == null ? 'muted' : [60, 1440, 10080].includes(initialInterval) ? String(initialInterval) : 'custom',
  )

  function submit(e) {
    e.preventDefault()
    onSave({
      name: name.trim(),
      check_interval_minutes: frequency === 'muted' ? null : Number(frequency === 'custom' ? interval : frequency),
    })
  }

  return (
    <form style={ui.section} onSubmit={submit}>
      <h2 style={ui.h2}>{category ? 'Edit category' : 'Add category'}</h2>
      <div style={ui.row}>
        <label style={ui.label}>Name{' '}
          <input style={ui.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} required />
        </label>
        <label style={ui.label}>Check frequency{' '}
          <select style={ui.input} value={frequency} onChange={(e) => setFrequency(e.target.value)}>
            <option value="60">Hourly</option>
            <option value="1440">Daily</option>
            <option value="10080">Weekly</option>
            <option value="muted">Muted</option>
            <option value="custom">Custom interval</option>
          </select>
        </label>
        {frequency === 'custom' && (
          <label style={ui.label}>Minutes{' '}
            <input style={ui.input} type="number" min={60} max={10080} step={1} required
              value={interval} onChange={(e) => setInterval(e.target.value)} />
          </label>
        )}
      </div>
      <div style={{ ...ui.row, marginTop: '0.75rem' }}>
        <button style={ui.button} disabled={busy || !name.trim()}>Save category</button>
        <button type="button" style={ui.ghost} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

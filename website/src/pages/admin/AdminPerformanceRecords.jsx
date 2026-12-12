import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, ChevronRight, Pencil, Plus, Star, Trash2, X } from 'lucide-react'
import AdminLayout, { AdminButton, AdminCard, AdminField, AdminInput, AdminSelect, EmptyState, ListSkeleton, ValueHelp, formatDate } from './AdminLayout'
import { apiRequest, deleteResource, listResource, readSavedUser } from '../../lib/api'
import { toLocalDateKey } from '../../lib/dateKeys'

const metricDetails = {
  highest_jump: { label: 'Jump', unit: 'ft', action: 'jump' },
  avg_heart_rate: { label: 'Heart rate', unit: 'bpm', action: 'run' },
  speed: { label: 'Speed', unit: 'km/h', action: 'run' },
  spike_rating: { label: 'Spike', unit: 'stars', action: 'spike', rating: true },
  receive_rating: { label: 'Receiving', unit: 'stars', action: 'receive', rating: true },
  block_rating: { label: 'Blocking', unit: 'stars', action: 'block', rating: true },
  serve_rating: { label: 'Serve', unit: 'stars', action: 'serve', rating: true },
  strongest_spike: { label: 'Strongest spike', unit: 'km/h', action: 'spike' },
}
const entryMetrics = Object.keys(metricDetails).filter((key) => key !== 'strongest_spike')
const emptyValues = () => Object.fromEntries(entryMetrics.map((key) => [key, '']))

const metricFor = (log) => {
  const metric = String(log.notes || '').match(/metric:\s*([a-z_]+)/i)?.[1]
  return Object.hasOwn(metricDetails, metric) ? metric : null
}
// Existing jump measurements and analytics store inches; the form displays feet.
const displayValue = (log) => metricFor(log) === 'highest_jump' ? Number((Number(log.value) / 12).toFixed(4)) : log.value
const dateFor = (log) => String(log.notes || '').match(/session_date:\s*(\d{4}-\d{2}-\d{2})/i)?.[1] || String(log.created_at || '').slice(0, 10)

export default function AdminPerformanceRecords({ currentPath }) {
  const user = readSavedUser()
  const base = user?.role === 'trainer' ? 'trainer' : 'coach'
  const playerId = currentPath.replace(/^#/, '').split('/')[2]
  const [teams, setTeams] = useState([])
  const [players, setPlayers] = useState([])
  const [memberships, setMemberships] = useState([])
  const [teamId, setTeamId] = useState('')
  const [logs, setLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadingLogs, setLoadingLogs] = useState(Boolean(playerId))
  const [saving, setSaving] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [deletingId, setDeletingId] = useState(null)
  const [deleteLog, setDeleteLog] = useState(null)
  const [selectedIds, setSelectedIds] = useState([])
  const selectAllRef = useRef(null)
  const [deleteError, setDeleteError] = useState('')
  const deletingRef = useRef(false)
  const savingRef = useRef(false)
  const [formError, setFormError] = useState('')
  const [error, setError] = useState('')
  const [form, setForm] = useState({ date: toLocalDateKey(), values: emptyValues(), session: 'training' })

  useEffect(() => {
    let alive = true
    async function load() {
      try {
        setLoading(true)
        const [allPlayers, allTeams, members, links] = await Promise.all([
          listResource('players', { limit: 100 }),
          listResource('teams', { limit: 100, ...(user?.role === 'coach' ? { coach_id: user.id } : {}) }),
          listResource('team-members', { limit: 100 }),
          user?.role === 'trainer' ? listResource('team-trainers', { limit: 100 }) : Promise.resolve([]),
        ])
        if (!alive) return
        const trainerTeams = new Set(links.filter((link) => String(link.trainer_id) === String(user?.id)).map((link) => String(link.team_id)))
        const visibleTeams = user?.role === 'trainer' ? allTeams.filter((team) => trainerTeams.has(String(team.id))) : allTeams
        setTeams(visibleTeams)
        setPlayers(allPlayers)
        setMemberships(members)
        setTeamId((current) => current || String(visibleTeams[0]?.id || ''))
        setError('')
      } catch (err) { if (alive) setError(err.message) }
      finally { if (alive) setLoading(false) }
    }
    load()
    return () => { alive = false }
  }, [user?.id, user?.role])

  useEffect(() => {
    setSelectedIds([])
    setDeleteLog(null)
    if (!playerId) return
    let alive = true
    setLoadingLogs(true)
    apiRequest(`/players/${playerId}/performance-logs`)
      .then((data) => { if (alive) { setLogs(data); setError('') } })
      .catch((err) => { if (alive) setError(err.message) })
      .finally(() => { if (alive) setLoadingLogs(false) })
    return () => { alive = false }
  }, [playerId])

  const teamIds = new Set(teams.map((team) => String(team.id)))
  const visibleMembers = memberships.filter((member) => teamIds.has(String(member.team_id)))
  const selectedMembers = visibleMembers.filter((member) => String(member.team_id) === teamId)
  const teamPlayers = players.filter((player) => selectedMembers.some((member) => String(member.player_id) === String(player.id)))
  const player = players.find((item) => String(item.id) === String(playerId) && visibleMembers.some((member) => String(member.player_id) === String(item.id)))
  const records = logs.filter((log) => metricFor(log)).sort((a, b) => dateFor(b).localeCompare(dateFor(a)) || Number(b.id) - Number(a.id))

  const allSelected = records.length > 0 && records.every((log) => selectedIds.includes(String(log.id)))
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selectedIds.length > 0 && !allSelected
  }, [selectedIds, allSelected])

  async function save(event) {
    event.preventDefault()
    if (savingRef.current || !player) return
    const metrics = editing ? [metricFor(editing)] : entryMetrics
    if (!form.date || metrics.some((key) => {
      const value = Number(form.values[key])
      return form.values[key] === '' || !Number.isFinite(value) || value <= 0 || (metricDetails[key].rating && (!Number.isInteger(value) || value > 5))
    })) {
      setFormError('Enter a date and all measurements greater than zero, and choose each rating from one to five stars.')
      return
    }
    const duplicate = metrics.find((key) => {
      const value = Number(form.values[key]) * (key === 'highest_jump' ? 12 : 1)
      return records.some((log) => String(log.id) !== String(editing?.id) && metricFor(log) === key && dateFor(log) === form.date && log.session_type === form.session && Math.abs(Number(log.value) - value) < 0.005)
    })
    if (duplicate) {
      setFormError(`An identical ${metricDetails[duplicate].label.toLowerCase()} record already exists for this date and session.`)
      return
    }
    try {
      savingRef.current = true
      setSaving(true)
      for (const key of metrics) {
        const metric = metricDetails[key]
        const value = Number(form.values[key])
        const storedValue = key === 'highest_jump' ? value * 12 : value
        const log = editing ? await apiRequest(`/players/${player.id}/performance-logs/${editing.id}`, { method: 'PATCH', body: { date: form.date, session_type: form.session, value: storedValue } }) : await apiRequest(`/players/${player.id}/performance-logs`, { method: 'POST', body: {
          session_type: form.session, action_type: metric.action, result: 'normal', value: storedValue,
          notes: `Performance record\nsession_date: ${form.date}\nmetric: ${key}\n${metric.label}: ${value} ${metric.unit}`,
        } })
        setLogs((current) => editing ? current.map((item) => String(item.id) === String(log.id) ? log : item) : [log, ...current])
      }
      setFormError('')
      setFormOpen(false)
    } catch (err) { setFormError(`Some measurements may have been saved. Check the history before trying again. ${err.message}`) }
    finally { savingRef.current = false; setSaving(false) }
  }

  function openForm(log = null) {
    setEditing(log)
    setForm(log ? { date: dateFor(log), values: { [metricFor(log)]: String(displayValue(log)) }, session: log.session_type } : { date: toLocalDateKey(), values: emptyValues(), session: 'training' })
    setFormError('')
    setFormOpen(true)
  }

  async function remove() {
    if (!deleteLog || deletingRef.current) return
    const ids = deleteLog.bulk ? selectedIds : [String(deleteLog.id)]
    if (!ids.length) return
    deletingRef.current = true
    setDeletingId('deleting')
    const failed = []
    for (const id of ids) {
      try {
        await deleteResource('performance-logs', id)
        setLogs((current) => current.filter((item) => String(item.id) !== id))
        setSelectedIds((current) => current.filter((selected) => selected !== id))
      } catch (err) { failed.push(err.message) }
    }
    if (failed.length) setDeleteError(`${failed.length} record(s) could not be deleted. ${failed[0]}`)
    else { setDeleteLog(null); setDeleteError('') }
    deletingRef.current = false
    setDeletingId(null)
  }

  return (
    <AdminLayout title="Performance Records" currentPath={currentPath}>
      {error && <div className="admin-alert" role="alert">{error}</div>}
      {loading ? <>
        {!playerId && <div className="admin-analytics-toolbar admin-analytics-hero" aria-label="Loading performance records" role="status">
          <div className="admin-dashboard-hero-copy-skeleton">
            <span className="admin-skeleton-line short" />
            <span className="admin-skeleton-line wide" />
            <span className="admin-skeleton-line" />
          </div>
          <div className="admin-analytics-controls">
            <span className="admin-skeleton-line wide" />
            <span className="admin-skeleton-line" />
          </div>
        </div>}
        <AdminCard><ListSkeleton rows={4} /></AdminCard>
      </> : <>
      {!playerId && (
        <div className="admin-analytics-toolbar admin-analytics-hero">
          <div>
            <h2>Performance Records</h2>
            <p className="admin-muted">Choose a team and player to view or add measurements.</p>
          </div>
          <div className="admin-analytics-controls">
            <AdminField label="Team" className="admin-compact-field">
              <AdminSelect value={teamId} onChange={(e) => setTeamId(e.target.value)} disabled={loading}>
                <option value="">Select a team</option>
                {teams.map((team) => <option key={team.id} value={team.id}>{team.team_name}</option>)}
              </AdminSelect>
            </AdminField>
          </div>
        </div>
      )}
      <AdminCard>
        {playerId ? (
          <>
            <div className="admin-card-header">
              <div className="admin-player-stats-title">
                <button type="button" className="admin-team-back" onClick={() => { window.location.hash = `${base}/performance-records` }} aria-label="Back to players"><ArrowLeft size={18} /></button>
                <div><h2>{player ? `${player.name}'s records` : 'Player records'}</h2><p className="admin-muted">Performance measurements and skill ratings by date</p></div>
              </div>
            </div>
            {!player ? <EmptyState>Choose a player from one of your teams.</EmptyState> : <>
              <div className="admin-card-header">
                <div><h3>Measurement history</h3><p className="admin-muted">Recorded measurements and ratings</p></div>
                <div className="performance-record-actions">{selectedIds.length > 0 && <AdminButton type="button" variant="ghost" disabled={Boolean(deletingId)} onClick={() => { setDeleteError(''); setDeleteLog({ bulk: true }) }}><Trash2 size={16} /> Delete selected ({selectedIds.length})</AdminButton>}<AdminButton type="button" disabled={loadingLogs} onClick={() => openForm()}><Plus size={16} /> Add record</AdminButton></div>
              </div>
              {loadingLogs ? <ListSkeleton rows={4} /> : <div className="admin-table"><table className="admin-native-table performance-record-table">
                <thead><tr><th><input ref={selectAllRef} type="checkbox" aria-label="Select all performance records" checked={allSelected} disabled={!records.length || Boolean(deletingId)} onChange={(event) => setSelectedIds(event.target.checked ? records.map((log) => String(log.id)) : [])} /></th><th>Date <ValueHelp label="Record date">The session date saved in the record; if absent, the log creation date is displayed.</ValueHelp></th><th>Measurement <ValueHelp label="Measurement">The type of recorded physical measurement or skill rating.</ValueHelp></th><th>Value <ValueHelp label="Record value">A single recorded value. Jump is converted from stored inches to feet; skill ratings are shown out of five stars.</ValueHelp></th><th>Session <ValueHelp label="Session type">The training, match, or conditioning session type saved on the log.</ValueHelp></th><th>Actions</th></tr></thead>
                <tbody>{records.length ? records.map((log) => <tr key={log.id}><td><input type="checkbox" aria-label={`Select ${metricDetails[metricFor(log)].label} record from ${formatDate(dateFor(log))}`} checked={selectedIds.includes(String(log.id))} disabled={Boolean(deletingId)} onChange={(event) => setSelectedIds((current) => event.target.checked ? [...current, String(log.id)] : current.filter((id) => id !== String(log.id)))} /></td><td>{formatDate(dateFor(log))}</td><td>{metricDetails[metricFor(log)].label}</td><td>{metricDetails[metricFor(log)].rating ? <span className="performance-record-stars" role="img" aria-label={`${Number(log.value)} out of 5 stars`}>{[1, 2, 3, 4, 5].map((star) => <Star key={star} size={17} fill={star <= Number(log.value) ? 'currentColor' : 'none'} aria-hidden="true" />)}</span> : <>{displayValue(log)} {metricDetails[metricFor(log)].unit}</>}<ValueHelp label={`${metricDetails[metricFor(log)].label} record`}>{metricFor(log) === 'highest_jump' ? `One recorded jump measurement. Stored ${log.value} inches ÷ 12 = ${displayValue(log)} feet (rounded to four decimals).` : metricDetails[metricFor(log)].rating ? `One recorded skill rating: ${Number(log.value)} out of 5 stars. This is a single rating, not an average.` : `One recorded ${metricDetails[metricFor(log)].label.toLowerCase()} measurement: ${log.value} ${metricDetails[metricFor(log)].unit}.`}{String(log.notes || '').includes('Sample data (synthetic') ? ' This is synthetic sample data.' : ''} Date: {formatDate(dateFor(log))}; session: {log.session_type}.</ValueHelp></td><td>{log.session_type}</td><td><div className="performance-record-actions"><button type="button" onClick={() => openForm(log)} aria-label={`Edit ${metricDetails[metricFor(log)].label} record`} title="Edit record"><Pencil size={17} /></button><button type="button" disabled={Boolean(deletingId)} onClick={() => { setDeleteError(''); setDeleteLog(log) }} aria-label={`Delete ${metricDetails[metricFor(log)].label} record`} title="Delete record"><Trash2 size={17} /></button></div></td></tr>) : <tr><td colSpan={6} className="performance-record-empty">No performance records yet.</td></tr>}</tbody>
              </table></div>}
              {deleteLog && <div className="admin-offcanvas-backdrop" role="presentation" onMouseDown={() => { if (!deletingId) setDeleteLog(null) }}>
                <aside className="admin-offcanvas admin-delete-drill-offcanvas" role="dialog" aria-modal="true" aria-label="Delete performance record" onMouseDown={(event) => event.stopPropagation()}>
                  <div className="admin-offcanvas-header"><div><p className="admin-kicker">Delete Record</p><h2>Delete</h2><small>This action cannot be undone.</small></div><button type="button" className="admin-modal-close admin-danger-close" onClick={() => setDeleteLog(null)} disabled={Boolean(deletingId)} aria-label="Close delete confirmation"><X size={18} /></button></div>
                  <div className="admin-password-warning admin-delete-warning-tip"><AlertTriangle size={18} /><p>This will permanently delete {deleteLog.bulk ? `${selectedIds.length} selected performance record${selectedIds.length === 1 ? '' : 's'}` : 'the selected performance record'}.</p></div>
                  {deleteError && <div className="admin-alert" role="alert">{deleteError}</div>}
                  {!deleteLog.bulk && <div className="admin-delete-summary"><span className="admin-player"><span><strong>{metricDetails[metricFor(deleteLog)].label}</strong><small>{formatDate(dateFor(deleteLog))} · {displayValue(deleteLog)} {metricDetails[metricFor(deleteLog)].unit} · {deleteLog.session_type}</small></span></span></div>}
                  <div className="admin-profile-offcanvas-actions"><AdminButton type="button" variant="ghost" disabled={Boolean(deletingId)} onClick={() => setDeleteLog(null)}>Cancel</AdminButton><AdminButton type="button" className="admin-confirm-button" onClick={remove} disabled={Boolean(deletingId)}>{deletingId ? <span className="performance-button-spinner" aria-hidden="true" /> : <Trash2 size={16} />}{deletingId ? 'Deleting...' : deleteLog.bulk ? 'Delete Selected' : 'Delete Record'}</AdminButton></div>
                </aside>
              </div>}
              {formOpen && <div className="admin-offcanvas-backdrop" role="presentation" onMouseDown={() => { if (!saving) setFormOpen(false) }}>
                <aside className="admin-offcanvas" role="dialog" aria-modal="true" aria-label="Add performance record" onMouseDown={(event) => event.stopPropagation()}>
                  <div className="admin-offcanvas-header"><div><p className="admin-kicker">Performance Records</p><h2>{editing ? 'Edit record' : 'Add record'}</h2><small>{editing ? 'Update a measurement' : 'Record measurements'} for {player.name}.</small></div><button type="button" className="admin-modal-close" onClick={() => setFormOpen(false)} disabled={saving} aria-label="Close"><X size={18} /></button></div>
              {formError && <div className="admin-alert" role="alert">{formError}</div>}
              <form onSubmit={save} className="admin-form performance-record-drawer-form">
                {editing && /training_schedule_id:/i.test(editing.notes || '') && <p className="admin-muted">Attendance-linked records keep their original date and session.</p>}
                <AdminField label="Date"><AdminInput type="date" required disabled={Boolean(editing && /training_schedule_id:/i.test(editing.notes || ''))} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></AdminField>
                <AdminField label="Session"><AdminSelect disabled={Boolean(editing && /training_schedule_id:/i.test(editing.notes || ''))} value={form.session} onChange={(e) => setForm({ ...form, session: e.target.value })}><option value="training">Training</option><option value="match">Match</option><option value="conditioning">Conditioning</option></AdminSelect></AdminField>
                {(editing ? [metricFor(editing)] : entryMetrics).map((key) => {
                  const metric = metricDetails[key]
                  return metric.rating ? <AdminField key={key} label={`${metric.label} (out of 5)`}><div className="performance-star-rating" role="radiogroup" aria-label={`${metric.label} rating`}>
                    {[1, 2, 3, 4, 5].map((rating) => <button key={rating} type="button" role="radio" aria-checked={Number(form.values[key]) === rating} aria-label={`${rating} ${rating === 1 ? 'star' : 'stars'}`} onClick={() => setForm({ ...form, values: { ...form.values, [key]: String(rating) } })}><Star size={25} fill={rating <= Number(form.values[key]) ? 'currentColor' : 'none'} /></button>)}
                  </div></AdminField> : <AdminField key={key} label={`${metric.label} (${metric.unit})`}><AdminInput type="number" min="0.01" step="any" required value={form.values[key]} onChange={(e) => setForm({ ...form, values: { ...form.values, [key]: e.target.value } })} /></AdminField>
                })}
                <div className="admin-profile-offcanvas-actions"><AdminButton type="button" variant="ghost" disabled={saving} onClick={() => setFormOpen(false)}>Cancel</AdminButton><AdminButton type="submit" disabled={saving}>{saving && <span className="performance-button-spinner" aria-hidden="true" />}{saving ? 'Saving...' : editing ? 'Save changes' : 'Save record'}</AdminButton></div>
              </form>
                </aside>
              </div>}
            </>}
          </>
        ) : <>
          <>
            <h3>Players</h3>
            {teamPlayers.length ? <div className="performance-record-list">{teamPlayers.map((item) => <button type="button" className="performance-player-row" key={item.id} onClick={() => { window.location.hash = `${base}/performance-records/${item.id}` }}><span><strong>{item.name}</strong><small>{item.position || 'Player'}{item.jersey_number ? ` · #${item.jersey_number}` : ''}</small></span><ChevronRight size={18} /></button>)}</div> : <p className="admin-muted">No players found for this team.</p>}
          </>
        </>}
      </AdminCard>
      </>}
    </AdminLayout>
  )
}

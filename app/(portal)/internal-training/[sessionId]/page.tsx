'use client'

// Internal Training (spec v0.3) — session detail page.
// Trainee CRUD, Start/End buttons, status gating.
// Backend endpoints: /client/{cid}/internal-training/sessions/{sid}/*.

import { useCallback, useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { getClient } from '@/lib/auth'
import api from '@/lib/api'
import { extractErrorMessage } from '@/lib/errors'

interface TrainingStudent {
  id: string
  user_id: string
  name: string
  phone: string | null
  assigned_roles: string[]
  is_existing_user: boolean
  joined_at: string
  state_cosh_id: string | null
  district_cosh_id: string | null
  state_name: string | null
  district_name: string | null
}

interface CoshDistrict { cosh_id: string; name: string | null; name_en: string | null }
interface CoshState {
  cosh_id: string
  name: string | null
  name_en: string | null
  districts: CoshDistrict[]
}
interface CoshLocations { states: CoshState[] }

interface TrainingSessionDetail {
  id: string
  real_client_id: string
  workspace_client_id: string | null
  name: string
  crop_cosh_id: string | null
  starts_at: string
  ends_at: string
  status: 'DRAFT' | 'ACTIVE' | 'ENDED'
  created_by_user_id: string
  created_at: string
  notes: string | null
  student_count: number
  students: TrainingStudent[]
}

const ALL_ROLES = ['FACILITATOR', 'DEALER', 'FARM_PUNDIT'] as const
const ROLE_LABELS: Record<string, string> = {
  FACILITATOR: 'Facilitator',
  DEALER: 'Dealer',
  FARM_PUNDIT: 'Expert',
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

function statusChip(status: TrainingSessionDetail['status']) {
  const colors: Record<typeof status, string> = {
    DRAFT: 'bg-slate-100 text-slate-700',
    ACTIVE: 'bg-emerald-100 text-emerald-800',
    ENDED: 'bg-slate-200 text-slate-600',
  }
  return (
    <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded ${colors[status]}`}>
      {status}
    </span>
  )
}

export default function InternalTrainingSessionDetailPage() {
  const { sessionId } = useParams()
  const router = useRouter()
  const client = getClient()
  const clientId = client?.id

  const [session, setSession] = useState<TrainingSessionDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  // Add Trainee form state. Phone is always auto-generated (+913xxx)
  // per team call 2026-12-16 — real-phone entry removed from UX to
  // prevent accidental mixing with production users.
  const [addName, setAddName] = useState('')
  const [addRoles, setAddRoles] = useState<Set<string>>(new Set())
  const [addStateId, setAddStateId] = useState('')
  const [addDistrictId, setAddDistrictId] = useState('')
  const [adding, setAdding] = useState(false)

  // Location picker source — same endpoint PWA uses on Profile.
  // Required at add-trainee time so the trainee's PWA advisory +
  // cluster lookup works from the first tap (no profile-setup detour).
  const [locations, setLocations] = useState<CoshLocations | null>(null)
  useEffect(() => {
    api.get<CoshLocations>('/cosh/locations/india')
      .then(r => setLocations(r.data))
      .catch(() => { /* non-fatal; form will be disabled with hint */ })
  }, [])

  // Inline edit state — one trainee at a time.
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editRoles, setEditRoles] = useState<Set<string>>(new Set())
  const [savingEdit, setSavingEdit] = useState(false)

  function startEdit(s: TrainingStudent) {
    setEditingId(s.id)
    setEditName(s.name)
    setEditRoles(new Set(s.assigned_roles))
    setError('')
  }
  function cancelEdit() {
    setEditingId(null)
    setEditName('')
    setEditRoles(new Set())
  }
  function toggleEditRole(role: string) {
    setEditRoles(prev => {
      const next = new Set(prev)
      if (next.has(role)) next.delete(role)
      else next.add(role)
      return next
    })
  }
  async function saveEdit() {
    if (!clientId || !sessionId || !editingId) return
    if (!editName.trim()) { setError('Name cannot be empty.'); return }
    setSavingEdit(true)
    setError('')
    try {
      await api.patch(
        `/client/${clientId}/internal-training/sessions/${sessionId}/students/${editingId}`,
        {
          name: editName.trim(),
          assigned_roles: Array.from(editRoles),
        },
      )
      cancelEdit()
      void load()
    } catch (e: unknown) {
      setError(extractErrorMessage(e, 'Failed to update trainee.'))
    } finally { setSavingEdit(false) }
  }

  const load = useCallback(async () => {
    if (!clientId || !sessionId) return
    setError('')
    try {
      const { data } = await api.get<TrainingSessionDetail>(
        `/client/${clientId}/internal-training/sessions/${sessionId}`,
      )
      setSession(data)
    } catch (e: unknown) {
      setError(extractErrorMessage(e, 'Failed to load session.'))
    } finally {
      setLoading(false)
    }
  }, [clientId, sessionId])

  useEffect(() => { void load() }, [load])

  async function startSession() {
    if (!clientId || !sessionId) return
    setBusy('start')
    setError('')
    try {
      await api.post(`/client/${clientId}/internal-training/sessions/${sessionId}/start`)
      void load()
    } catch (e: unknown) {
      setError(extractErrorMessage(e, 'Failed to start session.'))
    } finally { setBusy(null) }
  }

  async function endSession() {
    if (!clientId || !sessionId) return
    if (!confirm('End this training session? Trainee data will be auto-deleted at the next nightly sweep.')) return
    setBusy('end')
    setError('')
    try {
      await api.post(`/client/${clientId}/internal-training/sessions/${sessionId}/end`)
      void load()
    } catch (e: unknown) {
      setError(extractErrorMessage(e, 'Failed to end session.'))
    } finally { setBusy(null) }
  }

  async function deleteSession() {
    if (!clientId || !sessionId) return
    if (!confirm('Delete this DRAFT session? This cannot be undone.')) return
    setBusy('delete')
    setError('')
    try {
      await api.delete(`/client/${clientId}/internal-training/sessions/${sessionId}`)
      router.push('/internal-training')
    } catch (e: unknown) {
      setError(extractErrorMessage(e, 'Failed to delete session.'))
      setBusy(null)
    }
  }

  async function addStudent() {
    if (!clientId || !sessionId) return
    if (!addName.trim()) { setError('Trainee name is required.'); return }
    if (!addStateId) { setError('Please pick the trainee\'s State.'); return }
    if (!addDistrictId) { setError('Please pick the trainee\'s District.'); return }
    setAdding(true)
    setError('')
    try {
      await api.post(
        `/client/${clientId}/internal-training/sessions/${sessionId}/students`,
        {
          name: addName.trim(),
          // No phone sent → backend auto-generates +913xxx. Real-phone
          // entry intentionally removed from UI per 2026-12-16 team call.
          assigned_roles: Array.from(addRoles),
          state_cosh_id: addStateId,
          district_cosh_id: addDistrictId,
        },
      )
      setAddName('')
      setAddRoles(new Set())
      setAddStateId('')
      setAddDistrictId('')
      void load()
    } catch (e: unknown) {
      setError(extractErrorMessage(e, 'Failed to add trainee.'))
    } finally { setAdding(false) }
  }

  async function removeStudent(studentId: string) {
    if (!clientId || !sessionId) return
    if (!confirm('Remove this trainee from the session?')) return
    setBusy(`remove-${studentId}`)
    setError('')
    try {
      await api.delete(
        `/client/${clientId}/internal-training/sessions/${sessionId}/students/${studentId}`,
      )
      void load()
    } catch (e: unknown) {
      setError(extractErrorMessage(e, 'Failed to remove trainee.'))
    } finally { setBusy(null) }
  }

  function toggleRole(role: string) {
    setAddRoles(prev => {
      const next = new Set(prev)
      if (next.has(role)) next.delete(role)
      else next.add(role)
      return next
    })
  }

  if (loading) return <div className="py-20 text-center text-slate-400">Loading…</div>
  if (!session) return (
    <div className="max-w-5xl mx-auto px-6 py-8">
      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}
      <div className="py-10 text-center text-slate-400">
        Session not found. <Link href="/internal-training" className="text-purple-600">Back to list</Link>
      </div>
    </div>
  )

  const isDraft = session.status === 'DRAFT'
  const isActive = session.status === 'ACTIVE'
  const isEnded = session.status === 'ENDED'

  return (
    <div className="max-w-5xl mx-auto px-6 py-8">
      <div className="mb-6">
        <Link href="/internal-training" className="text-sm text-purple-600 hover:text-purple-800">
          ← Back to sessions
        </Link>
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="flex items-start justify-between mb-6">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <h1 className="text-2xl font-semibold text-slate-800">{session.name}</h1>
            {statusChip(session.status)}
          </div>
          <p className="text-sm text-slate-500">
            {formatDate(session.starts_at)} → {formatDate(session.ends_at)}
            {' · '}
            {session.student_count} trainee{session.student_count === 1 ? '' : 's'}
          </p>
          {session.notes && (
            <p className="text-sm text-slate-600 mt-2 italic">{session.notes}</p>
          )}
        </div>
        <div className="flex gap-2">
          {isDraft && (
            <>
              <button
                onClick={startSession}
                disabled={busy !== null || session.students.length === 0}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
                title={session.students.length === 0 ? 'Add at least one trainee first' : undefined}
              >
                {busy === 'start' ? 'Starting…' : 'Start Session'}
              </button>
              <button
                onClick={deleteSession}
                disabled={busy !== null}
                className="px-3 py-2 rounded-lg border border-red-300 text-red-600 text-sm hover:bg-red-50 disabled:opacity-50"
              >
                Delete
              </button>
            </>
          )}
          {isActive && (
            <button
              onClick={endSession}
              disabled={busy !== null}
              className="px-4 py-2 rounded-lg bg-slate-700 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              {busy === 'end' ? 'Ending…' : 'End Session'}
            </button>
          )}
        </div>
      </div>

      {/* Trainees section */}
      <div className="bg-white rounded-lg border border-slate-200 overflow-hidden mb-6">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
          <h2 className="text-sm font-semibold text-slate-700">Trainees</h2>
        </div>
        {session.students.length === 0 ? (
          <div className="py-10 text-center text-slate-400 text-sm">
            No trainees added yet.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-slate-600 text-xs">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Name</th>
                <th className="text-left px-4 py-2 font-medium">Phone</th>
                <th className="text-left px-4 py-2 font-medium">Location</th>
                <th className="text-left px-4 py-2 font-medium">Roles</th>
                <th className="text-left px-4 py-2 font-medium">Joined</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {session.students.map(s => {
                const isEditing = editingId === s.id
                if (isEditing) {
                  return (
                    <tr key={s.id} className="border-t border-slate-100 bg-amber-50">
                      <td className="px-4 py-2">
                        <input
                          type="text"
                          value={editName}
                          onChange={e => setEditName(e.target.value)}
                          className="w-full px-2 py-1 text-sm border border-slate-300 rounded"
                        />
                      </td>
                      <td className="px-4 py-2 text-slate-500 font-mono text-xs">
                        {s.phone ? s.phone.replace(/^\+91/, '') : '—'}
                      </td>
                      <td className="px-4 py-2 text-slate-500 text-xs">
                        {s.district_name || '—'}
                        {s.state_name ? <span className="text-slate-400">, {s.state_name}</span> : null}
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap gap-2 items-center">
                          <span className="inline-block px-2 py-0.5 text-xs bg-slate-100 text-slate-600 rounded">
                            Farmer
                          </span>
                          {ALL_ROLES.map(r => (
                            <label key={r} className="inline-flex items-center gap-1 text-xs text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editRoles.has(r)}
                                onChange={() => toggleEditRole(r)}
                                className="w-3.5 h-3.5 accent-purple-600"
                              />
                              {ROLE_LABELS[r]}
                            </label>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-2 text-slate-500 text-xs">{formatDate(s.joined_at)}</td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <button
                          onClick={saveEdit}
                          disabled={savingEdit}
                          className="text-xs text-emerald-700 hover:text-emerald-900 font-medium disabled:opacity-50 mr-3"
                        >
                          {savingEdit ? 'Saving…' : 'Save'}
                        </button>
                        <button
                          onClick={cancelEdit}
                          disabled={savingEdit}
                          className="text-xs text-slate-500 hover:text-slate-700"
                        >
                          Cancel
                        </button>
                      </td>
                    </tr>
                  )
                }
                return (
                  <tr key={s.id} className="border-t border-slate-100">
                    <td className="px-4 py-2 text-slate-800">
                      {s.name}
                      {s.is_existing_user && (
                        <span className="ml-2 text-xs text-amber-600" title="Existing production user">
                          (existing user)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-slate-600 font-mono text-xs">{s.phone ? s.phone.replace(/^\+91/, '') : '—'}</td>
                    <td className="px-4 py-2 text-slate-600 text-xs">
                      {s.district_name || '—'}
                      {s.state_name ? <span className="text-slate-400">, {s.state_name}</span> : null}
                    </td>
                    <td className="px-4 py-2 text-slate-600">
                      <span className="inline-block px-2 py-0.5 text-xs bg-slate-100 text-slate-700 rounded mr-1">
                        Farmer
                      </span>
                      {s.assigned_roles.map(r => (
                        <span key={r} className="inline-block px-2 py-0.5 text-xs bg-purple-100 text-purple-800 rounded mr-1">
                          {ROLE_LABELS[r] || r}
                        </span>
                      ))}
                    </td>
                    <td className="px-4 py-2 text-slate-600 text-xs">{formatDate(s.joined_at)}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      {!isEnded && editingId === null && (
                        <button
                          onClick={() => startEdit(s)}
                          className="text-xs text-purple-600 hover:text-purple-800 mr-3"
                        >
                          Edit
                        </button>
                      )}
                      {isDraft && (
                        <button
                          onClick={() => removeStudent(s.id)}
                          disabled={busy === `remove-${s.id}`}
                          className="text-xs text-red-600 hover:text-red-800 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Add Trainee form — DRAFT only per YB 2026-12-16. Once the
          session is ACTIVE or ENDED, no more participants can be
          added — CA creates a fresh session for latecomers. */}
      {isDraft && (
        <div className="bg-white rounded-lg border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-700 mb-3">
            Add Trainee
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={addName}
                onChange={e => setAddName(e.target.value)}
                placeholder="e.g. Ramesh K"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <p className="text-xs text-slate-500 mt-1">
                A training phone (+913xxx) is auto-generated for every
                trainee. OTP shows in-app at login — no SMS is sent.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Session roles
              </label>
              <div className="flex flex-wrap gap-2">
                <span className="inline-block px-2 py-1 text-xs bg-slate-100 text-slate-600 rounded">
                  Farmer (always)
                </span>
                {ALL_ROLES.map(r => (
                  <label key={r} className="inline-flex items-center gap-1 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={addRoles.has(r)}
                      onChange={() => toggleRole(r)}
                      className="w-3.5 h-3.5 accent-purple-600"
                    />
                    {ROLE_LABELS[r]}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                State <span className="text-red-500">*</span>
              </label>
              <select
                value={addStateId}
                onChange={e => { setAddStateId(e.target.value); setAddDistrictId('') }}
                disabled={!locations}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-50"
              >
                <option value="">
                  {locations ? 'Select a state…' : 'Loading locations…'}
                </option>
                {locations?.states.map(s => (
                  <option key={s.cosh_id} value={s.cosh_id}>
                    {s.name || s.name_en || s.cosh_id}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                District <span className="text-red-500">*</span>
              </label>
              <select
                value={addDistrictId}
                onChange={e => setAddDistrictId(e.target.value)}
                disabled={!addStateId}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-50"
              >
                <option value="">
                  {addStateId ? 'Select a district…' : 'Pick a state first'}
                </option>
                {addStateId && locations?.states
                  .find(s => s.cosh_id === addStateId)?.districts
                  .map(d => (
                    <option key={d.cosh_id} value={d.cosh_id}>
                      {d.name || d.name_en || d.cosh_id}
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <div className="mt-3 flex justify-end">
            <button
              onClick={addStudent}
              disabled={adding || !addName.trim() || !addStateId || !addDistrictId}
              className="px-4 py-2 rounded-lg bg-purple-600 text-white text-sm font-medium hover:bg-purple-700 disabled:opacity-50"
            >
              {adding ? 'Adding…' : 'Add Trainee'}
            </button>
          </div>
        </div>
      )}

      {isActive && (
        <div className="bg-slate-50 rounded-lg border border-slate-200 p-4 text-sm text-slate-600 text-center">
          The session has started — no new trainees can be added. Create a fresh session if you need to onboard more participants.
        </div>
      )}
      {isEnded && (
        <div className="bg-slate-50 rounded-lg border border-slate-200 p-4 text-sm text-slate-600 text-center">
          This session has ended. Trainee data will be auto-deleted at the next nightly sweep.
        </div>
      )}
    </div>
  )
}

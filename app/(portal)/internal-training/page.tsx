'use client'

// Internal Training (spec v0.3) — sessions list + create.
// CA-only. Nav tile gated on client.internal_training_enabled.
// Backend endpoints under /client/{cid}/internal-training/sessions/*.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { getClient } from '@/lib/auth'
import api from '@/lib/api'
import { extractErrorMessage } from '@/lib/errors'

interface TrainingSession {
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
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

function statusChip(status: TrainingSession['status']) {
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

// Default a new session to start in 1 hour and end 1 day later (3-day
// hard cap enforced by backend; CA can edit before Start).
function defaultStartsAt(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000)
  return d.toISOString().slice(0, 16) // yyyy-MM-ddTHH:mm for <input type=datetime-local>
}
function defaultEndsAt(): string {
  const d = new Date(Date.now() + 25 * 60 * 60 * 1000)
  return d.toISOString().slice(0, 16)
}

export default function InternalTrainingListPage() {
  const client = getClient()
  const clientId = client?.id

  const [sessions, setSessions] = useState<TrainingSession[] | null>(null)
  const [error, setError] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [newName, setNewName] = useState('')
  const [newStartsAt, setNewStartsAt] = useState(defaultStartsAt())
  const [newEndsAt, setNewEndsAt] = useState(defaultEndsAt())
  const [newNotes, setNewNotes] = useState('')
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    if (!clientId) return
    setError('')
    try {
      const { data } = await api.get<TrainingSession[]>(
        `/client/${clientId}/internal-training/sessions`,
      )
      setSessions(data)
    } catch (e: unknown) {
      setError(extractErrorMessage(e, 'Failed to load training sessions.'))
    }
  }, [clientId])

  useEffect(() => { void load() }, [load])

  async function createSession() {
    if (!clientId) return
    if (!newName.trim()) { setError('Session name is required.'); return }
    setCreating(true)
    setError('')
    try {
      await api.post(`/client/${clientId}/internal-training/sessions`, {
        name: newName.trim(),
        starts_at: new Date(newStartsAt).toISOString(),
        ends_at: new Date(newEndsAt).toISOString(),
        notes: newNotes.trim() || null,
      })
      setShowNew(false)
      setNewName('')
      setNewNotes('')
      setNewStartsAt(defaultStartsAt())
      setNewEndsAt(defaultEndsAt())
      void load()
    } catch (e: unknown) {
      setError(extractErrorMessage(e, 'Failed to create session.'))
    } finally {
      setCreating(false)
    }
  }

  if (!client) return null

  return (
    <div className="max-w-5xl mx-auto px-6 py-8">
      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl font-semibold text-slate-800">Internal Training</h1>
          <p className="text-sm text-slate-500 mt-1 max-w-2xl">
            Create short training sessions (≤3 days) for your own field team.
            Trainees get spare-range phones, OTP shown in-app, all data isolated
            from live production and auto-deleted at session end.
          </p>
        </div>
        <button
          onClick={() => setShowNew(true)}
          className="px-4 py-2 rounded-lg bg-purple-600 text-white text-sm font-medium hover:bg-purple-700"
        >
          + New Session
        </button>
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {sessions === null ? (
        <div className="py-20 text-center text-slate-400">Loading…</div>
      ) : sessions.length === 0 ? (
        <div className="py-20 text-center text-slate-400">
          No training sessions yet. Click <strong>+ New Session</strong> to create one.
        </div>
      ) : (
        <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Name</th>
                <th className="text-left px-4 py-2 font-medium">Status</th>
                <th className="text-left px-4 py-2 font-medium">Starts</th>
                <th className="text-left px-4 py-2 font-medium">Ends</th>
                <th className="text-left px-4 py-2 font-medium">Trainees</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sessions.map(s => (
                <tr key={s.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-800">{s.name}</td>
                  <td className="px-4 py-3">{statusChip(s.status)}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDate(s.starts_at)}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDate(s.ends_at)}</td>
                  <td className="px-4 py-3 text-slate-600">{s.student_count}</td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/internal-training/${s.id}`}
                      className="text-purple-600 hover:text-purple-800 font-medium"
                    >
                      Open →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* New Session modal */}
      {showNew && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-slate-800 mb-4">New Training Session</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Session name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  placeholder="e.g. Dec-18 field team"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  autoFocus
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Starts at
                  </label>
                  <input
                    type="datetime-local"
                    value={newStartsAt}
                    onChange={e => setNewStartsAt(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Ends at
                  </label>
                  <input
                    type="datetime-local"
                    value={newEndsAt}
                    onChange={e => setNewEndsAt(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500">
                Maximum session duration is 3 days. You can edit timings later while
                the session is in <em>DRAFT</em>.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Internal notes (optional)
                </label>
                <textarea
                  value={newNotes}
                  onChange={e => setNewNotes(e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setShowNew(false)}
                disabled={creating}
                className="px-3 py-1.5 text-sm text-slate-600 hover:text-slate-800"
              >
                Cancel
              </button>
              <button
                onClick={createSession}
                disabled={creating || !newName.trim()}
                className="px-4 py-1.5 rounded-lg bg-purple-600 text-white text-sm font-medium hover:bg-purple-700 disabled:opacity-50"
              >
                {creating ? 'Creating…' : 'Create Session'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

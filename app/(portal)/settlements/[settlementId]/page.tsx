'use client'

// CA Portal — Settlement detail + acknowledge.
//
// 2026-12-19 — Shows the payment eywafarm has sent + per-crop +
// per-facilitator breakdown. If status is PAYMENT_INITIATED, the
// Acknowledge button is prominent. Row locks on acknowledge.

import { useEffect, useState } from 'react'
import { useRouter, useParams } from 'next/navigation'
import api from '@/lib/api'
import { getClient } from '@/lib/auth'

interface BreakdownCrop {
  crop_cosh_id: string
  sub_count: number
  total_markup_paise: number
  markup_per_sub_paise: number
}
interface BreakdownFacilitator {
  signup_promoter_user_id: string | null
  facilitator_name: string | null
  facilitator_phone: string | null
  sub_count: number
  total_markup_paise: number
}
interface SettlementDetail {
  id: string
  client_id: string
  year: number
  month: number
  status: 'PENDING' | 'PAYMENT_INITIATED' | 'ACKNOWLEDGED'
  sub_count_snapshot: number | null
  gross_markup_paise_snapshot: number | null
  amount_paid_paise: number | null
  payment_method: string | null
  payment_reference: string | null
  payment_initiated_at: string | null
  acknowledged_at: string | null
  sa_notes: string | null
  ca_notes: string | null
  per_crop_breakdown?: BreakdownCrop[]
  per_facilitator_breakdown?: BreakdownFacilitator[]
}

function formatRupees(paise: number | null): string {
  if (paise == null) return '—'
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}
function monthLabel(year: number, month: number): string {
  return new Date(year, month - 1, 1).toLocaleString(undefined, {
    month: 'long', year: 'numeric',
  })
}

export default function CaSettlementDetailPage() {
  const router = useRouter()
  const params = useParams()
  const settlementId = typeof params?.settlementId === 'string' ? params.settlementId : ''
  const client = getClient()
  const clientId = client?.id
  const colour = client?.primary_colour || '#1A5C2A'

  const [row, setRow] = useState<SettlementDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showAckDialog, setShowAckDialog] = useState(false)
  const [caNotes, setCaNotes] = useState('')
  const [acknowledging, setAcknowledging] = useState(false)

  async function load() {
    if (!clientId || !settlementId) return
    setLoading(true)
    setError('')
    try {
      const { data } = await api.get<SettlementDetail>(
        `/client/${clientId}/settlements/${settlementId}`
      )
      setRow(data)
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string' ? detail : (detail as { message?: string } | undefined)?.message
      setError(msg || 'Failed to load settlement.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [clientId, settlementId])

  async function acknowledge() {
    if (!clientId || !row) return
    setAcknowledging(true)
    try {
      await api.post(
        `/client/${clientId}/settlements/${row.id}/acknowledge`,
        caNotes.trim() ? { ca_notes: caNotes.trim() } : {}
      )
      setShowAckDialog(false)
      await load()
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string' ? detail : (detail as { message?: string } | undefined)?.message
      setError(msg || 'Failed to acknowledge receipt.')
    } finally {
      setAcknowledging(false)
    }
  }

  return (
    <div className="max-w-5xl mx-auto px-6 py-8">
      <button
        onClick={() => router.push('/settlements')}
        className="text-sm text-blue-600 hover:text-blue-800"
      >
        ← Back to payouts
      </button>

      {error && (
        <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="mt-10 text-center text-slate-400 text-sm">Loading…</div>
      ) : !row ? (
        <div className="mt-10 text-center text-slate-400 text-sm">Settlement not found.</div>
      ) : (
        <>
          <h1 className="text-2xl font-bold text-slate-900 mt-4">
            {monthLabel(row.year, row.month)} payout
          </h1>

          {/* Status / action bar */}
          {row.status === 'PAYMENT_INITIATED' && (
            <div className="mt-4 bg-amber-50 border border-amber-200 rounded-2xl p-5 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-amber-900">
                  Payment of {formatRupees(row.amount_paid_paise)} initiated on {formatDateTime(row.payment_initiated_at)}
                </p>
                <p className="text-xs text-amber-700 mt-1">
                  Confirm the credit has reflected in your account before acknowledging.
                </p>
              </div>
              <button
                onClick={() => setShowAckDialog(true)}
                className="px-4 py-2 rounded-xl text-white text-sm font-semibold"
                style={{ background: colour }}
              >
                Acknowledge receipt
              </button>
            </div>
          )}
          {row.status === 'ACKNOWLEDGED' && (
            <div className="mt-4 bg-emerald-50 border border-emerald-200 rounded-2xl p-5">
              <p className="text-sm font-semibold text-emerald-900">
                ✓ Acknowledged on {formatDateTime(row.acknowledged_at)}
              </p>
              {row.ca_notes && (
                <p className="text-xs text-emerald-700 mt-2 whitespace-pre-wrap">
                  Your note: {row.ca_notes}
                </p>
              )}
            </div>
          )}

          {/* Payment details */}
          <div className="mt-6 bg-white rounded-2xl border border-slate-100 p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-3">
              Payment details
            </p>
            <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-500">Self-subs</dt>
                <dd className="font-medium text-slate-900">{row.sub_count_snapshot ?? '—'}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Gross markup</dt>
                <dd className="font-medium text-slate-900">{formatRupees(row.gross_markup_paise_snapshot)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Amount paid</dt>
                <dd className="font-semibold text-slate-900">{formatRupees(row.amount_paid_paise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Method</dt>
                <dd className="text-slate-700">{row.payment_method || '—'}</dd>
              </div>
              <div className="flex justify-between md:col-span-2">
                <dt className="text-slate-500">Reference</dt>
                <dd className="text-slate-700 font-mono text-xs">{row.payment_reference || '—'}</dd>
              </div>
            </dl>
            {row.sa_notes && (
              <div className="mt-4 pt-4 border-t border-slate-100">
                <p className="text-xs text-slate-500 mb-1">Note from eywafarm</p>
                <p className="text-sm text-slate-800 whitespace-pre-wrap">{row.sa_notes}</p>
              </div>
            )}
          </div>

          {/* Per-crop */}
          <div className="mt-6 bg-white rounded-2xl border border-slate-100 overflow-hidden shadow-sm">
            <div className="px-4 py-3 border-b border-slate-100 bg-slate-50">
              <h2 className="text-sm font-semibold text-slate-700">Per-crop breakdown</h2>
            </div>
            {!row.per_crop_breakdown || row.per_crop_breakdown.length === 0 ? (
              <div className="p-6 text-center text-slate-400 text-sm">No subs this month.</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-slate-600 text-xs">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Crop (cosh id)</th>
                    <th className="text-right px-4 py-2 font-medium">Subs</th>
                    <th className="text-right px-4 py-2 font-medium">Markup / sub</th>
                    <th className="text-right px-4 py-2 font-medium">Total markup</th>
                  </tr>
                </thead>
                <tbody>
                  {row.per_crop_breakdown.map(c => (
                    <tr key={c.crop_cosh_id} className="border-t border-slate-100">
                      <td className="px-4 py-2 font-mono text-xs text-slate-500">{c.crop_cosh_id}</td>
                      <td className="px-4 py-2 text-right text-slate-700">{c.sub_count}</td>
                      <td className="px-4 py-2 text-right text-slate-700">{formatRupees(c.markup_per_sub_paise)}</td>
                      <td className="px-4 py-2 text-right font-medium text-slate-900">
                        {formatRupees(c.total_markup_paise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Per-facilitator */}
          <div className="mt-6 bg-white rounded-2xl border border-slate-100 overflow-hidden shadow-sm">
            <div className="px-4 py-3 border-b border-slate-100 bg-slate-50">
              <h2 className="text-sm font-semibold text-slate-700">Per-facilitator attribution</h2>
            </div>
            {!row.per_facilitator_breakdown || row.per_facilitator_breakdown.length === 0 ? (
              <div className="p-6 text-center text-slate-400 text-sm">No subs this month.</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-slate-600 text-xs">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Facilitator</th>
                    <th className="text-right px-4 py-2 font-medium">Subs</th>
                    <th className="text-right px-4 py-2 font-medium">Total markup</th>
                  </tr>
                </thead>
                <tbody>
                  {row.per_facilitator_breakdown.map((f, i) => (
                    <tr key={f.signup_promoter_user_id || `null-${i}`} className="border-t border-slate-100">
                      <td className="px-4 py-2">
                        {f.facilitator_name ? (
                          <>
                            <p className="font-medium text-slate-900">{f.facilitator_name}</p>
                            {f.facilitator_phone && (
                              <p className="text-xs text-slate-400 font-mono">{f.facilitator_phone}</p>
                            )}
                          </>
                        ) : (
                          <p className="text-slate-400 text-xs italic">Farmer self-discovered</p>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right text-slate-700">{f.sub_count}</td>
                      <td className="px-4 py-2 text-right font-medium text-slate-900">
                        {formatRupees(f.total_markup_paise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {/* Acknowledge dialog */}
      {showAckDialog && row && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4"
          onClick={() => !acknowledging && setShowAckDialog(false)}>
          <div className="bg-white rounded-2xl max-w-md w-full p-6"
            onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-slate-900">Acknowledge receipt</h3>
            <p className="text-sm text-slate-600 mt-2">
              Confirm {formatRupees(row.amount_paid_paise)} has credited
              your account. Once acknowledged, this row locks — no
              further edits from either side.
            </p>
            <div className="mt-4">
              <label className="block text-xs text-slate-500 mb-1">Notes (optional)</label>
              <textarea
                value={caNotes}
                onChange={e => setCaNotes(e.target.value)}
                rows={3}
                placeholder="Receipt reference, date credited, anything else for the record"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div className="flex gap-2 mt-4 justify-end">
              <button
                onClick={() => setShowAckDialog(false)}
                disabled={acknowledging}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={acknowledge}
                disabled={acknowledging}
                className="px-4 py-2 rounded-lg text-white text-sm font-semibold disabled:opacity-50"
                style={{ background: colour }}
              >
                {acknowledging ? 'Saving…' : 'Confirm acknowledge'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

'use client'

// CA Portal — Monthly Payouts (settlements)
//
// 2026-12-19 — Step 4 of the two-tier pricing rollout. CA sees:
//   - open-month preview: live aggregate of what's accruing right now
//   - list of past settlement rows (newest first)
//   - for PAYMENT_INITIATED rows, a prominent Acknowledge button
// The actual Acknowledge action lives on the detail page.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import api from '@/lib/api'
import { getClient } from '@/lib/auth'

interface SettlementRow {
  id: string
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
}
interface SettlementsPayload {
  settlements: SettlementRow[]
  open_month_preview: {
    year: number
    month: number
    sub_count: number
    total_markup_paise: number
  }
}

function formatRupees(paise: number | null): string {
  if (paise == null) return '—'
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function monthLabel(year: number, month: number): string {
  return new Date(year, month - 1, 1).toLocaleString(undefined, {
    month: 'long', year: 'numeric',
  })
}
function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}
function statusChip(status: SettlementRow['status']) {
  const styles: Record<SettlementRow['status'], string> = {
    PENDING: 'bg-slate-100 text-slate-600',
    PAYMENT_INITIATED: 'bg-amber-100 text-amber-800',
    ACKNOWLEDGED: 'bg-emerald-100 text-emerald-800',
  }
  const label = status === 'PAYMENT_INITIATED' ? 'Payment initiated'
    : status.charAt(0) + status.slice(1).toLowerCase()
  return (
    <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded ${styles[status]}`}>
      {label}
    </span>
  )
}

export default function CaSettlementsPage() {
  const client = getClient()
  const clientId = client?.id
  const colour = client?.primary_colour || '#1A5C2A'

  const [data, setData] = useState<SettlementsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!clientId) return
    api.get<SettlementsPayload>(`/client/${clientId}/settlements`)
      .then(r => setData(r.data))
      .catch(e => {
        const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
        const msg = typeof detail === 'string' ? detail : (detail as { message?: string } | undefined)?.message
        setError(msg || 'Failed to load payouts.')
      })
      .finally(() => setLoading(false))
  }, [clientId])

  const pendingAck = (data?.settlements || []).find(s => s.status === 'PAYMENT_INITIATED')

  return (
    <div className="max-w-5xl mx-auto px-6 py-8">
      <h1 className="text-2xl font-bold text-slate-900">Payouts</h1>
      <p className="text-slate-500 text-sm mt-1">
        eywafarm settles your self-subscription markup monthly, usually
        before the 10th of the following month. Base price is retained
        by eywafarm; the markup you set per crop flows to you (minus
        applicable deductions).
      </p>

      {error && (
        <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Open-month preview */}
      {data && (
        <div className="mt-6 bg-white rounded-2xl border border-slate-100 p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">
            {monthLabel(data.open_month_preview.year, data.open_month_preview.month)} — accruing
          </p>
          <div className="mt-2 flex items-end gap-4">
            <p className="text-3xl font-bold text-slate-900">
              {formatRupees(data.open_month_preview.total_markup_paise)}
            </p>
            <p className="text-sm text-slate-500 mb-1">
              {data.open_month_preview.sub_count} self-sub{data.open_month_preview.sub_count === 1 ? '' : 's'} so far
            </p>
          </div>
        </div>
      )}

      {/* Pending acknowledge callout */}
      {pendingAck && (
        <div className="mt-6 bg-amber-50 border border-amber-200 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold text-amber-900">
              Payment initiated for {monthLabel(pendingAck.year, pendingAck.month)}
            </p>
            <p className="text-xs text-amber-700 mt-1">
              {formatRupees(pendingAck.amount_paid_paise)} via {pendingAck.payment_method || '—'}
              {pendingAck.payment_reference ? ` (ref: ${pendingAck.payment_reference})` : ''}
            </p>
          </div>
          <Link
            href={`/settlements/${pendingAck.id}`}
            className="px-4 py-2 rounded-xl text-white text-sm font-semibold"
            style={{ background: colour }}
          >
            Review & acknowledge →
          </Link>
        </div>
      )}

      {/* History */}
      <div className="mt-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-2">
          History
        </p>
        <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden shadow-sm">
          {loading ? (
            <div className="p-10 text-center text-slate-400 text-sm">Loading…</div>
          ) : !data || data.settlements.length === 0 ? (
            <div className="p-10 text-center text-slate-400 text-sm">
              No settlements yet. The first one lands after eywafarm
              initiates payment for your first full month of markup.
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">Month</th>
                  <th className="text-right px-4 py-2 font-medium">Subs</th>
                  <th className="text-right px-4 py-2 font-medium">Gross</th>
                  <th className="text-right px-4 py-2 font-medium">Paid</th>
                  <th className="text-left px-4 py-2 font-medium">Status</th>
                  <th className="text-left px-4 py-2 font-medium">Acknowledged</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.settlements.map(s => (
                  <tr key={s.id} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="px-4 py-2 font-medium text-slate-900">
                      {monthLabel(s.year, s.month)}
                    </td>
                    <td className="px-4 py-2 text-right text-slate-700">{s.sub_count_snapshot ?? '—'}</td>
                    <td className="px-4 py-2 text-right text-slate-700">
                      {formatRupees(s.gross_markup_paise_snapshot)}
                    </td>
                    <td className="px-4 py-2 text-right text-slate-900 font-medium">
                      {formatRupees(s.amount_paid_paise)}
                    </td>
                    <td className="px-4 py-2">{statusChip(s.status)}</td>
                    <td className="px-4 py-2 text-xs text-slate-500">{formatDateTime(s.acknowledged_at)}</td>
                    <td className="px-4 py-2 text-right">
                      <Link
                        href={`/settlements/${s.id}`}
                        className="text-xs text-blue-600 hover:text-blue-800"
                      >
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}

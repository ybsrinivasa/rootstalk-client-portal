'use client'

/**
 * Brand-choice modal (Phase 5 Chunk D, 2026-12-09).
 *
 * Shown after an LC compose when one or more composed practices
 * matched multiple own-brands and the backend returned a non-empty
 * `needs_brand_choice`. SE radio-picks one per row; Confirm commits
 * via POST /brand-list/resolve-choices. Cancel leaves the practices
 * brand-less (SE can resolve later via the practice brand-chip UI).
 *
 * 2026-12-11 — Extracted out of advisory-library/page.tsx so both the
 * browse-flow (temporarily) and the in-Timeline LC modal can reuse it.
 * Library browse compose path gets removed in Slice 4; in-Timeline
 * stays.
 */
import { useState } from 'react'
import api from '@/lib/api'

export interface BrandOption {
  brand_cosh_id: string
  brand_name: string
  manufacturer_cosh_id: string
  manufacturer_name: string | null
  source?: string
}

export interface BrandChoiceItem {
  practice_id: string
  sp_id?: string
  problem_name?: string
  timeline?: string
  common_name?: string | null
  ai_concentration?: string | null
  formulation_type?: string | null
  options: BrandOption[]
}

export function BrandChoiceModal({
  clientId, items, onDone, onCancel,
}: {
  clientId: string
  items: BrandChoiceItem[]
  onDone: () => void
  onCancel: () => void
}) {
  const [picks, setPicks] = useState<Record<string, string>>(() => {
    // First option pre-selected per the Phase 1 plan — SE can change.
    const seed: Record<string, string> = {}
    for (const item of items) {
      if (item.options[0]) seed[item.practice_id] = item.options[0].brand_cosh_id
    }
    return seed
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleConfirm() {
    setBusy(true)
    setError(null)
    try {
      const choices = Object.entries(picks).map(([practice_id, brand_cosh_id]) => ({
        practice_id, brand_cosh_id,
      }))
      await api.post(
        `/client/${clientId}/brand-list/resolve-choices`,
        { choices },
      )
      onDone()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setError(
        typeof detail === 'string'
          ? detail
          : (detail && typeof detail === 'object' && 'message' in detail)
            ? String((detail as { message: unknown }).message)
            : 'Could not save brand picks.'
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 z-50 flex items-end md:items-center justify-center p-4"
      onClick={busy ? undefined : onCancel}>
      <div
        className="bg-white rounded-xl max-w-2xl w-full max-h-[85vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 bg-white px-5 py-3 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">
            Pick brands for {items.length} practice{items.length === 1 ? '' : 's'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            More than one Own Brand matches each of these. Pick one per row — it will be attached and locked on the practice.
          </p>
        </div>
        <div className="p-5 space-y-4">
          {items.map(item => (
            <div key={item.practice_id} className="border border-slate-200 rounded-lg p-3">
              <div className="text-sm font-medium text-slate-900">
                {item.common_name || 'Practice'}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {item.ai_concentration ? `${item.ai_concentration}%` : null}
                {item.formulation_type ? ` · ${item.formulation_type}` : ''}
                {item.problem_name ? ` · ${item.problem_name}` : ''}
                {item.timeline ? ` · ${item.timeline}` : ''}
              </div>
              <div className="mt-2 space-y-1">
                {item.options.map(opt => (
                  <label
                    key={opt.brand_cosh_id}
                    className="flex items-center gap-2 text-sm py-1 px-2 rounded hover:bg-slate-50 cursor-pointer">
                    <input
                      type="radio"
                      name={`brand-${item.practice_id}`}
                      value={opt.brand_cosh_id}
                      checked={picks[item.practice_id] === opt.brand_cosh_id}
                      onChange={() => setPicks(p => ({ ...p, [item.practice_id]: opt.brand_cosh_id }))}
                      className="shrink-0"
                    />
                    <span className="font-medium text-slate-800">{opt.brand_name}</span>
                    <span className="text-slate-500 text-xs">· {opt.manufacturer_name || '—'}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
          {error && (
            <div className="bg-rose-50 border border-rose-200 rounded-md px-3 py-2 text-sm text-rose-800">
              {error}
            </div>
          )}
        </div>
        <div className="sticky bottom-0 bg-white border-t border-slate-200 px-5 py-3 flex items-center justify-end gap-3">
          <button
            onClick={onCancel}
            disabled={busy}
            className="text-sm text-slate-600 hover:text-slate-900 underline disabled:text-slate-400">
            Cancel (leave brand-less)
          </button>
          <button
            onClick={handleConfirm}
            disabled={busy}
            className="text-sm bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-medium px-4 py-1.5 rounded-md">
            {busy ? 'Saving…' : `Confirm · ${Object.keys(picks).length} brand${Object.keys(picks).length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </div>
  )
}

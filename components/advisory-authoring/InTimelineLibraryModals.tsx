'use client'

/**
 * In-Timeline library picker modals (2026-12-11).
 *
 * Launched from the "+ Add Practice" menu on any Timeline card (CCA
 * Package / CHA SpRec / CHA PGRec / QA Standard Response). Compact,
 * in-context pickers scoped to the parent surface's crop and the
 * clicked Timeline — no page navigation, no destination picker.
 *
 *   AddFromPackageLibraryModal — browses sa_package_crop_practice
 *     filtered by crop_cosh_id. Nested category accordion;
 *     batch-select; Insert.
 *
 *   AddFromLabelClaimModal — browses cibrc_label_claim_practice
 *     filtered by crop + chemistry class + optional pest. Flat list
 *     of molecule rows; batch-select; Insert.
 *
 * Parent-surface agnostic: caller constructs `composeUrl` from the
 * parent context (package / sp-rec / pg-rec / standard-response).
 * Backend has one composer helper per library + one endpoint per
 * parent surface (all share the shared helpers).
 */
import { useEffect, useMemo, useState } from 'react'
import api from '@/lib/api'
import { BrandChoiceModal, type BrandChoiceItem } from './BrandChoiceModal'

// ─── Shared types ───────────────────────────────────────────────────────

interface PLPractice {
  id: string
  display_order: number
  l0: string | null
  l1: string | null
  l2: string | null
  common_name_of_input: string | null
  ai_concentration: string | null
  formulation_type: string | null
  dosage_qty: string | null
  dosage_unit: string | null
  application_method: string | null
  general_information: string | null
  instructions: string | null
  // 2026-12-11 — SA/CM → SE guidance; library-only, truncated below.
  curator_note: string | null
  // 2026-12-20 — Humanised value chip from backend
  // (_summarise_elements). Shown after the taxonomy chips.
  values_summary: string | null
}
interface PLCategory {
  id: string
  name: string
  display_order: number
  practices: PLPractice[]
  children: PLCategory[]
}
interface PLPayload {
  crop: { cosh_id: string; name_en: string }
  categories: PLCategory[]
}

// CHA Advisory Library — same shape backend returns from
// `/client/{cid}/advisory-library/{cropId}` after the 2026-12-11
// payload flattening (crop → problems → practices; timing axis gone).
interface AdvLibraryPractice {
  id: string
  source_row: number
  or_group: number
  and_group: number
  l0: string | null
  l1: string | null
  l2: string | null
  common_name_of_input: string | null
  ai_concentration: string | null
  formulation_type: string | null
  dosage_qty: string | null
  dosage_unit: string | null
  application_method: string | null
  general_information: string | null
  instructions: string | null
  cosh_match_notes: string | null
}
interface AdvLibraryProblem {
  name: string
  practices: AdvLibraryPractice[]
}
interface AdvLibraryPayload {
  crop: { cosh_id: string; name_en: string }
  problems: AdvLibraryProblem[]
}

interface LcRow {
  id: string
  common_name_of_input: string | null
  ai_concentration: string | null
  formulation_type: string | null
  formulation_dosage: string | null
  formulation_dosage_unit: string | null
  application_method: string | null
  crop_cosh_id: string | null
  crop_name_raw: string | null
  pest_name_raw: string | null
}
interface PestRef { cosh_id: string; name_en: string; full_name_en: string }
interface LCGroupResponse {
  family: string | null
  members: { cosh_id: string; name: string }[]
  rows: LcRow[]
}


// ─── Package Library compact modal ───────────────────────────────────

export function AddFromPackageLibraryModal({
  clientId, cropId, cropName, timelineName, composeUrl,
  onInserted, onClose,
}: {
  clientId: string
  cropId: string
  cropName: string
  timelineName: string
  // Full backend path for the Package Library composer on the parent
  // surface — e.g. `/client/{cid}/sp-recommendations/{spId}/timelines/
  // {tlId}/package-library/compose`.
  composeUrl: string
  onInserted: (count: { composed: number; duplicates: number }) => void
  onClose: () => void
}) {
  const [payload, setPayload] = useState<PLPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [openCats, setOpenCats] = useState<Set<string>>(new Set())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api.get<PLPayload>(`/client/${clientId}/package-library/${cropId}`)
      .then(r => setPayload(r.data))
      .catch(() => setPayload({ crop: { cosh_id: cropId, name_en: cropName }, categories: [] }))
      .finally(() => setLoading(false))
  }, [clientId, cropId, cropName])

  function countPractices(cats: PLCategory[]): number {
    return cats.reduce((a, c) => a + c.practices.length + countPractices(c.children), 0)
  }
  function toggleCat(id: string) {
    setOpenCats(p => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id); else n.add(id)
      return n
    })
  }
  function togglePractice(id: string) {
    setSelected(p => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id); else n.add(id)
      return n
    })
  }

  async function insert() {
    if (selected.size === 0) return
    setSubmitting(true); setError('')
    try {
      const { data } = await api.post<{ composed: unknown[]; duplicates: unknown[] }>(
        composeUrl,
        { library_practice_ids: Array.from(selected) },
      )
      onInserted({ composed: data.composed.length, duplicates: data.duplicates.length })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } }
      setError(err.response?.data?.detail || 'Insert failed')
    } finally { setSubmitting(false) }
  }

  const totalPractices = payload ? countPractices(payload.categories) : 0

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
      onClick={() => !submitting && onClose()}>
      <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[85vh] flex flex-col"
        onClick={e => e.stopPropagation()}>
        <div className="px-5 py-3 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            Add from Package Library
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {cropName} · {timelineName}
          </p>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {loading && <p className="text-sm text-slate-500">Loading…</p>}
          {!loading && totalPractices === 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-6 text-center">
              <p className="text-sm text-amber-900">
                No published Package Library practices for {cropName} yet.
              </p>
            </div>
          )}
          {!loading && totalPractices > 0 && payload && (
            <div className="space-y-2">
              {payload.categories.map(cat => (
                <CategoryBlock key={cat.id} cat={cat} depth={1}
                  openCats={openCats} onToggleCat={toggleCat}
                  selected={selected} onTogglePractice={togglePractice} />
              ))}
            </div>
          )}
        </div>
        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between">
          <div className="text-xs text-slate-600">
            {selected.size > 0
              ? <>{selected.size} selected</>
              : <span className="text-slate-400">Pick one or more practices</span>}
            {error && <span className="ml-3 text-red-600">{error}</span>}
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} disabled={submitting}
              className="text-sm text-slate-600 px-4 py-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-50">
              Cancel
            </button>
            <button onClick={insert} disabled={submitting || selected.size === 0}
              className="bg-emerald-600 text-white text-sm font-medium px-4 py-1.5 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
              {submitting ? 'Inserting…' : `Insert ${selected.size}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function CategoryBlock({
  cat, depth, openCats, onToggleCat, selected, onTogglePractice,
}: {
  cat: PLCategory
  depth: number
  openCats: Set<string>
  onToggleCat: (id: string) => void
  selected: Set<string>
  onTogglePractice: (id: string) => void
}) {
  const isOpen = openCats.has(cat.id) || depth === 1
  const hasChildren = cat.children.length > 0
  const indent = (depth - 1) * 12
  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden"
      style={{ marginLeft: `${indent}px` }}>
      <button onClick={() => onToggleCat(cat.id)}
        className="w-full px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center text-left hover:bg-slate-100">
        <span className="text-slate-400 mr-2 text-xs">{isOpen ? '▾' : '▸'}</span>
        <span className="text-xs font-semibold text-slate-800">{cat.name}</span>
        <span className="ml-2 text-[11px] text-slate-500">
          {cat.practices.length} direct{hasChildren && `, ${cat.children.length} sub`}
        </span>
      </button>
      {isOpen && (
        <>
          {cat.practices.length > 0 && (
            <div className="divide-y divide-slate-100">
              {cat.practices.sort((a, b) => a.display_order - b.display_order).map(p => (
                <label key={p.id}
                  className="flex items-start gap-2 px-3 py-1.5 hover:bg-slate-50 cursor-pointer">
                  <input type="checkbox" checked={selected.has(p.id)}
                    onChange={() => onTogglePractice(p.id)} className="mt-0.5" />
                  <div className="flex-1 min-w-0 text-xs">
                    {(p.common_name_of_input || p.general_information) && (
                      <div className="font-medium text-slate-900">
                        {p.common_name_of_input || p.general_information}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                      <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l1} · {p.l2}</span>
                      {/* 2026-12-20 — Humanised value chip (e.g. "60 · cm"). */}
                      {p.values_summary && (
                        <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.values_summary}</span>
                      )}
                      {p.ai_concentration && (
                        <span>AI: {p.ai_concentration}{p.formulation_type ? ` ${p.formulation_type}` : ''}</span>
                      )}
                      {p.dosage_qty && (
                        <span>Dose: {p.dosage_qty}{p.dosage_unit ? ` ${p.dosage_unit}` : ''}</span>
                      )}
                    </div>
                    {p.curator_note && (
                      <PLCuratorNoteChip note={p.curator_note} />
                    )}
                  </div>
                </label>
              ))}
            </div>
          )}
          {hasChildren && (
            <div className="p-1.5 space-y-1.5 bg-slate-50/30">
              {cat.children.map(c => (
                <CategoryBlock key={c.id} cat={c} depth={depth + 1}
                  openCats={openCats} onToggleCat={onToggleCat}
                  selected={selected} onTogglePractice={onTogglePractice} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}


// ─── Label Claim compact modal ───────────────────────────────────────

export function AddFromLabelClaimModal({
  clientId, cropId, cropName, timelineName, composeUrl,
  pestCoshId, onInserted, onClose,
}: {
  clientId: string
  cropId: string
  cropName: string
  timelineName: string
  // Full backend path for the Label Claim composer on the parent
  // surface — e.g. `/client/{cid}/pg-recommendations/{pgId}/timelines/
  // {tlId}/label-claim/compose`.
  composeUrl: string
  // 2026-12-12 — SpRec passes its specific_problem_cosh_id here so
  // the pest dropdown auto-selects the SpRec's pest on mount. Silent
  // no-op when the pest isn't in the LC INSECTICIDE catalog for this
  // crop (e.g. SpRec is for a disease rather than an insect pest).
  // Other parent surfaces (CCA Package, QA SR) omit this prop.
  pestCoshId?: string
  onInserted: (count: { composed: number; duplicates: number }) => void
  onClose: () => void
}) {
  const [rows, setRows] = useState<LcRow[]>([])
  const [loading, setLoading] = useState(true)
  const [pests, setPests] = useState<PestRef[]>([])
  const [pestId, setPestId] = useState<string>('')
  // 2026-12-12 — view-mode toggle. 'auto' = by-pest if pestId set,
  // else by-crop (prior default). 'by-crop-group' = span the family.
  const [viewMode, setViewMode] = useState<'auto' | 'by-crop-group'>('auto')
  const [groupMeta, setGroupMeta] = useState<LCGroupResponse | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  // 2026-12-13 — chemistry filter chips (Option A). Default = "ALL" so
  // the modal surfaces both insecticide + fungicide claims for the
  // (crop, pest) context by default. User can narrow via chips.
  const [chemistryClasses, setChemistryClasses] = useState<{ value: string; label: string }[]>([])
  const [chemistryClass, setChemistryClass] = useState<string>('ALL')
  // Brand-choice step. After compose, if the backend returns a
  // non-empty needs_brand_choice, we stay mounted + render the brand
  // picker over this modal. User confirms/cancels → then we call
  // onInserted and the parent closes us.
  const [brandChoices, setBrandChoices] = useState<BrandChoiceItem[]>([])
  const [pendingCounts, setPendingCounts] = useState<{ composed: number; duplicates: number } | null>(null)

  useEffect(() => {
    api.get<{ value: string; label: string }[]>(
      `/client/${clientId}/advisory-library/label-claim/chemistry-classes`,
    ).then(r => setChemistryClasses(r.data))
      .catch(() => setChemistryClasses([]))
  }, [clientId])

  useEffect(() => {
    api.get<PestRef[]>(`/client/${clientId}/advisory-library/label-claim/pests`, {
      params: { crop_cosh_id: cropId, chemistry_class: chemistryClass },
    }).then(r => {
      setPests(r.data)
      // 2026-12-12 — auto-select the SpRec's pest when provided AND
      // actually present in the catalog. Silent no-op if the SpRec's
      // pest isn't registered under this crop for the current
      // chemistry filter (e.g. disease SpRecs with INSECTICIDE
      // selected). SE can still switch chemistry + pick manually.
      if (pestCoshId && r.data.some(p => p.cosh_id === pestCoshId)) {
        setPestId(pestCoshId)
      }
    }).catch(() => setPests([]))
  }, [clientId, cropId, pestCoshId, chemistryClass])

  useEffect(() => {
    setLoading(true)
    const params: Record<string, string> = {
      crop_cosh_id: cropId, chemistry_class: chemistryClass,
    }
    if (viewMode === 'by-crop-group') {
      api.get<LCGroupResponse>(
        `/client/${clientId}/advisory-library/label-claim/by-crop-group`,
        { params },
      )
        .then(r => { setRows(r.data.rows); setGroupMeta(r.data) })
        .catch(() => { setRows([]); setGroupMeta(null) })
        .finally(() => setLoading(false))
      return
    }
    setGroupMeta(null)
    const url = pestId
      ? `/client/${clientId}/advisory-library/label-claim/by-pest`
      : `/client/${clientId}/advisory-library/label-claim/by-crop`
    if (pestId) params.pest_cosh_id = pestId
    api.get<LcRow[]>(url, { params })
      .then(r => setRows(r.data))
      .catch(() => setRows([]))
      .finally(() => setLoading(false))
  }, [clientId, cropId, pestId, viewMode, chemistryClass])

  function toggle(id: string) {
    setSelected(p => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id); else n.add(id)
      return n
    })
  }

  async function insert() {
    if (selected.size === 0) return
    setSubmitting(true); setError('')
    try {
      const { data } = await api.post<{
        composed: unknown[]
        duplicates: unknown[]
        needs_brand_choice?: BrandChoiceItem[]
      }>(
        composeUrl,
        { library_ids: Array.from(selected) },
      )
      const counts = {
        composed: data.composed.length,
        duplicates: data.duplicates.length,
      }
      const picks = data.needs_brand_choice || []
      if (picks.length > 0) {
        // Stay mounted; BrandChoiceModal renders on top. onInserted
        // fires after user resolves (confirms or cancels) the picks.
        setPendingCounts(counts)
        setBrandChoices(picks)
      } else {
        onInserted(counts)
      }
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } }
      setError(err.response?.data?.detail || 'Insert failed')
    } finally { setSubmitting(false) }
  }

  function finishBrandStep() {
    const counts = pendingCounts
    setBrandChoices([])
    setPendingCounts(null)
    if (counts) onInserted(counts)
  }

  // 2026-12-12 — client-side free-text filter over already-fetched
  // rows. Case-insensitive substring match against molecule name,
  // ai concentration, formulation, application method, pest name,
  // crop name. Re-runs on every keystroke but rows are typically
  // under a few hundred so it's instant.
  const [searchQuery, setSearchQuery] = useState('')
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(r => {
      const hay = [
        r.common_name_of_input, r.ai_concentration, r.formulation_type,
        r.application_method, r.pest_name_raw, r.crop_name_raw,
      ].filter(Boolean).join(' ').toLowerCase()
      return hay.includes(q)
    })
  }, [rows, searchQuery])
  const uniqueMolecules = useMemo(
    () => new Set(filteredRows.map(r => r.common_name_of_input || '')).size,
    [filteredRows],
  )

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
      onClick={() => !submitting && onClose()}>
      <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[85vh] flex flex-col"
        onClick={e => e.stopPropagation()}>
        <div className="px-5 py-3 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            Add from Label Claim
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {cropName} · {timelineName}
          </p>
        </div>
        {chemistryClasses.length > 1 && (
          <div className="px-5 py-2 border-b border-slate-100 bg-white flex items-center gap-1.5 flex-wrap">
            <span className="text-xs text-slate-500 mr-1">Chemistry:</span>
            {chemistryClasses.map(cc => (
              <button
                key={cc.value}
                type="button"
                onClick={() => { setChemistryClass(cc.value); setSelected(new Set()) }}
                className={`text-[11px] px-2 py-0.5 rounded-full border ${
                  chemistryClass === cc.value
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                }`}>
                {cc.label}
              </button>
            ))}
          </div>
        )}
        <div className="px-5 py-2.5 border-b border-slate-100 bg-slate-50 flex items-center gap-2 flex-wrap">
          <label className="text-xs text-slate-600">Filter by pest:</label>
          <select value={pestId} disabled={viewMode === 'by-crop-group'}
            onChange={e => { setPestId(e.target.value); setSelected(new Set()) }}
            className="text-xs border border-slate-300 rounded px-2 py-1 bg-white disabled:bg-slate-100 disabled:text-slate-400">
            <option value="">All pests — show every molecule approved on this crop</option>
            {pests.map(p => (
              <option key={p.cosh_id} value={p.cosh_id}>{p.name_en}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => { setViewMode(viewMode === 'by-crop-group' ? 'auto' : 'by-crop-group'); setSelected(new Set()) }}
            className={`text-[11px] px-2 py-1 rounded border ${
              viewMode === 'by-crop-group'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-white text-emerald-700 border-emerald-300 hover:bg-emerald-50'
            }`}
            title="Also show molecules approved for other crops in this one's group (cucurbits / crucifers / citrus / capsicum)">
            {viewMode === 'by-crop-group' ? '✓ CropGroup' : '+ CropGroup'}
          </button>
          <div className="relative">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search molecule, pest, …"
              className="text-xs border border-slate-300 rounded pl-6 pr-6 py-1 bg-white w-44"
            />
            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-[11px]">🔍</span>
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')}
                className="absolute right-1 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-[12px] leading-none px-1"
                title="Clear search">
                ×
              </button>
            )}
          </div>
          <span className="ml-auto text-[11px] text-slate-500">
            {searchQuery && filteredRows.length !== rows.length
              ? <>{filteredRows.length} of {rows.length} rows · {uniqueMolecules} molecule{uniqueMolecules === 1 ? '' : 's'}</>
              : <>{filteredRows.length} row{filteredRows.length === 1 ? '' : 's'} · {uniqueMolecules} molecule{uniqueMolecules === 1 ? '' : 's'}</>}
          </span>
        </div>
        {viewMode === 'by-crop-group' && groupMeta && (
          <div className="px-5 py-1.5 text-[11px] text-slate-600 bg-emerald-50/50 border-b border-emerald-100">
            {groupMeta.family ? (
              <>
                <span className="font-semibold capitalize">{groupMeta.family}</span>
                {' '}family — spanning {groupMeta.members.map(m => m.name).join(', ')}.
              </>
            ) : (
              <>No crop-group defined for {cropName}. Turn off CropGroup to go back.</>
            )}
          </div>
        )}
        <div className="flex-1 overflow-y-auto">
          {loading && <p className="text-sm text-slate-500 p-5">Loading…</p>}
          {!loading && rows.length === 0 && (
            <div className="p-5">
              <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-6 text-center">
                <p className="text-sm text-amber-900">
                  No CIBRC Label Claim rows for {cropName}
                  {pestId && ' with this pest filter'}.
                </p>
              </div>
            </div>
          )}
          {!loading && rows.length > 0 && filteredRows.length === 0 && (
            <div className="p-5">
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-6 text-center">
                <p className="text-sm text-slate-700">
                  No rows match <strong>&ldquo;{searchQuery}&rdquo;</strong>.
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="mt-2 text-xs text-emerald-700 hover:underline">
                  Clear search
                </button>
              </div>
            </div>
          )}
          {!loading && filteredRows.length > 0 && (
            <div className="divide-y divide-slate-100">
              {filteredRows.map(r => (
                <label key={r.id}
                  className="flex items-start gap-2 px-5 py-2 hover:bg-slate-50 cursor-pointer">
                  <input type="checkbox" checked={selected.has(r.id)}
                    onChange={() => toggle(r.id)} className="mt-0.5" />
                  <div className="flex-1 min-w-0 text-xs">
                    <div className="font-medium text-slate-900">
                      {r.common_name_of_input || '(unknown)'}
                      {r.ai_concentration && (
                        <span className="ml-2 text-slate-600 font-normal">
                          {r.ai_concentration}{r.formulation_type ? ` ${r.formulation_type}` : ''}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                      {r.formulation_dosage && (
                        <span>Dose: {r.formulation_dosage}{r.formulation_dosage_unit ? ` ${r.formulation_dosage_unit}` : ''}</span>
                      )}
                      {r.application_method && (<span>Method: {r.application_method}</span>)}
                      {viewMode === 'by-crop-group' && r.crop_name_raw && (
                        <span className="px-1.5 py-0.5 bg-sky-100 text-sky-800 rounded"
                          title="CIBRC-approved on this crop; picking extends the claim to your crop.">
                          Crop: {r.crop_name_raw}
                        </span>
                      )}
                      {!pestId && r.pest_name_raw && (<span className="italic text-slate-400">approved for {r.pest_name_raw}</span>)}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          )}
        </div>
        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between">
          <div className="text-xs text-slate-600">
            {selected.size > 0
              ? <>{selected.size} selected</>
              : <span className="text-slate-400">Pick one or more molecules</span>}
            {error && <span className="ml-3 text-red-600">{error}</span>}
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} disabled={submitting}
              className="text-sm text-slate-600 px-4 py-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-50">
              Cancel
            </button>
            <button onClick={insert} disabled={submitting || selected.size === 0}
              className="bg-emerald-600 text-white text-sm font-medium px-4 py-1.5 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
              {submitting ? 'Inserting…' : `Insert ${selected.size}`}
            </button>
          </div>
        </div>
      </div>
      {brandChoices.length > 0 && (
        <BrandChoiceModal
          clientId={clientId}
          items={brandChoices}
          onDone={finishBrandStep}
          onCancel={finishBrandStep}
        />
      )}
    </div>
  )
}


// 2026-12-11 — Compact mirror of CuratorNoteChip (from advisory-
// library/page.tsx). Kept local so the in-Timeline modal stays
// self-contained; a future refactor can extract to a shared helper
// if other library pickers need the same affordance. Click-to-expand
// without touching the parent <label>'s checkbox toggle.
function PLCuratorNoteChip({ note }: { note: string }) {
  const [expanded, setExpanded] = useState(false)
  const TRUNCATE = 80
  const short = note.length > TRUNCATE
  const shown = !expanded && short ? note.slice(0, TRUNCATE).trim() + '…' : note
  return (
    <div className="mt-1 text-[11px] bg-indigo-50 border border-indigo-100 rounded px-2 py-1 cursor-default"
      onClick={e => { e.preventDefault(); e.stopPropagation() }}>
      <span className="font-semibold text-indigo-900 mr-1">SE note:</span>
      <span className="text-slate-700">{shown}</span>
      {short && (
        <button
          type="button"
          onClick={e => { e.stopPropagation(); e.preventDefault(); setExpanded(v => !v) }}
          className="ml-1 text-indigo-700 hover:text-indigo-900 underline">
          {expanded ? 'less' : 'more'}
        </button>
      )}
    </div>
  )
}


// ─── CHA Advisory Library compact modal (2026-12-11 PM) ─────────────
//
// Fetches the SA Advisory Library for the SpRec's crop (an existing
// endpoint from before the library→reference migration — payload is
// {crop, problems: [{name, practices}]}). Filters problems to the
// matching problem name (SpRec's specific_problem bare name, case-
// insensitive + slash-split). Lists the filtered problem's practices
// with checkboxes. Insert composes via a new in-Timeline endpoint on
// the backend; brand-choice follows the same flow as the LC modal.
//
// Why a separate modal rather than reusing the Package Library one:
// different payload shape (problems vs categories), different
// dedup signature (problem-scoped + GI/ITK-tolerant), and the row
// metadata we want to surface is different (instructions > ai text
// for GI practices).

export function AddFromAdvisoryLibraryModal({
  clientId, cropId, cropName, problemName, timelineName, composeUrl,
  onInserted, onClose,
}: {
  clientId: string
  cropId: string
  cropName: string
  // SpRec's specific-problem bare name (crop prefix stripped). The
  // modal filters the library's `problems[]` to this name (case-
  // insensitive + slash-split). Required — this modal doesn't make
  // sense without a problem scope.
  problemName: string
  timelineName: string
  composeUrl: string
  onInserted: (count: { composed: number; duplicates: number }) => void
  onClose: () => void
}) {
  const [payload, setPayload] = useState<AdvLibraryPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [brandChoices, setBrandChoices] = useState<BrandChoiceItem[]>([])
  const [pendingCounts, setPendingCounts] = useState<{ composed: number; duplicates: number } | null>(null)
  const [chips, setChips] = useState<Record<string, 'PEST' | 'CROP' | 'CROP_GROUP'>>({})

  useEffect(() => {
    api.get<AdvLibraryPayload>(`/client/${clientId}/advisory-library/${cropId}`)
      .then(r => setPayload(r.data))
      .catch(() => setPayload({ crop: { cosh_id: cropId, name_en: cropName }, problems: [] }))
      .finally(() => setLoading(false))
    // Label Claim chips — PEST tier fires via server-side resolution
    // of each library row's problem_name → pest_cosh_id against LC
    // pest_name_raw. Parallel fetch so chips land as soon as ready.
    api.get<{ chips: Record<string, 'PEST' | 'CROP' | 'CROP_GROUP'> }>(
      `/client/${clientId}/advisory-library/${cropId}/label-claim-chips`,
    ).then(r => setChips(r.data.chips || {}))
      .catch(() => setChips({}))
  }, [clientId, cropId, cropName])

  // Problem-name matcher. Two shape mismatches to bridge:
  //
  // (a) The SpRec's `problemName` arrives with the crop prefix
  //     ("Tomato - Fusarium Wilt"), because `/cha-sp/specific-problems`
  //     returns the Cosh biological_name as-is. The library's
  //     `problem_name` column stores the bare xlsx value
  //     ("Fusarium Wilt"). Strip `"{cropName} - "` from the target
  //     before matching — same strip the backend's
  //     composed-state-by-crop endpoint does.
  //
  // (b) Slash variants: "Root Grub/White Grub" library row should
  //     match "Root Grub" SpRec (and vice versa). Case-insensitive +
  //     split both sides on `/`; overlap on any segment counts as
  //     match. Covers obvious alias cases without the full backend
  //     pest_aliases reverse map.
  const matchingProblem = useMemo(() => {
    if (!payload) return null
    const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
    const prefix = `${cropName.trim().toLowerCase()} - `
    const stripPrefix = (s: string) => {
      const n = normalize(s)
      return n.startsWith(prefix) ? n.slice(prefix.length).trim() : n
    }
    const targetBare = stripPrefix(problemName)
    const target = new Set(
      targetBare.split('/').map(x => x.trim()).filter(Boolean)
    )
    for (const prob of payload.problems) {
      const nameSegments = new Set(
        stripPrefix(prob.name).split('/').map(x => x.trim()).filter(Boolean)
      )
      // Overlap on any segment counts as a match.
      for (const seg of target) {
        if (nameSegments.has(seg)) return prob
      }
    }
    return null
  }, [payload, problemName, cropName])

  function togglePractice(id: string) {
    setSelected(p => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id); else n.add(id)
      return n
    })
  }

  async function insert() {
    if (selected.size === 0) return
    setSubmitting(true); setError('')
    try {
      const { data } = await api.post<{
        composed: unknown[]
        duplicates: unknown[]
        needs_brand_choice?: BrandChoiceItem[]
      }>(
        composeUrl,
        { library_practice_ids: Array.from(selected) },
      )
      const counts = {
        composed: data.composed.length,
        duplicates: data.duplicates.length,
      }
      const picks = data.needs_brand_choice || []
      if (picks.length > 0) {
        setPendingCounts(counts)
        setBrandChoices(picks)
      } else {
        onInserted(counts)
      }
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } }
      setError(err.response?.data?.detail || 'Insert failed')
    } finally { setSubmitting(false) }
  }

  function finishBrandStep() {
    const counts = pendingCounts
    setBrandChoices([])
    setPendingCounts(null)
    if (counts) onInserted(counts)
  }

  const practices = matchingProblem?.practices || []
  // Display name — strip the "{crop} - " prefix if the SpRec name
  // carries it, so the modal subtitle reads cleanly ("Tomato ·
  // Fusarium Wilt" instead of "Tomato · Tomato - Fusarium Wilt").
  const problemBare = (() => {
    const prefix = `${cropName.trim().toLowerCase()} - `
    const n = problemName.trim()
    return n.toLowerCase().startsWith(prefix) ? n.slice(prefix.length) : n
  })()

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
      onClick={() => !submitting && onClose()}>
      <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[85vh] flex flex-col"
        onClick={e => e.stopPropagation()}>
        <div className="px-5 py-3 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            Add from CHA Library
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {cropName} · {problemBare} · {timelineName}
          </p>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {loading && <p className="text-sm text-slate-500">Loading…</p>}
          {!loading && !matchingProblem && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-6 text-center">
              <p className="text-sm text-amber-900">
                No library content for {cropName} · {problemBare}.
              </p>
              <p className="text-xs text-amber-800 mt-1">
                Either the published CHA doc for this crop has no entry for this problem, or the names don't match. Check the SA upload.
              </p>
            </div>
          )}
          {!loading && matchingProblem && practices.length === 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-6 text-center">
              <p className="text-sm text-amber-900">
                Library has {problemBare} but no practices under it.
              </p>
            </div>
          )}
          {!loading && practices.length > 0 && (
            <div className="divide-y divide-slate-100">
              {practices.map(p => (
                <label key={p.id}
                  className="flex items-start gap-2 px-2 py-2 hover:bg-slate-50 cursor-pointer">
                  <input type="checkbox" checked={selected.has(p.id)}
                    onChange={() => togglePractice(p.id)} className="mt-0.5" />
                  <div className="flex-1 min-w-0 text-xs">
                    {/* 2026-12-20 — Drop the '(blank)' fallback literal. CHA
                        advisory library doesn't currently emit a server-computed
                        values_summary (unlike Package Library); if we see the same
                        "nothing to show" symptom on CHA non-input rows, mirror the
                        Package Library router's _summarise_elements on the CHA
                        backend. Scope note left here deliberately. */}
                    {(p.common_name_of_input || p.general_information) && (
                      <div className="font-medium text-slate-900">
                        {p.common_name_of_input || p.general_information}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                      <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l0}</span>
                      {p.l1 && p.l2 && (
                        <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l1} · {p.l2}</span>
                      )}
                      {chips[p.id] === 'PEST' && (
                        <span className="bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold"
                          title="CIBRC-approved for this crop + this pest.">
                          Pest Label Claim
                        </span>
                      )}
                      {chips[p.id] === 'CROP' && (
                        <span className="bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-semibold"
                          title="CIBRC-approved for this crop but for a different pest.">
                          Crop Label Claim
                        </span>
                      )}
                      {chips[p.id] === 'CROP_GROUP' && (
                        <span className="bg-sky-100 text-sky-800 px-1.5 py-0.5 rounded font-semibold"
                          title="CIBRC-approved for a related crop in the same family.">
                          CropGroup Label Claim
                        </span>
                      )}
                      {p.ai_concentration && (
                        <span>AI: {p.ai_concentration}{p.formulation_type ? ` ${p.formulation_type}` : ''}</span>
                      )}
                      {p.dosage_qty && (
                        <span>Dose: {p.dosage_qty}{p.dosage_unit ? ` ${p.dosage_unit}` : ''}</span>
                      )}
                      {p.application_method && (<span>Method: {p.application_method}</span>)}
                    </div>
                    {p.instructions && (
                      <div className="text-[11px] text-slate-400 mt-0.5 italic">{p.instructions}</div>
                    )}
                  </div>
                </label>
              ))}
            </div>
          )}
        </div>
        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between">
          <div className="text-xs text-slate-600">
            {selected.size > 0
              ? <>{selected.size} selected</>
              : <span className="text-slate-400">Pick one or more practices</span>}
            {error && <span className="ml-3 text-red-600">{error}</span>}
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} disabled={submitting}
              className="text-sm text-slate-600 px-4 py-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-50">
              Cancel
            </button>
            <button onClick={insert} disabled={submitting || selected.size === 0}
              className="bg-emerald-600 text-white text-sm font-medium px-4 py-1.5 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
              {submitting ? 'Inserting…' : `Insert ${selected.size}`}
            </button>
          </div>
        </div>
      </div>
      {brandChoices.length > 0 && (
        <BrandChoiceModal
          clientId={clientId}
          items={brandChoices}
          onDone={finishBrandStep}
          onCancel={finishBrandStep}
        />
      )}
    </div>
  )
}


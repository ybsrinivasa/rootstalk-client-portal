'use client'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import api from '@/lib/api'
import { getClient } from '@/lib/auth'

// Avoid prop-drilling through 3 render layers (ProblemCard →
// StageBlock → TimingBlock → PracticeRow). Only PracticeRow + the
// preview reader need the selection; Context is tidier here than
// threading props.
interface SelectionCtx {
  selected: Set<string>
  togglePractice: (id: string) => void
  // Batch toggle for OR/AND groups: if any in the set are already
  // selected we DESELECT all; otherwise we SELECT all. Handles
  // the indeterminate case by resolving to "all-in" state.
  toggleGroup: (ids: string[]) => void
  // Phase 4 Slice 3 Phase D (2026-12-07) — "Added" badge support.
  // The lookup takes (problem_name, timing, dedup_key) and returns
  // the composed entry if that molecule is already in the current
  // crop's DRAFT SpRec. null = not composed, or no composed-state
  // data loaded yet.
  lookupComposed: (problemName: string, timing: string, dkey: string) =>
    { source: string | null; sp_status: string | null } | null
}
const SelectionContext = createContext<SelectionCtx>({
  selected: new Set(),
  togglePractice: () => {},
  toggleGroup: () => {},
  lookupComposed: () => null,
})

// Advisory Library (Phase 2 Slice 3, 2026-12-02)
// Read-only browser of the SA-published crop-health advisory library.
// Lets SE/CA/CM-EDIT see every curated practice per problem + stage +
// timing, with OR / AND relations and L0 categories clearly marked.
// Checkbox selection + "Add to recommendation" compose flow is Phase 3.
//
// Phase 4 Slice 3 Phase B (2026-12-07): added a source toggle at the
// top of the page — Advisory Library | Label Claim — so SE can also
// browse CIBRC regulatory-approved molecules. Within Label Claim, a
// chemistry sub-tab (Insecticides for MVP, Fungicides/Herbicides/
// Acaricides when their doc types ship), a crop dropdown, a pest
// dropdown with Pest-level / Crop-level view toggle, and a flat list
// of molecule rows with checkboxes. The Add button is 3-way for
// relationships (Independent / OR group / AND group) — compose to
// SpRecommendation is Phase C of Slice 3, not yet wired.

interface CropRef { cosh_id: string; name_en: string }
interface PestRef { cosh_id: string; name_en: string; full_name_en: string }
interface ChemistryClassRef { value: string; label: string }
interface LabelClaimRow {
  id: string
  chemistry_class: string
  crop_cosh_id: string | null
  crop_name_raw: string | null
  pest_cosh_id: string | null
  pest_name_raw: string | null
  common_name_of_input: string | null
  common_name_cosh_id: string | null
  ai_concentration: string | null
  formulation_type: string | null
  ai_dosage: string | null
  ai_dosage_unit: string | null
  formulation_dosage: string | null
  formulation_dosage_unit: string | null
  application_method: string | null
  waiting_period_days: number | null
  volume_per_plant: string | null
  volume_per_plant_unit: string | null
  dosage_note: string | null
  cosh_match_notes: string | null
}

type SourceTab = 'advisory' | 'label-claim' | 'brand-list' | 'package-library'

interface LibraryPractice {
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
interface LibraryTiming { timing: string; practices: LibraryPractice[] }
interface LibraryProblem { name: string; timings: LibraryTiming[] }
interface LibraryPayload {
  crop: CropRef
  problems: LibraryProblem[]
}

export default function AdvisoryLibraryPage() {
  const client = getClient()
  const clientId = client?.id

  const [source, setSource] = useState<SourceTab>('advisory')

  const [crops, setCrops] = useState<CropRef[]>([])
  const [cropsLoading, setCropsLoading] = useState(true)
  const [cropId, setCropId] = useState('')
  const [library, setLibrary] = useState<LibraryPayload | null>(null)
  const [libLoading, setLibLoading] = useState(false)

  // Expanded problem accordion state.
  const [openProblems, setOpenProblems] = useState<Set<string>>(new Set())

  // Per-practice selection state. Set of practice ids the SE has
  // ticked for inclusion in a (future) SpRecommendation. Scoped
  // to the currently-shown crop — switching crops clears it
  // (with confirm if non-empty). Slice 5 will wire the Confirm
  // step to the actual write path.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [showPreview, setShowPreview] = useState(false)

  // Phase 4 Slice 3 Phase D: bulk composed-state for this crop. Each
  // entry is keyed on (problem_name_lower, timing_lower, dedup_key)
  // for fast per-row lookup. Refetched when the crop changes.
  const [composedByCrop, setComposedByCrop] = useState<Map<string, { source: string | null; sp_status: string | null }>>(new Map())
  useEffect(() => {
    if (!clientId || !cropId) { setComposedByCrop(new Map()); return }
    api.get<{
      composed: Array<{
        problem_name: string
        timeline_band: string
        source: string | null
        sp_status: string | null
        dedup_key: {
          common_name: string
          ai_concentration: string
          formulation_type: string
          application_method: string
          description: string
        }
      }>
    }>(`/client/${clientId}/advisory-library/composed-state-by-crop`, {
      params: { crop_cosh_id: cropId },
    }).then(r => {
      const m = new Map<string, { source: string | null; sp_status: string | null }>()
      for (const e of r.data.composed) {
        const k = [
          // Collapse internal whitespace on problem_name so agri-team
          // vs Cosh spacing drift (`Mealy Bug` ↔ `Mealybug`, `Catface`
          // ↔ `Cat Face`, `Sunscald` ↔ `Sun Scald`) still matches the
          // library row. Mirrors _ws_collapse in the backend resolver
          // (2026-12-09).
          (e.problem_name || '').toLowerCase().replace(/\s+/g, ''),
          (e.timeline_band || '').trim().toLowerCase(),
          dedupKey(
            e.dedup_key.common_name,
            e.dedup_key.ai_concentration,
            e.dedup_key.formulation_type,
            e.dedup_key.application_method,
            e.dedup_key.description,
          ),
        ].join('||')
        if (!m.has(k)) m.set(k, { source: e.source, sp_status: e.sp_status })
      }
      setComposedByCrop(m)
    }).catch(() => setComposedByCrop(new Map()))
  }, [clientId, cropId])

  const lookupComposed = useMemo(
    () => (problemName: string, timing: string, dk: string) => {
      const k = [
        problemName.toLowerCase().replace(/\s+/g, ''),
        timing.trim().toLowerCase(),
        dk,
      ].join('||')
      return composedByCrop.get(k) || null
    },
    [composedByCrop],
  )

  useEffect(() => {
    if (!clientId) return
    api.get<CropRef[]>(`/client/${clientId}/advisory-library/crops`)
      .then(r => setCrops(r.data))
      .finally(() => setCropsLoading(false))
  }, [clientId])

  useEffect(() => {
    if (!clientId || !cropId) { setLibrary(null); return }
    setLibLoading(true)
    setOpenProblems(new Set())
    setSelected(new Set())
    api.get<LibraryPayload>(`/client/${clientId}/advisory-library/${cropId}`)
      .then(r => setLibrary(r.data))
      .finally(() => setLibLoading(false))
  }, [clientId, cropId])

  function handleCropChange(nextId: string) {
    if (selected.size > 0 && nextId !== cropId) {
      if (!window.confirm(
        `You have ${selected.size} practice${selected.size === 1 ? '' : 's'} `
        + `selected. Switching crop will clear the selection. Continue?`
      )) return
    }
    setCropId(nextId)
  }

  function togglePractice(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleGroup(ids: string[]) {
    setSelected(prev => {
      const next = new Set(prev)
      // If ALL members are already selected → deselect all.
      // Otherwise (none or some) → select all.
      const allIn = ids.every(id => next.has(id))
      if (allIn) {
        for (const id of ids) next.delete(id)
      } else {
        for (const id of ids) next.add(id)
      }
      return next
    })
  }

  function clearSelection() {
    setSelected(new Set())
  }

  const totals = useMemo(() => {
    if (!library) return { problems: 0, practices: 0 }
    let practices = 0
    for (const p of library.problems) {
      for (const t of p.timings) practices += t.practices.length
    }
    return { problems: library.problems.length, practices }
  }, [library])

  function toggleProblem(name: string) {
    setOpenProblems(prev => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  function expandAll() {
    if (!library) return
    setOpenProblems(new Set(library.problems.map(p => p.name)))
  }
  function collapseAll() {
    setOpenProblems(new Set())
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Advisory Library</h1>
        <p className="text-slate-500 text-sm mt-0.5">
          {source === 'advisory'
            ? 'SA-curated practices per problem. Pick a crop, tick the practices you want, then Add to recommendation.'
            : source === 'label-claim'
              ? 'CIBRC-approved molecules per crop (+ optional pest filter). Pick a crop, tick molecules, then add to a CHA SpRec or a CCA Package Timeline. Build groupings via the +Add Relation modal post-compose.'
              : source === 'brand-list'
                ? 'Brands sourced from Cosh for the Manufacturers linked to this Client. Picks here auto-attach to matching Input practices on compose.'
                : 'SA+CM-curated practices per crop + category. Tick practices, then pick a destination Package + Timeline to insert them.'}
        </p>
      </div>

      {/* Source tabs */}
      <div className="border-b border-slate-200 flex gap-1">
        <button
          onClick={() => setSource('advisory')}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
            source === 'advisory'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}>
          Advisory Library
        </button>
        <button
          onClick={() => setSource('label-claim')}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
            source === 'label-claim'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}>
          Label Claim
        </button>
        <button
          onClick={() => setSource('brand-list')}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
            source === 'brand-list'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}>
          Brand List
        </button>
        <button
          onClick={() => setSource('package-library')}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
            source === 'package-library'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}>
          Package Library
        </button>
      </div>

      {source === 'label-claim' && clientId && (
        <LabelClaimBrowser clientId={clientId} />
      )}

      {source === 'brand-list' && clientId && (
        <BrandListBrowser clientId={clientId} />
      )}

      {source === 'package-library' && clientId && (
        <PackageLibraryBrowser clientId={clientId} />
      )}

      {source === 'advisory' && (
      <>
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-end gap-3 flex-wrap">
          <label className="block flex-1 max-w-sm">
            <span className="text-xs font-medium text-slate-700">Crop</span>
            <select
              value={cropId}
              onChange={e => handleCropChange(e.target.value)}
              disabled={cropsLoading || crops.length === 0}
              className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">
                {cropsLoading ? 'Loading…' : crops.length === 0 ? 'No crops published yet' : '— Select crop —'}
              </option>
              {crops.map(c => (
                <option key={c.cosh_id} value={c.cosh_id}>{c.name_en}</option>
              ))}
            </select>
          </label>
          {library && (
            <div className="text-xs text-slate-500">
              {totals.problems} problems · {totals.practices} practices
            </div>
          )}
          {library && library.problems.length > 0 && (
            <div className="flex gap-2 ml-auto">
              <button onClick={expandAll} className="text-xs text-blue-600 hover:text-blue-800 underline">Expand all</button>
              <span className="text-slate-300 text-xs">|</span>
              <button onClick={collapseAll} className="text-xs text-slate-500 hover:text-slate-800 underline">Collapse all</button>
            </div>
          )}
        </div>
      </div>

      {libLoading && (
        <p className="text-center py-12 text-slate-400 text-sm">Loading library…</p>
      )}

      {library && !libLoading && library.problems.length === 0 && (
        <p className="text-center py-12 text-slate-400 text-sm">
          No library content for this crop.
        </p>
      )}

      {library && !libLoading && library.problems.length > 0 && (
        <SelectionContext.Provider value={{ selected, togglePractice, toggleGroup, lookupComposed }}>
          {/* Sticky selection action bar — scrolls with the user so
              the "Add to recommendation" CTA is always one click
              away no matter how deep they are in the Problem
              accordion. */}
          {selected.size > 0 && (
            <div className="sticky top-2 z-10 bg-emerald-600 text-white rounded-xl px-4 py-2.5 flex items-center justify-between shadow">
              <div className="text-sm">
                <span className="font-semibold">{selected.size}</span>
                {' '}practice{selected.size === 1 ? '' : 's'} selected
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={clearSelection}
                  className="text-xs text-emerald-100 hover:text-white underline">
                  Clear
                </button>
                <button
                  onClick={() => setShowPreview(true)}
                  className="text-xs bg-white text-emerald-700 hover:bg-emerald-50 font-medium px-3 py-1.5 rounded">
                  Add to recommendation →
                </button>
              </div>
            </div>
          )}

          <div className="space-y-3">
            {library.problems.map(p => (
              <ProblemCard
                key={p.name}
                problem={p}
                open={openProblems.has(p.name)}
                onToggle={() => toggleProblem(p.name)}
              />
            ))}
          </div>
        </SelectionContext.Provider>
      )}

      {showPreview && library && clientId && (
        <PreviewPanel
          library={library}
          selectedIds={selected}
          clientId={clientId}
          onClose={() => setShowPreview(false)}
          onComposed={clearSelection}
        />
      )}
      </>
      )}
    </div>
  )
}

// ─── Problem accordion ───────────────────────────────────────────────

function ProblemCard({ problem, open, onToggle }: {
  problem: LibraryProblem
  open: boolean
  onToggle: () => void
}) {
  const practiceCount = useMemo(() => {
    let n = 0
    for (const t of problem.timings) n += t.practices.length
    return n
  }, [problem])

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <button
        onClick={onToggle}
        className="w-full px-5 py-3 flex items-center justify-between hover:bg-slate-50">
        <div className="flex items-center gap-3">
          <span className="text-base font-semibold text-slate-900">{problem.name}</span>
          <span className="text-xs text-slate-500">
            {practiceCount} practice{practiceCount !== 1 ? 's' : ''}
          </span>
        </div>
        <span className="text-slate-400 text-sm">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="border-t border-slate-100 px-5 py-3 space-y-3">
          {problem.timings.map(t => (
            <TimingBlock key={t.timing} timing={t} problemName={problem.name} />
          ))}
        </div>
      )}
    </div>
  )
}

function TimingBlock({ timing, problemName }: { timing: LibraryTiming; problemName: string }) {
  // Group practices into three visual kinds:
  //   or_group   — consecutive non-zero OR values; ONE checkbox at the
  //                group level (user call 2026-12-04)
  //   and_group  — non-OR practices sharing an and_group number ≥ 1;
  //                also ONE checkbox at the group level (user call
  //                2026-12-04: symmetry with OR — "apply these
  //                together" is ONE decision too)
  //   standalone — everything else, per-practice checkbox
  // OR takes precedence over AND when both are set on a practice
  // (combo-alternative pattern — the OR wrapper covers all its
  // members including those with shared AND bundles inside).
  const groups = useMemo(() => {
    type Group = { kind: 'or_group' | 'and_group' | 'standalone'; items: LibraryPractice[] }
    const out: Group[] = []
    let orRun: LibraryPractice[] = []
    const andBucketIdx = new Map<number, number>()  // and_group → index in out
    for (const pr of timing.practices) {
      if (pr.or_group >= 1) {
        orRun.push(pr)
        continue
      }
      // Flush any current OR run before emitting non-OR groups.
      if (orRun.length) {
        out.push({ kind: 'or_group', items: orRun })
        orRun = []
      }
      if (pr.and_group >= 1) {
        const existingIdx = andBucketIdx.get(pr.and_group)
        if (existingIdx !== undefined) {
          out[existingIdx].items.push(pr)
        } else {
          out.push({ kind: 'and_group', items: [pr] })
          andBucketIdx.set(pr.and_group, out.length - 1)
        }
      } else {
        out.push({ kind: 'standalone', items: [pr] })
      }
    }
    if (orRun.length) out.push({ kind: 'or_group', items: orRun })
    // IPM sequence sort (user call 2026-12-08): each group takes the
    // min rank of its members; tie-break by original index so OR/AND
    // identity + source_row ordering within a rank bucket stay
    // stable. Pure display-layer — doesn't touch backend data.
    return out
      .map((g, idx) => ({
        ...g,
        _rank: Math.min(...g.items.map(librarySequenceRank)),
        _idx: idx,
      }))
      .sort((a, b) => a._rank - b._rank || a._idx - b._idx)
  }, [timing])

  return (
    <div>
      <div className="text-xs font-medium text-slate-600 mb-1.5">
        {timing.timing}
      </div>
      <div className="space-y-2">
        {groups.map((g, i) => (
          g.kind === 'or_group' && g.items.length >= 2 ? (
            <OrGroupBlock key={i} items={g.items} problemName={problemName} timing={timing.timing} />
          ) : g.kind === 'and_group' && g.items.length >= 2 ? (
            <AndGroupBlock key={i} items={g.items} problemName={problemName} timing={timing.timing} />
          ) : (
            // Singleton OR run / singleton AND bundle (post-dedup) or
            // standalone — render as a standalone practice; a wrapper
            // around one member is semantically meaningless.
            <PracticeRow key={g.items[0].id} p={g.items[0]} showCheckbox={true}
              problemName={problemName} timing={timing.timing} />
          )
        ))}
      </div>
    </div>
  )
}

function OrGroupBlock({ items, problemName, timing }: { items: LibraryPractice[]; problemName: string; timing: string }) {
  const { selected, toggleGroup, lookupComposed } = useContext(SelectionContext)
  const allIn = items.every(p => selected.has(p.id))
  const someIn = items.some(p => selected.has(p.id))
  // Phase D follow-up (2026-12-08): if every member of the group is
  // already composed (per composed-state), show the group as "Added"
  // too — pre-ticked disabled checkbox + chip on header. Prevents
  // the user confusion of individual members showing ✓ Added but the
  // group's own checkbox being empty.
  const allAdded = items.every(p => !!lookupComposed(
    problemName, timing,
    dedupKey(p.common_name_of_input, p.ai_concentration, p.formulation_type, p.application_method, p.general_information || p.instructions),
  ))
  const ringClass = (allIn || allAdded) ? 'ring-2 ring-emerald-500' : ''
  const ids = items.map(p => p.id)
  return (
    <div className={`border-l-2 border-sky-300 pl-3 py-1.5 pr-2 ${allAdded ? 'bg-emerald-50/60' : 'bg-sky-50/50'} rounded-r ${ringClass}`}>
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={allIn || allAdded}
          disabled={allAdded}
          // Indeterminate state via a ref callback: React's checked prop
          // doesn't cover the tri-state visually, so we set the DOM flag.
          ref={el => { if (el) el.indeterminate = someIn && !allIn && !allAdded }}
          onChange={() => toggleGroup(ids)}
          className="mt-0.5 w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0 disabled:opacity-70"
          aria-label="Select OR group"
        />
        <div className="flex-1 min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700 mb-1 flex items-center gap-2">
            <span>OR — pick one</span>
            {allAdded && (
              <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold normal-case tracking-normal">
                ✓ Added
              </span>
            )}
          </div>
          <div className="space-y-1.5">
            {items.map(pr => <PracticeRow key={pr.id} p={pr} showCheckbox={false}
              problemName={problemName} timing={timing} />)}
          </div>
        </div>
      </div>
    </div>
  )
}

function AndGroupBlock({ items, problemName, timing }: { items: LibraryPractice[]; problemName: string; timing: string }) {
  const { selected, toggleGroup, lookupComposed } = useContext(SelectionContext)
  const allIn = items.every(p => selected.has(p.id))
  const someIn = items.some(p => selected.has(p.id))
  const allAdded = items.every(p => !!lookupComposed(
    problemName, timing,
    dedupKey(p.common_name_of_input, p.ai_concentration, p.formulation_type, p.application_method, p.general_information || p.instructions),
  ))
  const ringClass = (allIn || allAdded) ? 'ring-2 ring-violet-500' : ''
  const ids = items.map(p => p.id)
  return (
    <div className={`border-l-2 border-violet-300 pl-3 py-1.5 pr-2 ${allAdded ? 'bg-emerald-50/60' : 'bg-violet-50/40'} rounded-r ${ringClass}`}>
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={allIn || allAdded}
          disabled={allAdded}
          ref={el => { if (el) el.indeterminate = someIn && !allIn && !allAdded }}
          onChange={() => toggleGroup(ids)}
          className="mt-0.5 w-4 h-4 rounded border-slate-300 text-violet-600 focus:ring-violet-500 cursor-pointer shrink-0 disabled:opacity-70"
          aria-label="Select AND bundle"
        />
        <div className="flex-1 min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-violet-700 mb-1 flex items-center gap-2">
            <span>AND — apply together</span>
            {allAdded && (
              <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold normal-case tracking-normal">
                ✓ Added
              </span>
            )}
          </div>
          <div className="space-y-1.5">
            {items.map(pr => <PracticeRow key={pr.id} p={pr} showCheckbox={false}
              problemName={problemName} timing={timing} />)}
          </div>
        </div>
      </div>
    </div>
  )
}

// L0 colour: Input = emerald (chemical/fertiliser substance),
// Non-Input = amber (ITK/trap), General Information = slate.
function l0Tint(l0: string | null) {
  if (l0 === 'Input') return 'bg-emerald-50 border-emerald-200'
  if (l0 === 'Non-Input') return 'bg-amber-50 border-amber-200'
  if (l0 === 'General Information') return 'bg-slate-50 border-slate-200'
  return 'bg-white border-slate-200'
}

// ─── Preview panel ───────────────────────────────────────────────────

interface BrandOption {
  brand_cosh_id: string
  brand_name: string
  manufacturer_cosh_id: string
  manufacturer_name: string | null
}

interface BrandChoiceItem {
  practice_id: string
  sp_id?: string
  problem_name?: string
  timeline?: string
  common_name?: string | null
  ai_concentration?: string | null
  formulation_type?: string | null
  options: BrandOption[]
}

interface ComposeResult {
  created: {
    sp_id: string
    problem_name: string
    problem_cosh_id: string
    timeline_count: number
    practice_count: number
  }[]
  unresolved_problems: string[]
  blocked_by_active?: {
    problem_name: string
    problem_cosh_id: string
    active_sp_id: string
  }[]
  needs_brand_choice?: BrandChoiceItem[]
  totals: {
    recommendations: number
    timelines: number
    practices: number
  }
}

function PreviewPanel({ library, selectedIds, clientId, onClose, onComposed }: {
  library: LibraryPayload
  selectedIds: Set<string>
  clientId: string
  onClose: () => void
  onComposed: () => void
}) {
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<ComposeResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Backend already dedups across stages in the library response, so
  // the preview is a simple walk of selected practices grouped by
  // Problem → Timing. No additional dedup needed here.
  const grouped = useMemo(() => {
    const problems: Record<string, Record<string, LibraryPractice[]>> = {}
    let selectedCount = 0
    for (const pr of library.problems) {
      for (const t of pr.timings) {
        for (const pp of t.practices) {
          if (!selectedIds.has(pp.id)) continue
          selectedCount++
          const pBucket = problems[pr.name] ||= {}
          const list = pBucket[t.timing] ||= []
          list.push(pp)
        }
      }
    }
    return { problems, selectedCount }
  }, [library, selectedIds])

  async function handleConfirm() {
    setSubmitting(true)
    setError(null)
    try {
      const problems = buildPayload(library, selectedIds)
      const { data } = await api.post<ComposeResult>(
        `/client/${clientId}/advisory-library/compose`,
        { crop_cosh_id: library.crop.cosh_id, problems },
      )
      setResult(data)
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setError(
        typeof detail === 'string'
          ? detail
          : (detail && typeof detail === 'object' && 'message' in detail)
            ? String((detail as { message: unknown }).message)
            : 'Compose failed. Check the console.'
      )
    } finally {
      setSubmitting(false)
    }
  }

  // When a blocked problem is "Start new version"ed: clone-to-draft on
  // the active_sp_id, then re-compose the whole payload. The composer
  // is idempotent (dedup by element key), so previously-created DRAFTs
  // in `result.created` won't duplicate.
  async function handleStartNewVersion(activeSpId: string) {
    setSubmitting(true)
    setError(null)
    try {
      await api.post(
        `/client/${clientId}/sp-recommendations/${activeSpId}/clone-to-draft`,
        {},
      )
      const problems = buildPayload(library, selectedIds)
      const { data } = await api.post<ComposeResult>(
        `/client/${clientId}/advisory-library/compose`,
        { crop_cosh_id: library.crop.cosh_id, problems },
      )
      setResult(data)
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setError(
        typeof detail === 'string'
          ? detail
          : (detail && typeof detail === 'object' && 'message' in detail)
            ? String((detail as { message: unknown }).message)
            : 'Could not start a new version.'
      )
    } finally {
      setSubmitting(false)
    }
  }

  // After a successful compose, render the success state instead of
  // the preview — dismissing it closes the panel AND clears the
  // selection in the parent (onComposed callback). If any practices
  // need a brand pick (multi-match), open the Brand Choice modal
  // overlay BEFORE the success state so the SE resolves them first.
  if (result) {
    const anyUnresolved = result.unresolved_problems.length > 0
    const anyBlocked = (result.blocked_by_active?.length || 0) > 0
    const brandChoiceItems = result.needs_brand_choice || []
    if (brandChoiceItems.length > 0) {
      return (
        <BrandChoiceModal
          clientId={clientId}
          items={brandChoiceItems}
          onDone={() => setResult(r => r ? { ...r, needs_brand_choice: [] } : r)}
          onCancel={() => setResult(r => r ? { ...r, needs_brand_choice: [] } : r)}
        />
      )
    }
    return (
      <div
        className="fixed inset-0 bg-slate-900/50 z-40 flex items-end md:items-center justify-center p-4"
        onClick={() => { onComposed(); onClose() }}>
        <div
          className="bg-white rounded-xl max-w-xl w-full max-h-[85vh] overflow-y-auto"
          onClick={e => e.stopPropagation()}>
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-base font-semibold text-slate-900">
              {result.totals.recommendations > 0
                ? '✓ Recommendation drafts created'
                : 'Nothing was created'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {result.totals.recommendations} draft recommendation{result.totals.recommendations === 1 ? '' : 's'}
              {' · '}
              {result.totals.timelines} timeline{result.totals.timelines === 1 ? '' : 's'}
              {' · '}
              {result.totals.practices} practice{result.totals.practices === 1 ? '' : 's'}
            </p>
          </div>
          <div className="p-5 space-y-4">
            {result.created.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                  Created
                </h4>
                <ul className="text-sm text-slate-700 space-y-1">
                  {result.created.map(c => (
                    <li key={c.sp_id} className="flex items-center justify-between gap-3">
                      <span className="font-medium text-slate-900">{c.problem_name}</span>
                      <span className="text-xs text-slate-500">
                        {c.timeline_count} tl · {c.practice_count} pr
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-slate-500">
                  Find them under <span className="font-medium">CHA · Specific Problems</span> as DRAFTs.
                </p>
              </div>
            )}
            {anyUnresolved && (
              <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-amber-800 mb-1">
                  Not created — problem not in Cosh
                </h4>
                <ul className="text-sm text-amber-900 list-disc list-outside pl-5 space-y-0.5">
                  {result.unresolved_problems.map(p => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-amber-700">
                  These problems don&apos;t match a &quot;{library.crop.name_en} - X&quot; entry in the Cosh
                  biological_names catalog. Add them to Cosh (or rename in the uploaded doc) and re-try.
                </p>
              </div>
            )}
            {anyBlocked && (
              <div className="bg-rose-50 border border-rose-200 rounded-md px-3 py-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-rose-800 mb-1">
                  Blocked — advisory is Active
                </h4>
                <p className="text-xs text-rose-700 mb-2">
                  These problems already have a Published advisory. Start a new version to add practices on top of the live one.
                </p>
                <ul className="text-sm text-rose-900 space-y-2">
                  {(result.blocked_by_active || []).map(b => (
                    <li key={b.problem_cosh_id} className="flex items-center justify-between gap-3">
                      <span className="font-medium">{b.problem_name}</span>
                      <button
                        onClick={() => handleStartNewVersion(b.active_sp_id)}
                        disabled={submitting}
                        className="text-xs bg-rose-600 hover:bg-rose-700 disabled:bg-rose-300 text-white font-medium px-3 py-1 rounded-md">
                        {submitting ? 'Starting…' : 'Start new version'}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div className="sticky bottom-0 bg-white border-t border-slate-200 px-5 py-3 flex items-center justify-end">
            <button
              onClick={() => { onComposed(); onClose() }}
              className="text-sm bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium px-4 py-1.5 rounded-md">
              Done
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 z-40 flex items-end md:items-center justify-center p-4"
      onClick={onClose}>
      <div
        className="bg-white rounded-xl max-w-3xl w-full max-h-[85vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 bg-white px-5 py-3 border-b border-slate-200 flex items-center justify-between z-10">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Add to recommendation — preview</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {grouped.selectedCount} selected · {library.crop.name_en}
            </p>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-800">✕</button>
        </div>

        <div className="p-5 space-y-5">
          {Object.entries(grouped.problems).map(([problem, timings]) => (
            <div key={problem}>
              <h4 className="text-sm font-semibold text-slate-900 mb-2">{problem}</h4>
              <div className="space-y-2 pl-2 border-l-2 border-slate-100">
                {Object.entries(timings).map(([timing, practices]) => (
                  <div key={timing}>
                    <div className="text-xs font-medium text-slate-600 mb-1">{timing}</div>
                    <ul className="text-xs text-slate-700 space-y-0.5 pl-3 list-disc list-outside marker:text-slate-300">
                      {practices.map(pr => (
                        <li key={pr.id}>
                          {pr.l0 === 'General Information'
                            ? (pr.general_information || '(no text)')
                            : (
                              <>
                                <span className="font-medium">{pr.common_name_of_input || '(no name)'}</span>
                                {(pr.dosage_qty || pr.dosage_unit) && (
                                  <span className="text-slate-500"> · {pr.dosage_qty}{pr.dosage_unit ? ` ${pr.dosage_unit}` : ''}</span>
                                )}
                                {pr.application_method && (
                                  <span className="text-slate-500"> · {pr.application_method}</span>
                                )}
                              </>
                            )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="sticky bottom-0 bg-white border-t border-slate-200 px-5 py-3 flex items-center justify-between gap-3">
          <div className="text-xs text-red-600">
            {error && `✗ ${error}`}
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              disabled={submitting}
              className="text-sm text-slate-600 hover:text-slate-900 px-3 py-1.5 disabled:opacity-50">
              Back
            </button>
            <button
              onClick={handleConfirm}
              disabled={submitting}
              className="text-sm bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-medium px-4 py-1.5 rounded-md">
              {submitting ? 'Creating…' : 'Confirm'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

interface PayloadPerProblem {
  crop_cosh_id: string
  problem_name: string
  stages: {
    stage: string
    timings: { timing: string; practice_ids: string[] }[]
  }[]
}

// Backend `/compose` still expects the stage-nested payload shape it
// was built with. Since the library view hides stages (the composer
// collapses anyway), we wrap the flat (problem → timing → ids) into
// a single synthetic stage so the backend contract is untouched.
function buildPayload(library: LibraryPayload, selectedIds: Set<string>): PayloadPerProblem[] {
  const out: PayloadPerProblem[] = []
  for (const problem of library.problems) {
    const timings: { timing: string; practice_ids: string[] }[] = []
    for (const timing of problem.timings) {
      const ids = timing.practices.filter(p => selectedIds.has(p.id)).map(p => p.id)
      if (ids.length > 0) timings.push({ timing: timing.timing, practice_ids: ids })
    }
    if (timings.length > 0) {
      out.push({
        crop_cosh_id: library.crop.cosh_id,
        problem_name: problem.name,
        stages: [{ stage: '*', timings }],
      })
    }
  }
  return out
}

function PracticeRow({ p, showCheckbox = true, problemName, timing }: {
  p: LibraryPractice; showCheckbox?: boolean; problemName: string; timing: string;
}) {
  const isInfo = p.l0 === 'General Information'
  const { selected, togglePractice, lookupComposed } = useContext(SelectionContext)
  const isChecked = selected.has(p.id)
  // Phase 4 Slice 3 Phase D: already-composed lookup. Computes the
  // dedup key from this row's fields and consults the parent-level
  // map of currently-composed practices for (problem, timing).
  const dk = dedupKey(
    p.common_name_of_input,
    p.ai_concentration,
    p.formulation_type,
    p.application_method,
    p.general_information || p.instructions,
  )
  const composedEntry = lookupComposed(problemName, timing, dk)
  const addedBadge = !!composedEntry
  // Within an OR group the parent block's checkbox controls selection;
  // the inner row doesn't show its own ring either, to keep the
  // visual a single contiguous group selection state.
  const ringClass = showCheckbox && isChecked ? 'ring-2 ring-emerald-500' : ''
  return (
    <div className={`border ${l0Tint(p.l0)} ${ringClass} ${addedBadge ? 'bg-emerald-50/60' : ''} rounded-md px-3 py-2 flex gap-2`}>
      {showCheckbox && (
        <input
          type="checkbox"
          checked={isChecked || addedBadge}
          onChange={() => togglePractice(p.id)}
          disabled={addedBadge}
          className="mt-1 w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0 disabled:cursor-not-allowed disabled:opacity-70"
          aria-label="Select practice"
        />
      )}
      <div className="flex-1 min-w-0">
      <div className="flex items-start gap-2 flex-wrap text-xs">
        {p.l0 && (
          <span className="font-mono text-[10px] uppercase tracking-wide text-slate-500 shrink-0 pt-0.5">
            {p.l0}{p.l2 ? ` · ${p.l2}` : ''}
          </span>
        )}
        {addedBadge && (
          <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold">
            ✓ Added
          </span>
        )}
        {addedBadge && composedEntry?.source === 'LABEL_CLAIM' && (
          <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded"
            title="Added via CIBRC Label Claim picker">
            via Label Claim
          </span>
        )}
        {addedBadge && composedEntry?.source === 'ADVISORY_LIBRARY' && (
          <span className="text-[10px] bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded"
            title="Added via SA Advisory Library picker">
            via Advisory
          </span>
        )}
        {p.and_group >= 1 && (
          <span className="text-[10px] font-semibold uppercase tracking-wide text-violet-700 bg-violet-100 px-1.5 py-0.5 rounded">
            AND-{p.and_group}
          </span>
        )}
      </div>
      {isInfo ? (
        <div className="mt-1 text-sm text-slate-800">
          {p.general_information || <span className="text-slate-400 italic">(no text)</span>}
        </div>
      ) : (
        <>
          <div className="mt-1 text-sm font-medium text-slate-900">
            {p.common_name_of_input || <span className="text-slate-400 italic">(no name)</span>}
            {p.ai_concentration && <span className="text-slate-500 font-normal ml-1">· {p.ai_concentration}%</span>}
            {p.formulation_type && <span className="text-slate-500 font-normal ml-1">· {p.formulation_type}</span>}
          </div>
          <div className="mt-0.5 text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
            {(p.dosage_qty || p.dosage_unit) && (
              <span>Dose: <span className="font-medium text-slate-800">{p.dosage_qty}{p.dosage_unit ? ` ${p.dosage_unit}` : ''}</span></span>
            )}
            {p.application_method && (
              <span>Method: <span className="font-medium text-slate-800">{p.application_method}</span></span>
            )}
          </div>
          {p.instructions && (
            <div className="mt-1 text-xs text-slate-600 italic">↳ {p.instructions}</div>
          )}
        </>
      )}
      {(() => {
        // The normaliser packs per-column match results into one
        // pipe-separated string ("Common Name: matched | Application
        // Method: matched | ..."). Only surface entries that aren't
        // ": matched" — hide the ⚠ line entirely when everything matched.
        const notes = p.cosh_match_notes
        if (!notes) return null
        const issues = notes.split('|')
          .map(s => s.trim())
          .filter(s => s && !/:\s*matched$/i.test(s))
        if (issues.length === 0) return null
        return (
          <div className="mt-1 text-[11px] text-amber-700">
            ⚠ {issues.join(' | ')}
          </div>
        )
      })()}
      </div>
    </div>
  )
}


// ═══════════════════════════════════════════════════════════════════════
// Label Claim browser (Phase 4 Slice 3 Phase B, 2026-12-07)
//
// Sibling to the Advisory Library browser above. Flat per-pest list of
// CIBRC-approved molecules. User flow:
//   1. Pick chemistry sub-tab (just Insecticides for MVP)
//   2. Pick crop → pest dropdown populates
//   3. Pest-level view (default) shows rows for that pest; Crop-level
//      shows all rows for the crop + a "approved for X pest" chip on
//      each row (fallback when SE has a specific molecule in mind).
//   4. Multi-select molecules with checkboxes.
//   5. Add: 3-way button for Independent / OR group / AND group.
//      (Phase B stops here — Add is disabled with a "Phase C" tooltip;
//       Phase C will wire the compose into SpRecommendation.)
// ═══════════════════════════════════════════════════════════════════════

type LCViewMode = 'by-pest' | 'by-crop'

// Canonical Timeline bands per Phase 2-3 crop_health_normaliser.
// Any Label Claim compose must land under one of these — they align
// with the Timeline model used by SpRecommendation downstream, so
// Phase C's compose endpoint can slot the composed Practice rows
// into the same structure the SA Advisory Library picks use.
const TIMELINE_OPTIONS = [
  '0 to 5 days',
  '5 to 10 days',
  '10 to 15 days',
  '15 to 20 days',
  '20 to 25 days',
  '25 to 30 days',
] as const
const DEFAULT_TIMELINE = '0 to 5 days'

interface ComposeResponse {
  sp_rec_id: string
  timeline_id: string
  composed: Array<{ library_id: string; practice_id: string; common_name: string | null }>
  duplicates: Array<{ library_id: string; common_name: string | null; existing_practice_id: string }>
  needs_brand_choice?: BrandChoiceItem[]
  relation_type: string
}

interface ComposedStateEntry {
  practice_id: string
  source: string | null
  dedup_key: {
    common_name: string
    ai_concentration: string
    formulation_type: string
    application_method: string
    description: string
  }
  relation_id: string | null
  relation_type: string | null
}

interface ComposedStateResponse {
  sp_rec_id: string | null
  sp_status: string | null
  timeline_id: string | null
  composed: ComposedStateEntry[]
}

type GroupType = 'INDEPENDENT' | 'OR' | 'AND'


// IPM sequence rank for an AL library Practice (string labels, not
// canonical IDs). Mirrors the composed-Practice rank in the SP detail
// page so both views order identically. User call 2026-12-08.
function librarySequenceRank(p: LibraryPractice): number {
  const l0 = (p.l0 || '').toLowerCase()
  const l2 = (p.l2 || '').toLowerCase()
  if (l0 === 'general information') return 1
  if (l0 === 'non-input') return 2
  if (l2.includes('fertilizer') || l2.includes('manure') || l2.includes('biofertilizer')) return 3
  if (l2.includes('insect trap')) return 4
  if (l2.includes('biocontrol')) return 5
  if (l2.includes('microbial pesticide')) return 6
  if (l2.includes('botanical pesticide')) return 7
  if (l2.includes('other pesticide')) return 8
  if (l2.includes('chemical pesticide') || l2.includes('chemical herbicide')) return 9
  return 50
}


function dedupKey(
  common_name: string | null,
  ai_concentration: string | null,
  formulation_type: string | null,
  application_method: string | null,
  // `description` carries the INSTRUCTIONS text (library's
  // general_information for GI practices or `instructions` for others).
  // Without this field, N General-Information practices on the same
  // (problem, timing) all collapse to the same key — composing one of
  // them would mark all N as "Added" (bug seen 2026-12-09, Mealy Bug).
  description: string | null = null,
): string {
  return [
    (common_name || '').trim().toLowerCase(),
    (ai_concentration || '').trim().toLowerCase(),
    (formulation_type || '').trim().toLowerCase(),
    (application_method || '').trim().toLowerCase(),
    (description || '').trim().toLowerCase(),
  ].join('||')
}

function LabelClaimBrowser({ clientId }: { clientId: string }) {
  const [chemistryClasses, setChemistryClasses] = useState<ChemistryClassRef[]>([])
  const [chemistryClass, setChemistryClass] = useState<string>('INSECTICIDE')
  const [crops, setCrops] = useState<CropRef[]>([])
  const [cropId, setCropId] = useState<string>('')
  const [pests, setPests] = useState<PestRef[]>([])
  const [pestId, setPestId] = useState<string>('')
  const [timeline, setTimeline] = useState<string>(DEFAULT_TIMELINE)
  const [viewMode, setViewMode] = useState<LCViewMode>('by-pest')
  const [rows, setRows] = useState<LabelClaimRow[]>([])
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [composing, setComposing] = useState(false)
  const [toast, setToast] = useState<{
    kind: 'success' | 'error'
    message: string
  } | null>(null)
  const [composedState, setComposedState] = useState<ComposedStateResponse | null>(null)
  const [brandChoices, setBrandChoices] = useState<BrandChoiceItem[]>([])
  // 2026-12-11 — LC → CCA Timeline destination picker.
  const [showCcaDest, setShowCcaDest] = useState(false)
  const [activeBlock, setActiveBlock] = useState<{
    active_sp_id: string
    pending_group_type: GroupType
  } | null>(null)

  async function refreshComposedState(
    cid: string, pid: string, tb: string,
  ) {
    if (!cid || !pid || !tb) { setComposedState(null); return }
    try {
      const r = await api.get<ComposedStateResponse>(
        `/client/${clientId}/advisory-library/composed-state`,
        { params: { crop_cosh_id: cid, pest_cosh_id: pid, timeline_band: tb } },
      )
      setComposedState(r.data)
    } catch {
      setComposedState(null)
    }
  }

  // Re-fetch whenever the (crop, pest, timeline) tuple changes — the
  // "Added" marks are scoped to the CURRENT compose target.
  useEffect(() => {
    refreshComposedState(cropId, pestId, timeline)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cropId, pestId, timeline])

  // Build a map: dedup_key → {relation_id, relation_type, practice_id}
  // for fast row-level lookup during render.
  const composedByKey = useMemo(() => {
    const m = new Map<string, ComposedStateEntry>()
    for (const e of composedState?.composed || []) {
      const k = dedupKey(
        e.dedup_key.common_name,
        e.dedup_key.ai_concentration,
        e.dedup_key.formulation_type,
        e.dedup_key.application_method,
        e.dedup_key.description,
      )
      m.set(k, e)
    }
    return m
  }, [composedState])

  // Assign a visual letter (A, B, C, ...) per distinct relation_id so
  // group members render with the same badge letter + (bonus) same
  // Tailwind color class. Stable within a single composed-state fetch.
  const relationBadges = useMemo(() => {
    const seen = new Map<string, { letter: string; type: string; color: string }>()
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    const colors = [
      'bg-indigo-100 text-indigo-800',
      'bg-fuchsia-100 text-fuchsia-800',
      'bg-sky-100 text-sky-800',
      'bg-amber-100 text-amber-800',
      'bg-lime-100 text-lime-800',
      'bg-rose-100 text-rose-800',
    ]
    for (const e of composedState?.composed || []) {
      if (!e.relation_id || seen.has(e.relation_id)) continue
      const idx = seen.size
      seen.set(e.relation_id, {
        letter: letters[idx % letters.length],
        type: e.relation_type || 'OR',
        color: colors[idx % colors.length],
      })
    }
    return seen
  }, [composedState])

  // 1. Chemistry classes load once.
  useEffect(() => {
    api.get<ChemistryClassRef[]>(
      `/client/${clientId}/advisory-library/label-claim/chemistry-classes`
    ).then(r => {
      setChemistryClasses(r.data)
      if (r.data.length && !r.data.find(c => c.value === chemistryClass)) {
        setChemistryClass(r.data[0].value)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId])

  // 2. Crops reload when chemistry changes.
  useEffect(() => {
    if (!chemistryClass) return
    setCropId('')
    setPestId('')
    setRows([])
    api.get<CropRef[]>(
      `/client/${clientId}/advisory-library/label-claim/crops`,
      { params: { chemistry_class: chemistryClass } },
    ).then(r => setCrops(r.data))
  }, [clientId, chemistryClass])

  // 3. Pests reload when crop changes.
  useEffect(() => {
    if (!cropId) { setPests([]); setPestId(''); setRows([]); return }
    api.get<PestRef[]>(
      `/client/${clientId}/advisory-library/label-claim/pests`,
      { params: { crop_cosh_id: cropId, chemistry_class: chemistryClass } },
    ).then(r => setPests(r.data))
    setPestId('')
    setRows([])
  }, [clientId, cropId, chemistryClass])

  // 4. Rows load based on view mode + selections.
  useEffect(() => {
    setSelected(new Set())
    if (!cropId) { setRows([]); return }
    if (viewMode === 'by-pest' && !pestId) { setRows([]); return }
    setLoading(true)
    const url = viewMode === 'by-pest'
      ? `/client/${clientId}/advisory-library/label-claim/by-pest`
      : `/client/${clientId}/advisory-library/label-claim/by-crop`
    const params: Record<string, string> = {
      crop_cosh_id: cropId,
      chemistry_class: chemistryClass,
    }
    if (viewMode === 'by-pest') params.pest_cosh_id = pestId
    api.get<LabelClaimRow[]>(url, { params })
      .then(r => setRows(r.data))
      .finally(() => setLoading(false))
  }, [clientId, chemistryClass, cropId, pestId, viewMode])

  function toggleRow(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  function clearSel() { setSelected(new Set()) }

  // Auto-dismiss toast after 6s so it doesn't stick on the screen.
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 6000)
    return () => clearTimeout(t)
  }, [toast])

  async function doCompose(groupType: GroupType) {
    const r = await api.post<ComposeResponse>(
      `/client/${clientId}/advisory-library/label-claim/compose`,
      {
        crop_cosh_id: cropId,
        pest_cosh_id: pestId,
        timeline_band: timeline,
        group_type: groupType,
        library_ids: Array.from(selected),
      },
    )
    const { composed, duplicates, needs_brand_choice } = r.data
    const n = composed.length
    const d = duplicates.length
    const parts: string[] = []
    if (n > 0) {
      parts.push(`Added ${n} practice${n === 1 ? '' : 's'}`)
      if (groupType !== 'INDEPENDENT' && n >= 2) {
        parts.push(`(${groupType} group)`)
      }
    }
    if (d > 0) {
      parts.push(`${d} duplicate${d === 1 ? '' : 's'} skipped`)
    }
    setToast({
      kind: n > 0 ? 'success' : 'error',
      message: parts.join(' · ') || 'Nothing added',
    })
    clearSel()
    if (needs_brand_choice && needs_brand_choice.length > 0) {
      setBrandChoices(needs_brand_choice)
    }
    await refreshComposedState(cropId, pestId, timeline)
  }

  async function compose(groupType: GroupType) {
    if (selected.size === 0 || !cropId || !pestId || composing) return
    setComposing(true)
    try {
      await doCompose(groupType)
    } catch (err: unknown) {
      const e = err as { response?: { data?: { detail?: { code?: string; message?: string; active_sp_id?: string } } } }
      const detail = e.response?.data?.detail
      // 422 advisory_is_active: advisory is Published. Show a blocking
      // banner that lets the SE explicitly "Start new version" (which
      // calls clone-to-draft then retries the same compose).
      if (detail?.code === 'advisory_is_active' && detail.active_sp_id) {
        setActiveBlock({
          active_sp_id: detail.active_sp_id,
          pending_group_type: groupType,
        })
      } else {
        setToast({
          kind: 'error',
          message: detail?.message || 'Compose failed. Try again.',
        })
      }
    } finally {
      setComposing(false)
    }
  }

  async function handleStartNewVersion() {
    if (!activeBlock) return
    setComposing(true)
    try {
      await api.post(
        `/client/${clientId}/sp-recommendations/${activeBlock.active_sp_id}/clone-to-draft`,
        {},
      )
      const group = activeBlock.pending_group_type
      setActiveBlock(null)
      await doCompose(group)
    } catch {
      setToast({
        kind: 'error',
        message: 'Could not start a new version.',
      })
    } finally {
      setComposing(false)
    }
  }

  // Add is enabled when all prerequisites are set: picks + crop +
  // pest + timeline. Works on BOTH Pest-level and Crop-level views —
  // user call 2026-12-08. Crop-level picks compose under the
  // currently-selected pest from the dropdown; the molecule's
  // "approved-for" pest stays as an audit annotation on the row
  // (amber chip) so the SE is aware they're extending the claim.
  const addEnabled = selected.size > 0 && !!cropId && !!pestId
    && !!timeline && !composing

  return (
    <div className="space-y-5">
      {/* Chemistry sub-tabs (currently just Insecticides, structure grows) */}
      {chemistryClasses.length > 1 && (
        <div className="flex gap-1 border-b border-slate-100">
          {chemistryClasses.map(cc => (
            <button
              key={cc.value}
              onClick={() => setChemistryClass(cc.value)}
              className={`px-3 py-1.5 text-xs font-medium border-b-2 -mb-px ${
                chemistryClass === cc.value
                  ? 'border-emerald-600 text-emerald-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}>
              {cc.label}
            </button>
          ))}
        </div>
      )}

      {/* Crop + pest pickers */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-end gap-3 flex-wrap">
          <label className="block flex-1 max-w-sm">
            <span className="text-xs font-medium text-slate-700">Crop</span>
            <select
              value={cropId}
              onChange={e => setCropId(e.target.value)}
              disabled={crops.length === 0}
              className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">
                {crops.length === 0 ? 'No crops published yet' : '— Select crop —'}
              </option>
              {crops.map(c => (
                <option key={c.cosh_id} value={c.cosh_id}>{c.name_en}</option>
              ))}
            </select>
          </label>
          {cropId && (
            <label className="block flex-1 max-w-sm">
              <span className="text-xs font-medium text-slate-700">Pest</span>
              <select
                value={pestId}
                onChange={e => setPestId(e.target.value)}
                disabled={pests.length === 0}
                className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                <option value="">
                  {pests.length === 0 ? 'No pests resolved' : '— Select pest —'}
                </option>
                {pests.map(p => (
                  <option key={p.cosh_id} value={p.cosh_id}>{p.name_en}</option>
                ))}
              </select>
            </label>
          )}
          {/* Timeline — choose BEFORE adding. Same canonical bands as
              Phase 2-3 Advisory Library. Default is "0 to 5 days"
              (first contact after farmer detects the problem).
              Prominent position + styling because it's a required
              decision per user call 2026-12-07 — Add buttons stay
              disabled until a timeline is set, same as pest/crop. */}
          {cropId && (
            <label className="block max-w-xs">
              <span className="text-xs font-medium text-emerald-700">
                Timeline <span className="text-rose-500">*</span>
              </span>
              <select
                value={timeline}
                onChange={e => setTimeline(e.target.value)}
                className="mt-1 w-full border-2 border-emerald-500 rounded-lg px-3 py-2 text-sm bg-emerald-50 font-medium">
                {TIMELINE_OPTIONS.map(t => (
                  <option key={t} value={t}>{t} after detection</option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* View toggle */}
        {cropId && (
          <div className="flex items-center gap-4 text-xs">
            <span className="text-slate-500">View:</span>
            <button
              onClick={() => setViewMode('by-pest')}
              className={`font-medium ${
                viewMode === 'by-pest'
                  ? 'text-emerald-700 underline'
                  : 'text-slate-500 hover:text-slate-800'
              }`}>
              Pest-level
            </button>
            <span className="text-slate-300">|</span>
            <button
              onClick={() => setViewMode('by-crop')}
              className={`font-medium ${
                viewMode === 'by-crop'
                  ? 'text-emerald-700 underline'
                  : 'text-slate-500 hover:text-slate-800'
              }`}>
              Crop-level (all molecules)
            </button>
            {rows.length > 0 && (
              <span className="text-slate-400 ml-auto">{rows.length} rows</span>
            )}
          </div>
        )}
      </div>

      {/* Sticky selection bar (3-way Add; Phase C will wire compose).
          Shows the Timeline context so SE can double-check what band
          the picks will land under before clicking Add. */}
      {selected.size > 0 && (
        <div className="sticky top-2 z-10 bg-emerald-600 text-white rounded-xl px-4 py-2.5 flex items-center justify-between shadow">
          <div className="text-sm flex items-baseline gap-3">
            <span>
              <span className="font-semibold">{selected.size}</span>
              {' '}molecule{selected.size === 1 ? '' : 's'} selected
            </span>
            <span className="text-xs text-emerald-100">
              → Timeline: <strong className="text-white">{timeline} after detection</strong>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={clearSel}
              className="text-xs text-emerald-100 hover:text-white underline mr-2">
              Clear
            </button>
            {/* OR/AND quick-compose retired 2026-12-11 (user call) —
                SE builds Relations after compose via the SpRec's or
                Timeline's own `+ Add Relation` modal, which supports
                chained/complex expressions beyond OR/AND. Keeps one
                mental model for grouping across CCA/CHA/QA. */}
            <button
              onClick={() => compose('INDEPENDENT')}
              disabled={!addEnabled}
              title={
                !pestId
                  ? 'Pick a pest from the dropdown above to compose under'
                  : 'Add each molecule to the CHA SpRecommendation for this pest'
              }
              className={`text-xs font-medium px-3 py-1.5 rounded ${
                addEnabled
                  ? 'bg-white text-emerald-700 hover:bg-emerald-50'
                  : 'bg-white/40 text-white/70 cursor-not-allowed'
              }`}>
              Add to SpRec
            </button>
            <button
              onClick={() => { if (cropId) setShowCcaDest(true) }}
              disabled={!cropId || selected.size === 0 || composing}
              title={
                !cropId
                  ? 'Pick a crop first'
                  : 'Add each molecule as a standalone Practice on a CCA Package Timeline'
              }
              className={`text-xs font-medium px-3 py-1.5 rounded ${
                cropId && selected.size > 0 && !composing
                  ? 'bg-white text-emerald-700 hover:bg-emerald-50'
                  : 'bg-white/40 text-white/70 cursor-not-allowed'
              }`}>
              Add to CCA Timeline
            </button>
          </div>
        </div>
      )}

      {/* Brand-choice modal (Phase 5 Chunk D) — shown when compose
          returns multi-match brand candidates for one or more
          practices. SE picks one per row. */}
      {brandChoices.length > 0 && (
        <BrandChoiceModal
          clientId={clientId}
          items={brandChoices}
          onDone={() => setBrandChoices([])}
          onCancel={() => setBrandChoices([])}
        />
      )}

      {/* LC → CCA Timeline destination picker (2026-12-11).
          Reuses the Package Library's DestinationPickerModal with URL
          + payload-key overrides. On success, surfaces the composed /
          duplicate counts as a toast then clears the selection. */}
      {showCcaDest && cropId && (
        <DestinationPickerModal
          clientId={clientId}
          cropId={cropId}
          practiceIds={Array.from(selected)}
          title="Add to CCA Timeline"
          composeUrl={(pkgId, tlId) =>
            `/client/${clientId}/packages/${pkgId}/timelines/${tlId}/label-claim/compose`
          }
          payloadKey="library_ids"
          onClose={() => setShowCcaDest(false)}
          onDone={(r) => {
            setShowCcaDest(false)
            clearSel()
            setToast({
              kind: 'success',
              message: r.duplicates > 0
                ? `${r.composed} molecule${r.composed === 1 ? '' : 's'} added to the Timeline · ${r.duplicates} already there`
                : `${r.composed} molecule${r.composed === 1 ? '' : 's'} added to the Timeline`,
            })
          }}
          onError={(msg) => setToast({ kind: 'error', message: msg })}
        />
      )}

      {/* Advisory-is-Active block — persistent banner with an explicit
          "Start new version" button. Does NOT auto-dismiss: the SE has
          to take action or cancel. */}
      {activeBlock && (
        <div className="rounded-lg px-4 py-3 bg-rose-50 border border-rose-200 text-rose-900 text-sm">
          <div className="font-medium mb-1">This advisory is Active.</div>
          <div className="text-xs text-rose-800 mb-2">
            To add more practices, start a new version. The current practices will be copied; you can then edit on top.
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleStartNewVersion}
              disabled={composing}
              className="text-xs bg-rose-600 hover:bg-rose-700 disabled:bg-rose-300 text-white font-medium px-3 py-1 rounded-md">
              {composing ? 'Starting…' : 'Start new version'}
            </button>
            <button
              onClick={() => setActiveBlock(null)}
              disabled={composing}
              className="text-xs text-rose-700 hover:text-rose-900 underline">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Toast (auto-dismiss after 6s). Shown below the sticky bar so
          SE sees the result without having to scroll. */}
      {toast && (
        <div className={`rounded-lg px-4 py-2 text-sm flex items-center justify-between ${
          toast.kind === 'success'
            ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
            : 'bg-rose-50 border border-rose-200 text-rose-900'
        }`}>
          <span>{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            className="text-xs text-current/70 hover:text-current underline ml-4">
            Dismiss
          </button>
        </div>
      )}

      {/* Rows */}
      {loading && (
        <p className="text-center py-12 text-slate-400 text-sm">Loading molecules…</p>
      )}
      {!loading && cropId && (viewMode === 'by-pest' ? pestId : true) && rows.length === 0 && (
        <p className="text-center py-12 text-slate-400 text-sm">
          No label-claim molecules for this selection.
        </p>
      )}
      {!loading && rows.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y">
          {rows.map(r => {
            const k = dedupKey(
              r.common_name_of_input,
              r.ai_concentration,
              r.formulation_type,
              r.application_method,
            )
            const composedEntry = composedByKey.get(k)
            const relBadge = composedEntry?.relation_id
              ? relationBadges.get(composedEntry.relation_id)
              : null
            return (
              <LabelClaimRowCard
                key={r.id}
                row={r}
                selected={selected.has(r.id)}
                showPestChip={viewMode === 'by-crop'}
                addedBadge={!!composedEntry}
                sourceChip={composedEntry?.source || null}
                relationBadge={relBadge || null}
                onToggle={() => toggleRow(r.id)}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}


function LabelClaimRowCard({
  row, selected, showPestChip, addedBadge, sourceChip, relationBadge, onToggle,
}: {
  row: LabelClaimRow
  selected: boolean
  showPestChip: boolean
  addedBadge: boolean
  sourceChip: string | null
  relationBadge: { letter: string; type: string; color: string } | null
  onToggle: () => void
}) {
  const parts: string[] = []
  if (row.ai_concentration) parts.push(`a.i. ${row.ai_concentration}%`)
  if (row.formulation_type) parts.push(row.formulation_type)
  const dose = row.formulation_dosage && row.formulation_dosage_unit
    ? `${row.formulation_dosage} ${row.formulation_dosage_unit}`
    : null
  // Added rows: pre-ticked, disabled-looking checkbox + emerald bg
  // tint so SE sees them as "already in your recommendation" without
  // re-reading the badge.
  const effectiveSelected = addedBadge || selected
  return (
    <label className={`flex gap-3 px-4 py-3 cursor-pointer transition-colors ${
      addedBadge
        ? 'bg-emerald-50/50'
        : selected
          ? 'bg-emerald-50'
          : 'hover:bg-slate-50'
    }`}>
      <input
        type="checkbox"
        checked={effectiveSelected}
        onChange={onToggle}
        disabled={addedBadge}
        className="mt-1 h-4 w-4 accent-emerald-600 disabled:accent-slate-400"
      />
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2 flex-wrap">
          <span className="font-medium text-slate-900 text-sm">
            {row.common_name_of_input || <em className="text-slate-400">(no molecule)</em>}
          </span>
          {parts.length > 0 && (
            <span className="text-xs text-slate-500">{parts.join(' · ')}</span>
          )}
          {addedBadge && (
            <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold">
              ✓ Added
            </span>
          )}
          {addedBadge && sourceChip === 'ADVISORY_LIBRARY' && (
            <span className="text-[10px] bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded"
              title="Added via SA Advisory Library picker">
              via Advisory
            </span>
          )}
          {addedBadge && sourceChip === 'LABEL_CLAIM' && (
            <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded"
              title="Added via CIBRC Label Claim picker">
              via Label Claim
            </span>
          )}
          {addedBadge && relationBadge && (
            <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${relationBadge.color}`}
              title={`In ${relationBadge.type} group ${relationBadge.letter}`}>
              {relationBadge.type}·{relationBadge.letter}
            </span>
          )}
          {showPestChip && row.pest_name_raw && (
            <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
              Approved for: {row.pest_name_raw}
            </span>
          )}
          {!row.common_name_cosh_id && (
            <span className="text-[10px] bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded"
              title="Molecule not resolved against Cosh — may need an alias addition">
              unmatched
            </span>
          )}
        </div>
        <div className="text-xs text-slate-600 mt-0.5 flex gap-3 flex-wrap">
          {dose && <span><strong>Dose:</strong> {dose}</span>}
          {row.application_method && <span><strong>Method:</strong> {row.application_method}</span>}
          {row.waiting_period_days != null && (
            <span><strong>Waiting:</strong> {row.waiting_period_days}d</span>
          )}
        </div>
        {row.dosage_note && (
          <div className="text-xs text-slate-500 italic mt-1">{row.dosage_note}</div>
        )}
      </div>
    </label>
  )
}


// ═══════════════════════════════════════════════════════════════════════
// Brand List browser (Phase 5 Chunk B, 2026-12-09)
//
// Sibling to Advisory Library + Label Claim. Read-only in Phase 1 —
// Chunk C adds brand-image upload; Chunk D wires compose-time
// auto-attach; Chunk E wires retro-attach.
//
// Two sub-tabs:
//   - "My Brands"           → wired here (backed by
//                              /client/{cid}/brand-list/own-brands)
//   - "Recommended Brands"  → placeholder for Phase 2 (CA search/add)
//
// Table shows one row per (trade_name × common_name × L2) — combo
// brands + multi-L2 common_names fan out intentionally so each row
// sits in exactly one bucket for the Phase D auto-attach match key.
// ═══════════════════════════════════════════════════════════════════════

type BrandSubTab = 'my-brands' | 'recommended-brands'

interface OwnBrandRow {
  brand_cosh_id: string
  brand_name: string
  manufacturer_cosh_id: string
  manufacturer_name: string | null
  common_name_cosh_id: string
  common_name: string
  ai_concentration: string | null
  formulation_cosh_id: string | null
  formulation: string | null
  l0: string
  l1: string | null
  l2: string
  image_url: string | null
}

// Humanise the canonical UPPER_SNAKE_CASE L1/L2 labels for display.
function humaniseEnum(s: string | null): string {
  if (!s) return ''
  return s
    .toLowerCase()
    .split('_')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function BrandListBrowser({ clientId }: { clientId: string }) {
  const [subTab, setSubTab] = useState<BrandSubTab>('my-brands')
  const [rows, setRows] = useState<OwnBrandRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filterL2, setFilterL2] = useState<string>('')
  const [filterCommonName, setFilterCommonName] = useState<string>('')
  const [busyBrand, setBusyBrand] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)

  async function reload() {
    setLoading(true)
    setError(null)
    try {
      const r = await api.get<OwnBrandRow[]>(
        `/client/${clientId}/brand-list/own-brands`,
      )
      setRows(r.data)
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setError(
        typeof detail === 'string'
          ? detail
          : (detail && typeof detail === 'object' && 'message' in detail)
            ? String((detail as { message: unknown }).message)
            : 'Could not load Own Brands.'
      )
      setRows([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (subTab !== 'my-brands') return
    reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, subTab])

  async function handleUpload(brandCoshId: string, file: File) {
    setUploadError(null)
    setBusyBrand(brandCoshId)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await api.put<{ brand_cosh_id: string; image_url: string }>(
        `/client/${clientId}/brand-list/own-brands/${brandCoshId}/image`,
        fd,
      )
      // Patch the matching row(s) in-place so we don't lose filter state.
      setRows(prev => prev.map(row =>
        row.brand_cosh_id === brandCoshId
          ? { ...row, image_url: r.data.image_url }
          : row
      ))
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setUploadError(
        typeof detail === 'string'
          ? detail
          : (detail && typeof detail === 'object' && 'message' in detail)
            ? String((detail as { message: unknown }).message)
            : 'Upload failed. Try again.'
      )
    } finally {
      setBusyBrand(null)
    }
  }

  async function handleRemove(brandCoshId: string) {
    if (!confirm('Remove this brand image? The S3 object stays available to historic subscribers.')) return
    setUploadError(null)
    setBusyBrand(brandCoshId)
    try {
      await api.delete(
        `/client/${clientId}/brand-list/own-brands/${brandCoshId}/image`,
      )
      setRows(prev => prev.map(row =>
        row.brand_cosh_id === brandCoshId
          ? { ...row, image_url: null }
          : row
      ))
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setUploadError(
        typeof detail === 'string'
          ? detail
          : (detail && typeof detail === 'object' && 'message' in detail)
            ? String((detail as { message: unknown }).message)
            : 'Remove failed. Try again.'
      )
    } finally {
      setBusyBrand(null)
    }
  }

  // Unique L2 values present in the result set — drives the filter chips.
  const l2Options = useMemo(() => {
    const seen = new Map<string, number>()
    for (const r of rows) seen.set(r.l2, (seen.get(r.l2) || 0) + 1)
    return Array.from(seen.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [rows])

  const filteredRows = useMemo(() => {
    const cnQ = filterCommonName.trim().toLowerCase()
    return rows.filter(r => {
      if (filterL2 && r.l2 !== filterL2) return false
      if (cnQ && !r.common_name.toLowerCase().includes(cnQ)) return false
      return true
    })
  }, [rows, filterL2, filterCommonName])

  return (
    <div className="space-y-4">
      {/* Sub-tabs */}
      <div className="flex gap-1 border-b border-slate-200">
        <button
          onClick={() => setSubTab('my-brands')}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
            subTab === 'my-brands'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}>
          My Brands
        </button>
        <button
          onClick={() => setSubTab('recommended-brands')}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
            subTab === 'recommended-brands'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}>
          Recommended Brands
        </button>
      </div>

      {subTab === 'recommended-brands' && (
        <RecommendedBrandsSubTab clientId={clientId} />
      )}

      {subTab === 'my-brands' && (
        <>
          {loading && (
            <p className="text-center py-12 text-slate-400 text-sm">Loading brands…</p>
          )}
          {!loading && error && (
            <div className="bg-rose-50 border border-rose-200 rounded-lg px-4 py-3 text-sm text-rose-800">
              {error}
            </div>
          )}
          {uploadError && (
            <div className="bg-rose-50 border border-rose-200 rounded-lg px-4 py-2 text-sm text-rose-800 flex items-center justify-between">
              <span>{uploadError}</span>
              <button
                onClick={() => setUploadError(null)}
                className="text-xs underline text-rose-700 hover:text-rose-900">
                Dismiss
              </button>
            </div>
          )}
          {!loading && !error && rows.length === 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-5 py-10 text-center">
              <p className="text-sm text-slate-600 font-medium">No eligible Own Brands yet</p>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                Ask the SA to mark this Client as a Manufacturer and link the Cosh manufacturer entries on the Client-detail page. Once linked, brands with complete Cosh associations (common name, AI %, formulation, Input L2) will appear here.
              </p>
            </div>
          )}
          {!loading && !error && rows.length > 0 && (
            <>
              {/* Filter chip row */}
              <div className="bg-white border border-slate-200 rounded-xl p-3 flex items-center gap-3 flex-wrap">
                <div className="text-xs text-slate-500">
                  {filteredRows.length} of {rows.length} brand rows
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  <button
                    onClick={() => setFilterL2('')}
                    className={`text-xs px-2 py-1 rounded-full border transition-colors ${
                      filterL2 === ''
                        ? 'bg-slate-800 border-slate-800 text-white'
                        : 'bg-white border-slate-300 text-slate-600 hover:border-slate-500'
                    }`}>
                    All L2
                  </button>
                  {l2Options.map(([l2, count]) => (
                    <button
                      key={l2}
                      onClick={() => setFilterL2(l2)}
                      className={`text-xs px-2 py-1 rounded-full border transition-colors ${
                        filterL2 === l2
                          ? 'bg-slate-800 border-slate-800 text-white'
                          : 'bg-white border-slate-300 text-slate-600 hover:border-slate-500'
                      }`}>
                      {humaniseEnum(l2)} · {count}
                    </button>
                  ))}
                </div>
                <label className="ml-auto flex items-center gap-2">
                  <span className="text-xs text-slate-600">Common name</span>
                  <input
                    type="text"
                    value={filterCommonName}
                    onChange={e => setFilterCommonName(e.target.value)}
                    placeholder="e.g. Imidacloprid"
                    className="text-xs border border-slate-300 rounded-md px-2 py-1 w-44"
                  />
                </label>
              </div>

              {/* Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs font-medium text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-3 py-2">Brand Name</th>
                      <th className="text-left px-3 py-2">Manufacturer</th>
                      <th className="text-left px-3 py-2">L0 · L1 · L2</th>
                      <th className="text-left px-3 py-2">Common Name</th>
                      <th className="text-left px-3 py-2">AI · Formulation</th>
                      <th className="text-left px-3 py-2 w-24">Image</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((r, i) => (
                      <tr key={`${r.brand_cosh_id}|${r.common_name_cosh_id}|${r.l2}`}
                          className={i % 2 ? 'bg-slate-50/40' : 'bg-white'}>
                        <td className="px-3 py-2 font-medium text-slate-900">{r.brand_name}</td>
                        <td className="px-3 py-2 text-slate-700">{r.manufacturer_name || '—'}</td>
                        <td className="px-3 py-2 text-xs text-slate-600">
                          {humaniseEnum(r.l0)} · {humaniseEnum(r.l1)} · {humaniseEnum(r.l2)}
                        </td>
                        <td className="px-3 py-2 text-slate-800">{r.common_name}</td>
                        <td className="px-3 py-2 text-xs text-slate-600">
                          {r.ai_concentration ? `${r.ai_concentration}%` : '—'}
                          {r.formulation ? ` · ${r.formulation}` : ''}
                        </td>
                        <td className="px-3 py-2">
                          <BrandImageCell
                            row={r}
                            busy={busyBrand === r.brand_cosh_id}
                            onUpload={file => handleUpload(r.brand_cosh_id, file)}
                            onRemove={() => handleRemove(r.brand_cosh_id)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}


// Image cell for the My Brands table — thumbnail + Upload / Replace /
// Remove controls. 5 MB cap matches backend (reused from the Nov-26
// Practice-level brand-image endpoint).
function BrandImageCell({ row, busy, onUpload, onRemove }: {
  row: OwnBrandRow
  busy: boolean
  onUpload: (file: File) => void
  onRemove: () => void
}) {
  const inputId = `brand-image-${row.brand_cosh_id}`

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      alert('Image must be 5 MB or smaller.')
      e.target.value = ''
      return
    }
    onUpload(file)
    e.target.value = ''  // let the same file be re-chosen if upload fails
  }

  return (
    <div className="flex items-center gap-2">
      {row.image_url ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={row.image_url}
            alt=""
            className="w-12 h-12 object-cover rounded-md border border-slate-200"
          />
          <div className="flex flex-col gap-0.5">
            <label
              htmlFor={inputId}
              className={`text-xs ${busy ? 'text-slate-400' : 'text-blue-600 hover:text-blue-800 cursor-pointer'} underline`}>
              {busy ? 'Working…' : 'Replace'}
            </label>
            <button
              onClick={onRemove}
              disabled={busy}
              className="text-xs text-rose-600 hover:text-rose-800 underline disabled:text-slate-400 text-left">
              Remove
            </button>
          </div>
        </>
      ) : (
        <label
          htmlFor={inputId}
          className={`text-xs px-2 py-1 border border-dashed rounded-md ${busy ? 'text-slate-400 border-slate-200' : 'text-blue-600 border-blue-200 hover:bg-blue-50 cursor-pointer'}`}>
          {busy ? 'Uploading…' : 'Upload image'}
        </label>
      )}
      <input
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={handleFileChange}
        disabled={busy}
      />
    </div>
  )
}


// ─── Phase 5 Chunk D — Brand-choice modal ───────────────────────────────
//
// Shown when a compose response carries non-empty `needs_brand_choice`.
// One row per practice needing resolution; SE radio-picks one brand
// per row; Confirm commits via /brand-list/resolve-choices in a
// single request. Cancel leaves the practices brand-less (SE can
// resolve later — Phase 2 inline-resolve chip on the SpRec view).

function BrandChoiceModal({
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


// ═══════════════════════════════════════════════════════════════════════
// Recommended Brands sub-tab (Phase 5 Phase 2 Chunk F, 2026-12-09)
//
// CA-curated list of brands the client wants to recommend to farmers
// (brands they do NOT manufacture, but advocate). Auto-attaches to
// Input practices via the Phase 1 matcher, with a per-client Lock
// toggle deciding whether farmer is pinned to the brand.
//
// Chunk F ships: list + Lock toggle + Remove. Add flow (molecule-first
// cascade) lands in Chunk G.
// ═══════════════════════════════════════════════════════════════════════

interface RecommendedBrandRow extends OwnBrandRow {
  added_at: string | null
  added_by_name: string | null
}

function RecommendedBrandsSubTab({ clientId }: { clientId: string }) {
  const [rows, setRows] = useState<RecommendedBrandRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lock, setLock] = useState<boolean>(false)
  const [lockSaving, setLockSaving] = useState(false)
  const [filterL2, setFilterL2] = useState<string>('')
  const [filterCommonName, setFilterCommonName] = useState<string>('')
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [retroToast, setRetroToast] = useState<string | null>(null)

  async function reload() {
    setLoading(true)
    setError(null)
    try {
      const [listRes, lockRes] = await Promise.all([
        api.get<RecommendedBrandRow[]>(
          `/client/${clientId}/brand-list/recommended-brands`,
        ),
        api.get<{ lock_recommended_brands: boolean }>(
          `/client/${clientId}/brand-list/recommended-lock`,
        ),
      ])
      setRows(listRes.data)
      setLock(lockRes.data.lock_recommended_brands)
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setError(
        typeof detail === 'string'
          ? detail
          : (detail && typeof detail === 'object' && 'message' in detail)
            ? String((detail as { message: unknown }).message)
            : 'Could not load Recommended Brands.'
      )
      setRows([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { reload() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [clientId])

  async function toggleLock(next: boolean) {
    setLockSaving(true)
    try {
      await api.put<{ lock_recommended_brands: boolean }>(
        `/client/${clientId}/brand-list/recommended-lock`,
        { lock: next },
      )
      setLock(next)
    } catch {
      // Keep previous state on failure
    } finally {
      setLockSaving(false)
    }
  }

  async function handleRemove(brandCoshId: string, brandName: string) {
    if (!confirm(`Remove "${brandName}" from Recommended Brands?\n\nAlready-attached practices keep their brand until you clear them manually per practice.`)) return
    try {
      await api.delete(
        `/client/${clientId}/brand-list/recommended-brands/${brandCoshId}`,
      )
      setRows(prev => prev.filter(r => r.brand_cosh_id !== brandCoshId))
    } catch {
      // Silent — user retries
    }
  }

  const l2Options = useMemo(() => {
    const seen = new Map<string, number>()
    for (const r of rows) {
      if (r.l2) seen.set(r.l2, (seen.get(r.l2) || 0) + 1)
    }
    return Array.from(seen.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [rows])

  const filteredRows = useMemo(() => {
    const cnQ = filterCommonName.trim().toLowerCase()
    return rows.filter(r => {
      if (filterL2 && r.l2 !== filterL2) return false
      if (cnQ && !(r.common_name || '').toLowerCase().includes(cnQ)) return false
      return true
    })
  }, [rows, filterL2, filterCommonName])

  return (
    <div className="space-y-4">
      {/* Header strip: Lock toggle + Add button */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={lock}
              onChange={e => toggleLock(e.target.checked)}
              disabled={lockSaving}
              className="h-4 w-4 cursor-pointer"
            />
            <span className="text-sm font-medium text-slate-800">
              Lock Recommended Brands
              {lockSaving && <span className="text-xs text-slate-400 ml-2">saving…</span>}
            </span>
          </label>
          <span className="text-xs text-slate-500 max-w-md">
            {lock
              ? 'ON — farmer is pinned to the Recommended brand on each practice. No alternative-brand picker on the PWA.'
              : 'OFF — Recommended brand pre-fills on the practice but farmer can still browse alternatives via the Brands picker on the PWA.'}
          </span>
        </div>
        <button
          onClick={() => setAddModalOpen(true)}
          className="text-sm bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-1.5 rounded-md">
          + Add brand
        </button>
      </div>

      {addModalOpen && (
        <AddRecommendedBrandModal
          clientId={clientId}
          existingIds={new Set(rows.map(r => r.brand_cosh_id))}
          onClose={() => setAddModalOpen(false)}
          onAdded={(retroCount) => {
            reload()
            if (retroCount && retroCount > 0) {
              setRetroToast(
                `${retroCount} DRAFT Input practice${retroCount === 1 ? '' : 's'} auto-attached to the new brand.`
              )
            }
          }}
        />
      )}

      {retroToast && (
        <div className="rounded-lg px-4 py-2 text-sm flex items-center justify-between bg-violet-50 border border-violet-200 text-violet-900">
          <span>{retroToast}</span>
          <button
            onClick={() => setRetroToast(null)}
            className="text-xs underline text-violet-700 hover:text-violet-900 ml-4">
            Dismiss
          </button>
        </div>
      )}

      {loading && (
        <p className="text-center py-12 text-slate-400 text-sm">Loading…</p>
      )}
      {!loading && error && (
        <div className="bg-rose-50 border border-rose-200 rounded-lg px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}
      {!loading && !error && rows.length === 0 && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-5 py-10 text-center">
          <p className="text-sm text-slate-600 font-medium">No Recommended brands yet</p>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            Use <span className="font-medium">+ Add brand</span> to curate the brands you&apos;d like to recommend to farmers alongside your Own Brands.
          </p>
        </div>
      )}
      {!loading && !error && rows.length > 0 && (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex items-center gap-3 flex-wrap">
            <div className="text-xs text-slate-500">
              {filteredRows.length} of {rows.length} brand rows
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              <button
                onClick={() => setFilterL2('')}
                className={`text-xs px-2 py-1 rounded-full border transition-colors ${
                  filterL2 === ''
                    ? 'bg-slate-800 border-slate-800 text-white'
                    : 'bg-white border-slate-300 text-slate-600 hover:border-slate-500'
                }`}>
                All L2
              </button>
              {l2Options.map(([l2, count]) => (
                <button
                  key={l2}
                  onClick={() => setFilterL2(l2)}
                  className={`text-xs px-2 py-1 rounded-full border transition-colors ${
                    filterL2 === l2
                      ? 'bg-slate-800 border-slate-800 text-white'
                      : 'bg-white border-slate-300 text-slate-600 hover:border-slate-500'
                  }`}>
                  {humaniseEnum(l2)} · {count}
                </button>
              ))}
            </div>
            <label className="ml-auto flex items-center gap-2">
              <span className="text-xs text-slate-600">Common name</span>
              <input
                type="text"
                value={filterCommonName}
                onChange={e => setFilterCommonName(e.target.value)}
                placeholder="e.g. Imidacloprid"
                className="text-xs border border-slate-300 rounded-md px-2 py-1 w-44"
              />
            </label>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs font-medium text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-2">Brand Name</th>
                  <th className="text-left px-3 py-2">Manufacturer</th>
                  <th className="text-left px-3 py-2">L0 · L1 · L2</th>
                  <th className="text-left px-3 py-2">Common Name</th>
                  <th className="text-left px-3 py-2">AI · Formulation</th>
                  <th className="text-left px-3 py-2">Added</th>
                  <th className="text-left px-3 py-2 w-20">&nbsp;</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => (
                  <tr key={r.brand_cosh_id} className={i % 2 ? 'bg-slate-50/40' : 'bg-white'}>
                    <td className="px-3 py-2 font-medium text-slate-900">{r.brand_name}</td>
                    <td className="px-3 py-2 text-slate-700">{r.manufacturer_name || '—'}</td>
                    <td className="px-3 py-2 text-xs text-slate-600">
                      {humaniseEnum(r.l0)} · {humaniseEnum(r.l1)} · {humaniseEnum(r.l2)}
                    </td>
                    <td className="px-3 py-2 text-slate-800">{r.common_name || '—'}</td>
                    <td className="px-3 py-2 text-xs text-slate-600">
                      {r.ai_concentration ? `${r.ai_concentration}%` : '—'}
                      {r.formulation ? ` · ${r.formulation}` : ''}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500">
                      {r.added_at ? new Date(r.added_at).toLocaleDateString() : '—'}
                      {r.added_by_name && (
                        <div className="text-[10px] text-slate-400">{r.added_by_name}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <button
                        onClick={() => handleRemove(r.brand_cosh_id, r.brand_name)}
                        className="text-xs text-rose-600 hover:text-rose-800 underline">
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}


// ═══════════════════════════════════════════════════════════════════════
// AddRecommendedBrandModal (Phase 5 Phase 2 Chunk G, 2026-12-09)
//
// Three-step molecule-first cascade for adding a Recommended Brand.
// User call 2026-12-09: picking L0-L1-L2 → Common Name → brand text
// filter mirrors the Edit Practice modal + front-loads disambiguation
// + collapses the result set per step (dozens of brands per molecule,
// not thousands across the whole catalog).
//
//   Step 1: L1 → L2 picker (L0 pre-filled Input, non-editable)
//   Step 2: Common Name dropdown (scoped to L2)
//   Step 3: Brand list with inline Add buttons + optional text filter
//
// Inline-add: SE adds multiple brands in the same modal session
// without closing. onAdded fires after each successful add so the
// parent can refresh the table in-place.
// ═══════════════════════════════════════════════════════════════════════

interface L2TreeRow {
  l1: string
  l2: string
  l1_display: string
  l2_display: string
}

interface CommonNameOption {
  cosh_id: string
  name: string
}

interface BrandOptionRow {
  brand_cosh_id: string
  brand_name: string
  manufacturer_cosh_id: string
  manufacturer_name: string | null
  ai_concentration: string | null
  formulation_name: string | null
  already_recommended: boolean
  is_own_brand: boolean
}

function AddRecommendedBrandModal({
  clientId, existingIds, onClose, onAdded,
}: {
  clientId: string
  existingIds: Set<string>  // to flip rows to Added immediately after post
  onClose: () => void
  onAdded: (retroCount?: number) => void  // retro-attach count for toast
}) {
  const [tree, setTree] = useState<L2TreeRow[]>([])
  const [selectedL2, setSelectedL2] = useState<string>('')
  const [commonNames, setCommonNames] = useState<CommonNameOption[]>([])
  const [commonNamesLoading, setCommonNamesLoading] = useState(false)
  const [selectedCN, setSelectedCN] = useState<string>('')
  const [brands, setBrands] = useState<BrandOptionRow[]>([])
  const [brandsLoading, setBrandsLoading] = useState(false)
  const [brandFilter, setBrandFilter] = useState<string>('')
  const [addingBrand, setAddingBrand] = useState<string | null>(null)
  const [justAdded, setJustAdded] = useState<Set<string>>(existingIds)
  const [error, setError] = useState<string | null>(null)

  // Step 1 — L2 tree loads once on mount.
  useEffect(() => {
    api.get<L2TreeRow[]>(`/client/${clientId}/brand-list/l2-tree`)
      .then(r => setTree(r.data))
      .catch(() => setTree([]))
  }, [clientId])

  // Step 2 — Common Names load when L2 changes.
  useEffect(() => {
    setSelectedCN('')
    setBrands([])
    if (!selectedL2) { setCommonNames([]); return }
    setCommonNamesLoading(true)
    api.get<CommonNameOption[]>(
      `/client/${clientId}/brand-list/common-names`,
      { params: { l2: selectedL2 } },
    )
      .then(r => setCommonNames(r.data))
      .catch(() => setCommonNames([]))
      .finally(() => setCommonNamesLoading(false))
  }, [clientId, selectedL2])

  // Step 3 — Brands load when Common Name changes. `l2` is passed so
  // the backend applies the per-L2 eligibility gate (Chunk J —
  // Insect Traps / Biofertilizers etc. don't require ai/formulation,
  // so their brands surface instead of being filtered out).
  useEffect(() => {
    setBrandFilter('')
    if (!selectedCN || !selectedL2) { setBrands([]); return }
    setBrandsLoading(true)
    api.get<BrandOptionRow[]>(
      `/client/${clientId}/brand-list/brands-for-common-name`,
      { params: { common_name_cosh_id: selectedCN, l2: selectedL2 } },
    )
      .then(r => setBrands(r.data))
      .catch(() => setBrands([]))
      .finally(() => setBrandsLoading(false))
  }, [clientId, selectedCN, selectedL2])

  const filteredBrands = useMemo(() => {
    const q = brandFilter.trim().toLowerCase()
    if (!q) return brands
    return brands.filter(b =>
      b.brand_name.toLowerCase().includes(q) ||
      (b.manufacturer_name || '').toLowerCase().includes(q)
    )
  }, [brands, brandFilter])

  async function handleAdd(brand: BrandOptionRow) {
    setAddingBrand(brand.brand_cosh_id)
    setError(null)
    try {
      const r = await api.post<{
        added: boolean
        brand_cosh_id: string
        retro_attach: { practices_attached: number; by_sprec: unknown[] } | null
      }>(
        `/client/${clientId}/brand-list/recommended-brands`,
        { brand_cosh_id: brand.brand_cosh_id },
      )
      setJustAdded(prev => new Set(prev).add(brand.brand_cosh_id))
      onAdded(r.data.retro_attach?.practices_attached ?? 0)
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setError(
        typeof detail === 'string'
          ? detail
          : (detail && typeof detail === 'object' && 'message' in detail)
            ? String((detail as { message: unknown }).message)
            : 'Could not add brand.'
      )
    } finally {
      setAddingBrand(null)
    }
  }

  // L1 groups for the step-1 picker.
  const l1Groups = useMemo(() => {
    const groups = new Map<string, L2TreeRow[]>()
    for (const r of tree) {
      if (!groups.has(r.l1_display)) groups.set(r.l1_display, [])
      groups.get(r.l1_display)!.push(r)
    }
    return Array.from(groups.entries())
  }, [tree])

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 z-50 flex items-start md:items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}>
      <div
        className="bg-white rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col my-4"
        onClick={e => e.stopPropagation()}>
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Add a Recommended Brand</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Pick L2 → Common Name → Brand. Molecule-first keeps the brand list short and the pick unambiguous.
            </p>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-800">✕</button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Step 1 — L1 → L2 */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">Step 1 · Category (L2)</label>
            <select
              value={selectedL2}
              onChange={e => setSelectedL2(e.target.value)}
              className="w-full border border-slate-300 rounded-md px-3 py-2 text-sm bg-white">
              <option value="">— Select category —</option>
              {l1Groups.map(([l1Display, l2s]) => (
                <optgroup key={l1Display} label={l1Display}>
                  {l2s.map(r => (
                    <option key={r.l2} value={r.l2}>{r.l2_display}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          {/* Step 2 — Common Name */}
          {selectedL2 && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                Step 2 · Common Name
                {commonNamesLoading && <span className="ml-2 text-slate-400 font-normal">loading…</span>}
              </label>
              <select
                value={selectedCN}
                onChange={e => setSelectedCN(e.target.value)}
                disabled={commonNamesLoading || commonNames.length === 0}
                className="w-full border border-slate-300 rounded-md px-3 py-2 text-sm bg-white">
                <option value="">
                  {commonNames.length === 0 && !commonNamesLoading
                    ? 'No eligible common names for this L2'
                    : '— Select common name —'}
                </option>
                {commonNames.map(cn => (
                  <option key={cn.cosh_id} value={cn.cosh_id}>{cn.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* Step 3 — Brand list */}
          {selectedCN && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-600">
                  Step 3 · Pick a brand
                  {brandsLoading && <span className="ml-2 text-slate-400 font-normal">loading…</span>}
                  {!brandsLoading && brands.length > 0 && (
                    <span className="ml-2 text-slate-400 font-normal">
                      {filteredBrands.length} of {brands.length}
                    </span>
                  )}
                </label>
                {brands.length > 5 && (
                  <input
                    type="text"
                    value={brandFilter}
                    onChange={e => setBrandFilter(e.target.value)}
                    placeholder="Filter by brand or manufacturer"
                    className="text-xs border border-slate-300 rounded-md px-2 py-1 w-56"
                  />
                )}
              </div>
              {brandsLoading ? (
                <p className="text-sm text-slate-400 py-6 text-center">Loading brands…</p>
              ) : filteredBrands.length === 0 ? (
                <p className="text-sm text-slate-400 py-6 text-center">
                  {brands.length === 0
                    ? 'No eligible brands for this common name.'
                    : 'No matches for your filter.'}
                </p>
              ) : (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-80 overflow-y-auto">
                  {filteredBrands.map(b => {
                    const added = justAdded.has(b.brand_cosh_id) || b.already_recommended
                    const dim = b.is_own_brand && !added
                    return (
                      <div
                        key={b.brand_cosh_id}
                        className={`flex items-center justify-between gap-3 px-3 py-2 ${
                          dim ? 'bg-slate-50/60' : ''
                        }`}>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2">
                            <span className={`text-sm font-medium ${dim ? 'text-slate-500' : 'text-slate-900'}`}>
                              {b.brand_name}
                            </span>
                            <span className="text-xs text-slate-500">· {b.manufacturer_name || '—'}</span>
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {b.ai_concentration ? `${b.ai_concentration}%` : '—'}
                            {b.formulation_name ? ` · ${b.formulation_name}` : ''}
                            {b.is_own_brand && (
                              <span className="ml-2 text-[10px] bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded font-semibold"
                                title="This brand's manufacturer is already in your Own Brands set. You can still add it as Recommended if you want to double-list.">
                                Also Own Brand
                              </span>
                            )}
                          </div>
                        </div>
                        {added ? (
                          <span className="text-xs text-emerald-700 font-medium bg-emerald-50 px-2 py-1 rounded">
                            ✓ Added
                          </span>
                        ) : (
                          <button
                            onClick={() => handleAdd(b)}
                            disabled={addingBrand === b.brand_cosh_id}
                            className="text-xs bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-medium px-3 py-1 rounded-md">
                            {addingBrand === b.brand_cosh_id ? 'Adding…' : '+ Add'}
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="bg-rose-50 border border-rose-200 rounded-md px-3 py-2 text-sm text-rose-800">
              {error}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end">
          <button
            onClick={onClose}
            className="text-sm bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium px-4 py-1.5 rounded-md">
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Package Library browser (2026-12-10) ───────────────────────────────────
// Single tab for SE to browse SA+CM-curated practice library per crop +
// category, batch-select, then pick a destination Package + Timeline on
// insert. Mirrors the CHA Advisory Library UX but swapping pest→category
// and SpRec→(Package, Timeline).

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
interface PLCrop { cosh_id: string; name_en: string }

function PackageLibraryBrowser({ clientId }: { clientId: string }) {
  const [crops, setCrops] = useState<PLCrop[]>([])
  const [cropId, setCropId] = useState('')
  const [payload, setPayload] = useState<PLPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [openCats, setOpenCats] = useState<Set<string>>(new Set())
  const [showDest, setShowDest] = useState(false)
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null)

  useEffect(() => {
    api.get<PLCrop[]>(`/client/${clientId}/package-library/crops`)
      .then(r => setCrops(r.data))
      .catch(() => setCrops([]))
  }, [clientId])

  useEffect(() => {
    if (!cropId) { setPayload(null); return }
    setLoading(true)
    setSelected(new Set())
    setOpenCats(new Set())
    api.get<PLPayload>(`/client/${clientId}/package-library/${cropId}`)
      .then(r => setPayload(r.data))
      .finally(() => setLoading(false))
  }, [clientId, cropId])

  function toggleCat(id: string) {
    setOpenCats(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  function togglePractice(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  // Count all practices in the tree (for the empty-state message).
  function countPractices(cats: PLCategory[]): number {
    return cats.reduce(
      (a, c) => a + c.practices.length + countPractices(c.children), 0,
    )
  }

  async function handleInsertDone(result: { composed: number; duplicates: number }) {
    setShowDest(false)
    setSelected(new Set())
    setToast({
      kind: 'success',
      message: result.duplicates > 0
        ? `${result.composed} inserted · ${result.duplicates} already existed on the timeline`
        : `${result.composed} practice${result.composed === 1 ? '' : 's'} inserted`,
    })
    setTimeout(() => setToast(null), 5000)
  }

  return (
    <div className="space-y-4">
      {/* Sticky selection bar */}
      {selected.size > 0 && (
        <div className="sticky top-0 z-40 -mt-6 pt-6 pb-3 bg-slate-50/90 backdrop-blur border-b border-slate-200">
          <div className="max-w-6xl mx-auto flex items-center justify-between">
            <span className="text-sm text-slate-700 font-medium">
              {selected.size} practice{selected.size === 1 ? '' : 's'} selected
            </span>
            <div className="flex items-center gap-3">
              <button onClick={() => setSelected(new Set())}
                className="text-xs text-slate-600 hover:text-slate-900 underline">
                Clear
              </button>
              <button onClick={() => setShowDest(true)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-1.5 rounded-lg">
                Add to timeline →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Crop picker */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-end gap-3 flex-wrap">
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Crop</label>
            <select value={cropId}
              onChange={e => setCropId(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-2 text-sm min-w-[240px] focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">— Pick a crop —</option>
              {crops.map(c => (
                <option key={c.cosh_id} value={c.cosh_id}>{c.name_en}</option>
              ))}
            </select>
          </div>
          {crops.length === 0 && (
            <span className="text-xs text-slate-500 self-center">
              No crops have Package Library content yet.
            </span>
          )}
        </div>
      </div>

      {loading && <p className="text-sm text-slate-500">Loading library…</p>}

      {!loading && cropId && payload && countPractices(payload.categories) === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-6 text-center">
          <p className="text-sm text-amber-900">
            No Package Library practices for {payload.crop.name_en} yet.
          </p>
        </div>
      )}

      {!loading && payload && countPractices(payload.categories) > 0 && (
        <div className="space-y-3">
          {payload.categories.map(cat => (
            <PLCategoryBlock
              key={cat.id} cat={cat} depth={1}
              openCats={openCats}
              onToggleCat={toggleCat}
              selected={selected}
              onTogglePractice={togglePractice}
            />
          ))}
        </div>
      )}

      {toast && (
        <div className={`fixed bottom-6 right-6 px-4 py-2 rounded-lg shadow-lg text-sm z-50 ${
          toast.kind === 'success' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'
        }`}>
          {toast.message}
        </div>
      )}

      {showDest && (
        <DestinationPickerModal
          clientId={clientId}
          cropId={cropId}
          practiceIds={Array.from(selected)}
          onClose={() => setShowDest(false)}
          onDone={handleInsertDone}
          onError={(msg) => setToast({ kind: 'error', message: msg })}
        />
      )}
    </div>
  )
}

function PLCategoryBlock({
  cat, depth, openCats, onToggleCat, selected, onTogglePractice,
}: {
  cat: PLCategory
  depth: number
  openCats: Set<string>
  onToggleCat: (id: string) => void
  selected: Set<string>
  onTogglePractice: (id: string) => void
}) {
  const isOpen = openCats.has(cat.id) || depth === 1  // top-level open by default
  const hasChildren = cat.children.length > 0
  const indent = (depth - 1) * 16
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      style={{ marginLeft: `${indent}px` }}>
      <button
        onClick={() => onToggleCat(cat.id)}
        className="w-full px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-left hover:bg-slate-100">
        <div className="text-sm font-semibold text-slate-800">
          <span className="text-slate-400 mr-2">{isOpen ? '▾' : '▸'}</span>
          {cat.name}
          <span className="ml-2 text-xs font-normal text-slate-500">
            {cat.practices.length} direct · {hasChildren ? `${cat.children.length} sub` : 'no sub'}
          </span>
        </div>
      </button>
      {isOpen && (
        <>
          {cat.practices.length > 0 && (
            <div className="divide-y divide-slate-100">
              {cat.practices
                .sort((a, b) => a.display_order - b.display_order)
                .map(p => (
                  <label key={p.id}
                    className="flex items-start gap-3 px-4 py-2 hover:bg-slate-50 cursor-pointer">
                    <input type="checkbox"
                      checked={selected.has(p.id)}
                      onChange={() => onTogglePractice(p.id)}
                      className="mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-medium text-slate-900">
                        {p.common_name_of_input || p.general_information || '(blank)'}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                        <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l0}</span>
                        <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l1} · {p.l2}</span>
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
          {hasChildren && (
            <div className="p-2 space-y-2 bg-slate-50/50">
              {cat.children.map(c => (
                <PLCategoryBlock
                  key={c.id} cat={c} depth={depth + 1}
                  openCats={openCats} onToggleCat={onToggleCat}
                  selected={selected} onTogglePractice={onTogglePractice}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

interface PLDestPackage { id: string; name: string; crop_cosh_id: string; status: string }
interface PLDestTimeline { id: string; name: string; display_order: number }

function DestinationPickerModal({
  clientId, cropId, practiceIds, onClose, onDone, onError,
  composeUrl = (pkgId: string, tlId: string) =>
    `/client/${clientId}/packages/${pkgId}/timelines/${tlId}/package-library/compose`,
  payloadKey = 'library_practice_ids',
  title = 'Add to Timeline',
}: {
  clientId: string
  cropId: string
  practiceIds: string[]
  onClose: () => void
  onDone: (r: { composed: number; duplicates: number }) => void
  onError: (msg: string) => void
  /** Build the POST URL given (packageId, timelineId). Package Library
   *  uses the default; LC → CCA (2026-12-11) overrides to its own
   *  endpoint. */
  composeUrl?: (packageId: string, timelineId: string) => string
  /** Body key for the id array. Package Library uses
   *  `library_practice_ids`; LC uses `library_ids`. */
  payloadKey?: 'library_practice_ids' | 'library_ids'
  /** Modal title override. */
  title?: string
}) {
  const [packages, setPackages] = useState<PLDestPackage[]>([])
  const [packageId, setPackageId] = useState('')
  const [timelines, setTimelines] = useState<PLDestTimeline[]>([])
  const [timelineId, setTimelineId] = useState('')
  const [loadingPkg, setLoadingPkg] = useState(true)
  const [loadingTl, setLoadingTl] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // Fetch packages scoped to this client; narrow to the browsing crop.
  useEffect(() => {
    api.get<PLDestPackage[]>(`/client/${clientId}/packages`)
      .then(r => setPackages(r.data.filter(p => p.crop_cosh_id === cropId)))
      .finally(() => setLoadingPkg(false))
  }, [clientId, cropId])

  // Load timelines when a package is picked.
  useEffect(() => {
    if (!packageId) { setTimelines([]); setTimelineId(''); return }
    setLoadingTl(true)
    api.get<PLDestTimeline[]>(`/client/${clientId}/packages/${packageId}/timelines`)
      .then(r => {
        setTimelines(r.data)
        if (r.data.length === 1) setTimelineId(r.data[0].id)
      })
      .finally(() => setLoadingTl(false))
  }, [clientId, packageId])

  async function insert() {
    if (!packageId || !timelineId) return
    setSubmitting(true)
    try {
      const { data } = await api.post<{ composed: unknown[]; duplicates: unknown[] }>(
        composeUrl(packageId, timelineId),
        { [payloadKey]: practiceIds },
      )
      onDone({ composed: data.composed.length, duplicates: data.duplicates.length })
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } }
      onError(err.response?.data?.detail || 'Insert failed')
    } finally { setSubmitting(false) }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
      onClick={() => !submitting && onClose()}>
      <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6"
        onClick={e => e.stopPropagation()}>
        <h2 className="text-lg font-semibold mb-1">{title}</h2>
        <p className="text-xs text-slate-500 mb-4">
          {practiceIds.length} practice{practiceIds.length === 1 ? '' : 's'} will be inserted into the chosen Timeline.
        </p>
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Package</label>
            {loadingPkg ? (
              <p className="text-xs text-slate-500">Loading packages…</p>
            ) : packages.length === 0 ? (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                No packages exist for this crop in this client. Create a package first.
              </p>
            ) : (
              <select value={packageId}
                onChange={e => setPackageId(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="">— Pick a package —</option>
                {packages.map(p => (
                  <option key={p.id} value={p.id}>{p.name} ({p.status})</option>
                ))}
              </select>
            )}
          </div>
          {packageId && (
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1">Timeline</label>
              {loadingTl ? (
                <p className="text-xs text-slate-500">Loading timelines…</p>
              ) : timelines.length === 0 ? (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                  No timelines in this package. Create one first.
                </p>
              ) : (
                <select value={timelineId}
                  onChange={e => setTimelineId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                  <option value="">— Pick a timeline —</option>
                  {timelines
                    .sort((a, b) => a.display_order - b.display_order)
                    .map(t => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                </select>
              )}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onClose} disabled={submitting}
            className="text-sm text-slate-600 px-4 py-2 rounded-lg hover:bg-slate-100 disabled:opacity-50">
            Cancel
          </button>
          <button onClick={insert} disabled={submitting || !packageId || !timelineId}
            className="bg-emerald-600 text-white text-sm font-medium px-4 py-2 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
            {submitting ? 'Inserting…' : 'Insert'}
          </button>
        </div>
      </div>
    </div>
  )
}

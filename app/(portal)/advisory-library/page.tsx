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
}
const SelectionContext = createContext<SelectionCtx>({
  selected: new Set(),
  togglePractice: () => {},
  toggleGroup: () => {},
})

// Advisory Library (Phase 2 Slice 3, 2026-12-02)
// Read-only browser of the SA-published crop-health advisory library.
// Lets SE/CA/CM-EDIT see every curated practice per problem + stage +
// timing, with OR / AND relations and L0 categories clearly marked.
// Checkbox selection + "Add to recommendation" compose flow is Phase 3.

interface CropRef { cosh_id: string; name_en: string }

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
interface LibraryStage { stage: string; timings: LibraryTiming[] }
interface LibraryProblem { name: string; stages: LibraryStage[] }
interface LibraryPayload {
  crop: CropRef
  problems: LibraryProblem[]
}

export default function AdvisoryLibraryPage() {
  const client = getClient()
  const clientId = client?.id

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
      for (const s of p.stages) {
        for (const t of s.timings) practices += t.practices.length
      }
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
          SA-curated practices per problem. Pick a crop, tick the
          practices you want, then Add to recommendation.
        </p>
      </div>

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
        <SelectionContext.Provider value={{ selected, togglePractice, toggleGroup }}>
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
    for (const s of problem.stages) for (const t of s.timings) n += t.practices.length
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
            {problem.stages.length} stage{problem.stages.length !== 1 ? 's' : ''} · {practiceCount} practices
          </span>
        </div>
        <span className="text-slate-400 text-sm">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="border-t border-slate-100">
          {problem.stages.map(s => (
            <StageBlock key={s.stage} stage={s} />
          ))}
        </div>
      )}
    </div>
  )
}

function StageBlock({ stage }: { stage: LibraryStage }) {
  return (
    <div className="px-5 py-3 border-b border-slate-100 last:border-0">
      <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">
        {stage.stage}
      </div>
      <div className="space-y-3">
        {stage.timings.map(t => (
          <TimingBlock key={t.timing} timing={t} />
        ))}
      </div>
    </div>
  )
}

function TimingBlock({ timing }: { timing: LibraryTiming }) {
  // Group practices by OR run for visual bracketing + selection.
  // A run of consecutive non-zero OR values forms one "pick one of
  // these" alternative group — ONE checkbox at the group level
  // (user call 2026-12-04: picking a group is one decision). An
  // AND group (unusual — practices that must be applied together,
  // sometimes nested inside an OR) also gets the group-level
  // treatment via its OR containment.
  const groups = useMemo(() => {
    const out: { kind: 'or_group' | 'standalone'; items: LibraryPractice[] }[] = []
    let current: LibraryPractice[] = []
    for (const pr of timing.practices) {
      if (pr.or_group >= 1) {
        current.push(pr)
      } else {
        if (current.length) {
          out.push({ kind: 'or_group', items: current })
          current = []
        }
        out.push({ kind: 'standalone', items: [pr] })
      }
    }
    if (current.length) out.push({ kind: 'or_group', items: current })
    return out
  }, [timing])

  return (
    <div>
      <div className="text-xs font-medium text-slate-600 mb-1.5">
        {timing.timing}
      </div>
      <div className="space-y-2">
        {groups.map((g, i) => (
          g.kind === 'or_group' ? (
            <OrGroupBlock key={i} items={g.items} />
          ) : (
            <PracticeRow key={g.items[0].id} p={g.items[0]} showCheckbox={true} />
          )
        ))}
      </div>
    </div>
  )
}

function OrGroupBlock({ items }: { items: LibraryPractice[] }) {
  const { selected, toggleGroup } = useContext(SelectionContext)
  const allIn = items.every(p => selected.has(p.id))
  const someIn = items.some(p => selected.has(p.id))
  const ringClass = allIn ? 'ring-2 ring-emerald-500' : ''
  const ids = items.map(p => p.id)
  return (
    <div className={`border-l-2 border-sky-300 pl-3 py-1.5 pr-2 bg-sky-50/50 rounded-r ${ringClass}`}>
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={allIn}
          // Indeterminate state via a ref callback: React's checked prop
          // doesn't cover the tri-state visually, so we set the DOM flag.
          ref={el => { if (el) el.indeterminate = someIn && !allIn }}
          onChange={() => toggleGroup(ids)}
          className="mt-0.5 w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
          aria-label="Select OR group"
        />
        <div className="flex-1 min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700 mb-1">
            OR — pick one
          </div>
          <div className="space-y-1.5">
            {items.map(pr => <PracticeRow key={pr.id} p={pr} showCheckbox={false} />)}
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

interface ComposeResult {
  created: {
    sp_id: string
    problem_name: string
    problem_cosh_id: string
    timeline_count: number
    practice_count: number
  }[]
  unresolved_problems: string[]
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
  // Mirror the backend composer's collapse+dedup so the preview
  // shows exactly what will be created (not what was raw-selected).
  // Groups by Problem → Timing (no stage), dedups practices by the
  // same signature the composer uses:
  //   (L2.lower, common_name.lower, dosage_qty, dosage_unit,
  //    L0, general_information.lower)
  // First-stage-wins when the same practice appears in multiple
  // stages at the same timing. Records the contributing stages per
  // merged row so we can surface "merged from SEEDLING + VEGETATIVE".
  const grouped = useMemo(() => {
    type MergedPractice = { p: LibraryPractice; from_stages: string[] }

    function sigOf(p: LibraryPractice): string {
      return [
        (p.l2 || '').toLowerCase().trim(),
        (p.common_name_of_input || '').toLowerCase().trim(),
        (p.dosage_qty || '').trim(),
        (p.dosage_unit || '').toLowerCase().trim(),
        (p.l0 || '').trim(),
        (p.general_information || '').toLowerCase().trim(),
      ].join('|')
    }

    // Problem → Timing → sig → MergedPractice
    const problems: Record<string, Record<string, Map<string, MergedPractice>>> = {}
    let rawSelectedCount = 0
    for (const pr of library.problems) {
      for (const s of pr.stages) {
        for (const t of s.timings) {
          for (const pp of t.practices) {
            if (!selectedIds.has(pp.id)) continue
            rawSelectedCount++
            const pBucket = problems[pr.name] ||= {}
            const tBucket = pBucket[t.timing] ||= new Map()
            const sig = sigOf(pp)
            const existing = tBucket.get(sig)
            if (existing) {
              if (!existing.from_stages.includes(s.stage)) {
                existing.from_stages.push(s.stage)
              }
            } else {
              tBucket.set(sig, { p: pp, from_stages: [s.stage] })
            }
          }
        }
      }
    }

    let composedCount = 0
    for (const timings of Object.values(problems)) {
      for (const merged of Object.values(timings)) composedCount += merged.size
    }
    return { problems, rawSelectedCount, composedCount }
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

  // After a successful compose, render the success state instead of
  // the preview — dismissing it closes the panel AND clears the
  // selection in the parent (onComposed callback).
  if (result) {
    const anyUnresolved = result.unresolved_problems.length > 0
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
              {grouped.rawSelectedCount} selected
              {grouped.rawSelectedCount !== grouped.composedCount && (
                <> → {grouped.composedCount} after dedup across stages</>
              )}
              {' · '}{library.crop.name_en}
            </p>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-800">✕</button>
        </div>

        <div className="p-5 space-y-5">
          {Object.entries(grouped.problems).map(([problem, timings]) => (
            <div key={problem}>
              <h4 className="text-sm font-semibold text-slate-900 mb-2">{problem}</h4>
              <div className="space-y-2 pl-2 border-l-2 border-slate-100">
                {Object.entries(timings).map(([timing, mergedMap]) => {
                  const merged = Array.from(mergedMap.values())
                  return (
                    <div key={timing}>
                      <div className="text-xs font-medium text-slate-600 mb-1">{timing}</div>
                      <ul className="text-xs text-slate-700 space-y-0.5 pl-3 list-disc list-outside marker:text-slate-300">
                        {merged.map(({ p: pr, from_stages }) => (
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
                            {from_stages.length > 1 && (
                              <span className="ml-2 text-[10px] bg-sky-100 text-sky-700 px-1.5 py-0.5 rounded-full">
                                merged · {from_stages.join(' + ')}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                })}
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

function buildPayload(library: LibraryPayload, selectedIds: Set<string>): PayloadPerProblem[] {
  const out: PayloadPerProblem[] = []
  for (const problem of library.problems) {
    const stages: PayloadPerProblem['stages'] = []
    for (const stage of problem.stages) {
      const timings: { timing: string; practice_ids: string[] }[] = []
      for (const timing of stage.timings) {
        const ids = timing.practices.filter(p => selectedIds.has(p.id)).map(p => p.id)
        if (ids.length > 0) timings.push({ timing: timing.timing, practice_ids: ids })
      }
      if (timings.length > 0) stages.push({ stage: stage.stage, timings })
    }
    if (stages.length > 0) {
      out.push({
        crop_cosh_id: library.crop.cosh_id,
        problem_name: problem.name,
        stages,
      })
    }
  }
  return out
}

function PracticeRow({ p, showCheckbox = true }: { p: LibraryPractice; showCheckbox?: boolean }) {
  const isInfo = p.l0 === 'General Information'
  const { selected, togglePractice } = useContext(SelectionContext)
  const isChecked = selected.has(p.id)
  // Within an OR group the parent block's checkbox controls selection;
  // the inner row doesn't show its own ring either, to keep the
  // visual a single contiguous group selection state.
  const ringClass = showCheckbox && isChecked ? 'ring-2 ring-emerald-500' : ''
  return (
    <div className={`border ${l0Tint(p.l0)} ${ringClass} rounded-md px-3 py-2 flex gap-2`}>
      {showCheckbox && (
        <input
          type="checkbox"
          checked={isChecked}
          onChange={() => togglePractice(p.id)}
          className="mt-1 w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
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

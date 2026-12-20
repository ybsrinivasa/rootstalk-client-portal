'use client'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import api from '@/lib/api'
import { getClient } from '@/lib/auth'

// 2026-12-11 — Advisory Library pivoted to reference-only. Compose
// flows (CHA + LC + Package Library browser-side "Add to …" buttons)
// are removed; the SE now adds practices from the "+ Add Practice"
// menu on the Advisory surface itself (CCA Package / CHA SpRec /
// QA Standard Response). This page shows only a quiet "already in
// your advisory" indicator so SE knows when a library row is already
// landed. The SelectionContext kept only `lookupComposed` for the
// indicator; selection + group-toggle were removed.
interface IndicatorCtx {
  // Problem-level lookup (no timing). Returns truthy when any
  // SpRec Timeline for this crop already carries a Practice with
  // this dedup_key under this problem.
  lookupComposed: (problemName: string, dkey: string) =>
    { source: string | null; sp_status: string | null } | null
  // Label Claim chip keyed by library row id. Advisory Library CHA
  // rows carry a pest via `problem_name` text; the backend resolves
  // it to pest_cosh_id by matching LC's pest_name_raw. So PEST tier
  // can fire here, unlike Package Library which has no pest axis.
  chaChipFor: (practiceId: string) => 'PEST' | 'CROP' | 'CROP_GROUP' | null
}
const IndicatorContext = createContext<IndicatorCtx>({
  lookupComposed: () => null,
  chaChipFor: () => null,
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
interface LibraryProblem { name: string; practices: LibraryPractice[] }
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

  // Quiet indicator — per-crop bulk map of (problem, dedup_key) tuples
  // already composed into the SE's SpRecs. Driven by the existing
  // `/composed-state-by-crop` endpoint (timeline_band in the response
  // is ignored; the indicator is per-problem, not per-timing).
  const [composedByCrop, setComposedByCrop] = useState<Map<string, { source: string | null; sp_status: string | null }>>(new Map())
  useEffect(() => {
    if (!clientId || !cropId) { setComposedByCrop(new Map()); return }
    api.get<{
      composed: Array<{
        problem_name: string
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
    () => (problemName: string, dk: string) => {
      const k = [
        problemName.toLowerCase().replace(/\s+/g, ''),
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
    api.get<LibraryPayload>(`/client/${clientId}/advisory-library/${cropId}`)
      .then(r => setLibrary(r.data))
      .finally(() => setLibLoading(false))
  }, [clientId, cropId])

  // Label Claim chips on the CHA Library browse — PEST tier fires
  // when the row's problem_name maps to an LC pest_name_raw entry
  // for the same crop (resolved server-side).
  const [chaChips, setChaChips] = useState<Record<string, 'PEST' | 'CROP' | 'CROP_GROUP'>>({})
  useEffect(() => {
    if (!clientId || !cropId) { setChaChips({}); return }
    api.get<{ chips: Record<string, 'PEST' | 'CROP' | 'CROP_GROUP'> }>(
      `/client/${clientId}/advisory-library/${cropId}/label-claim-chips`,
    ).then(r => setChaChips(r.data.chips || {}))
      .catch(() => setChaChips({}))
  }, [clientId, cropId])

  function handleCropChange(nextId: string) {
    setCropId(nextId)
  }

  const totals = useMemo(() => {
    if (!library) return { problems: 0, practices: 0 }
    let practices = 0
    for (const p of library.problems) practices += p.practices.length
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
            ? 'SA-curated practices per problem — reference. Add practices to an advisory via the "+ Add Practice" menu on the CCA Package / CHA SpRec / QA Standard Response Timeline itself.'
            : source === 'label-claim'
              ? 'CIBRC-approved molecules per crop (+ optional pest filter) — reference. Add molecules via the "+ Add Practice → Add from Label Claim" menu on an advisory Timeline.'
              : source === 'brand-list'
                ? 'Brands sourced from Cosh for the Manufacturers linked to this Client. Auto-attach to matching Input practices when you compose from Label Claim.'
                : 'SA+CM-curated practices per crop + category — reference. Add practices via the "+ Add Practice → Add from Package Library" menu on a CCA Package / QA Standard Response Timeline.'}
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
        <IndicatorContext.Provider value={{
          lookupComposed,
          chaChipFor: (practiceId) => chaChips[practiceId] || null,
        }}>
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
        </IndicatorContext.Provider>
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
  // Display-layer sort (user call 2026-12-08) — mirror of the rank
  // used when the compose flow still existed. Keeps IPM sequencing
  // consistent for the reader.
  const sortedPractices = useMemo(
    () => [...problem.practices].sort(
      (a, b) => librarySequenceRank(a) - librarySequenceRank(b)
    ),
    [problem],
  )

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <button
        onClick={onToggle}
        className="w-full px-5 py-3 flex items-center justify-between hover:bg-slate-50">
        <div className="flex items-center gap-3">
          <span className="text-base font-semibold text-slate-900">{problem.name}</span>
          <span className="text-xs text-slate-500">
            {problem.practices.length} practice{problem.practices.length !== 1 ? 's' : ''}
          </span>
        </div>
        <span className="text-slate-400 text-sm">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="border-t border-slate-100 px-5 py-3 space-y-1.5">
          {sortedPractices.map(p => (
            <PracticeRow key={p.id} p={p} problemName={problem.name} />
          ))}
        </div>
      )}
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


function PracticeRow({ p, problemName }: {
  p: LibraryPractice; problemName: string;
}) {
  const isInfo = p.l0 === 'General Information'
  const { lookupComposed, chaChipFor } = useContext(IndicatorContext)
  // Problem-level quiet indicator (2026-12-11). No timing component —
  // if any Timeline for this problem already carries a Practice with
  // this dedup_key, we mark the row as "in advisory".
  const dk = dedupKey(
    p.common_name_of_input,
    p.ai_concentration,
    p.formulation_type,
    p.application_method,
    p.general_information || p.instructions,
  )
  const composedEntry = lookupComposed(problemName, dk)
  const inAdvisory = !!composedEntry
  const chip = chaChipFor(p.id)
  return (
    <div className={`border ${l0Tint(p.l0)} ${inAdvisory ? 'bg-emerald-50/60' : ''} rounded-md px-3 py-2`}>
      <div className="flex-1 min-w-0">
      <div className="flex items-start gap-2 flex-wrap text-xs">
        {p.l0 && (
          <span className="font-mono text-[10px] uppercase tracking-wide text-slate-500 shrink-0 pt-0.5">
            {p.l0}{p.l2 ? ` · ${p.l2}` : ''}
          </span>
        )}
        {inAdvisory && (
          <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold"
            title="This practice is already in your advisory for this crop + problem.">
            ✓ in advisory
          </span>
        )}
        {chip === 'PEST' && (
          <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold"
            title="CIBRC-approved for this crop + this pest.">
            Pest Label Claim
          </span>
        )}
        {chip === 'CROP' && (
          <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-semibold"
            title="CIBRC-approved for this crop but for a different pest.">
            Crop Label Claim
          </span>
        )}
        {chip === 'CROP_GROUP' && (
          <span className="text-[10px] bg-sky-100 text-sky-800 px-1.5 py-0.5 rounded font-semibold"
            title="CIBRC-approved for a related crop in the same family.">
            CropGroup Label Claim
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
// Label Claim browser (2026-12-11, reference-only)
//
// Flat per-pest list of CIBRC-approved molecules. Pick chemistry →
// crop → pest (or crop-level view). Quiet "✓ in advisory" chip shows
// when a molecule is already landed on any SpRec Timeline for the
// current crop. Add-to-advisory happens from the advisory surface's
// own "+ Add Practice → Add from Label Claim" menu, not here.
// ═══════════════════════════════════════════════════════════════════════

type LCViewMode = 'by-pest' | 'by-crop' | 'by-crop-group'

// Response shape of /label-claim/by-crop-group — rows wrapped with
// the family name + member list so the picker can label scope.
interface LCGroupResponse {
  family: string | null
  members: { cosh_id: string; name: string }[]
  rows: LabelClaimRow[]
}


// IPM sequence rank for an AL library Practice (string labels, not
// canonical IDs). Pure display sort within a Problem accordion.
// User call 2026-12-08.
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
  // 2026-12-13 — default to "ALL" so the library surfaces every
  // chemistry's claims; SE narrows via the filter chips. Backend
  // treats ALL as "no chemistry_class filter applied".
  const [chemistryClass, setChemistryClass] = useState<string>('ALL')
  const [crops, setCrops] = useState<CropRef[]>([])
  const [cropId, setCropId] = useState<string>('')
  const [pests, setPests] = useState<PestRef[]>([])
  const [pestId, setPestId] = useState<string>('')
  const [viewMode, setViewMode] = useState<LCViewMode>('by-pest')
  const [rows, setRows] = useState<LabelClaimRow[]>([])
  const [loading, setLoading] = useState(false)
  // Quiet indicator — crop-wide set of dedup_keys already composed
  // into ANY SpRec for this crop. We ignore `source` for the LC
  // indicator: a molecule already in the SpRec is a molecule already
  // in the SpRec regardless of how it got there.
  const [composedDedupKeys, setComposedDedupKeys] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!cropId) { setComposedDedupKeys(new Set()); return }
    api.get<{
      composed: Array<{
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
      const s = new Set<string>()
      for (const e of r.data.composed) {
        s.add(dedupKey(
          e.dedup_key.common_name,
          e.dedup_key.ai_concentration,
          e.dedup_key.formulation_type,
          e.dedup_key.application_method,
        ))
      }
      setComposedDedupKeys(s)
    }).catch(() => setComposedDedupKeys(new Set()))
  }, [clientId, cropId])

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

  useEffect(() => {
    if (!cropId) { setPests([]); setPestId(''); setRows([]); return }
    api.get<PestRef[]>(
      `/client/${clientId}/advisory-library/label-claim/pests`,
      { params: { crop_cosh_id: cropId, chemistry_class: chemistryClass } },
    ).then(r => setPests(r.data))
    setPestId('')
    setRows([])
  }, [clientId, cropId, chemistryClass])

  const [groupMeta, setGroupMeta] = useState<LCGroupResponse | null>(null)

  useEffect(() => {
    if (!cropId) { setRows([]); setGroupMeta(null); return }
    if (viewMode === 'by-pest' && !pestId) { setRows([]); return }
    setLoading(true)
    const params: Record<string, string> = {
      crop_cosh_id: cropId,
      chemistry_class: chemistryClass,
    }
    if (viewMode === 'by-crop-group') {
      api.get<LCGroupResponse>(
        `/client/${clientId}/advisory-library/label-claim/by-crop-group`,
        { params },
      )
        .then(r => { setRows(r.data.rows); setGroupMeta(r.data) })
        .finally(() => setLoading(false))
      return
    }
    setGroupMeta(null)
    const url = viewMode === 'by-pest'
      ? `/client/${clientId}/advisory-library/label-claim/by-pest`
      : `/client/${clientId}/advisory-library/label-claim/by-crop`
    if (viewMode === 'by-pest') params.pest_cosh_id = pestId
    api.get<LabelClaimRow[]>(url, { params })
      .then(r => setRows(r.data))
      .finally(() => setLoading(false))
  }, [clientId, chemistryClass, cropId, pestId, viewMode])

  return (
    <div className="space-y-5">
      {chemistryClasses.length > 1 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs text-slate-500 mr-1">Chemistry:</span>
          {chemistryClasses.map(cc => (
            <button
              key={cc.value}
              onClick={() => setChemistryClass(cc.value)}
              className={`text-xs px-2.5 py-0.5 rounded-full border ${
                chemistryClass === cc.value
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
              }`}>
              {cc.label}
            </button>
          ))}
        </div>
      )}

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
        </div>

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
            <span className="text-slate-300">|</span>
            <button
              onClick={() => setViewMode('by-crop-group')}
              className={`font-medium ${
                viewMode === 'by-crop-group'
                  ? 'text-emerald-700 underline'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Also show molecules approved for other crops in this one's group (cucurbits / crucifers / citrus / capsicum)">
              CropGroup-level
            </button>
            {rows.length > 0 && (
              <span className="text-slate-400 ml-auto">{rows.length} rows</span>
            )}
          </div>
        )}
        {viewMode === 'by-crop-group' && groupMeta && (
          <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
            {groupMeta.family ? (
              <>
                <span className="font-semibold capitalize">{groupMeta.family}</span>
                {' '}family — showing molecules approved for any of{' '}
                {groupMeta.members.map(m => m.name).join(', ')}.
              </>
            ) : (
              <>
                No crop-group defined for this crop. Add it in the server-side
                _LC_CROP_FAMILIES dict if related crops should share coverage.
              </>
            )}
          </div>
        )}
      </div>

      {loading && (
        <p className="text-center py-12 text-slate-400 text-sm">Loading molecules…</p>
      )}
      {!loading && cropId && (viewMode === 'by-pest' ? pestId : true) && rows.length === 0 && (
        <p className="text-center py-12 text-slate-400 text-sm">
          {viewMode === 'by-crop-group' && groupMeta && groupMeta.family === null
            ? 'This crop isn’t in any defined family. Pick a different view mode.'
            : 'No label-claim molecules for this selection.'}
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
            const inAdvisory = composedDedupKeys.has(k)
            return (
              <LabelClaimRowCard
                key={r.id}
                row={r}
                showPestChip={viewMode === 'by-crop' || viewMode === 'by-crop-group'}
                showCropChip={viewMode === 'by-crop-group'}
                inAdvisory={inAdvisory}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}


function LabelClaimRowCard({
  row, showPestChip, showCropChip = false, inAdvisory,
}: {
  row: LabelClaimRow
  showPestChip: boolean
  showCropChip?: boolean
  inAdvisory: boolean
}) {
  const parts: string[] = []
  if (row.ai_concentration) parts.push(`a.i. ${row.ai_concentration}%`)
  if (row.formulation_type) parts.push(row.formulation_type)
  const dose = row.formulation_dosage && row.formulation_dosage_unit
    ? `${row.formulation_dosage} ${row.formulation_dosage_unit}`
    : null
  return (
    <div className={`px-4 py-3 ${inAdvisory ? 'bg-emerald-50/50' : ''}`}>
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2 flex-wrap">
          <span className="font-medium text-slate-900 text-sm">
            {row.common_name_of_input || <em className="text-slate-400">(no molecule)</em>}
          </span>
          {parts.length > 0 && (
            <span className="text-xs text-slate-500">{parts.join(' · ')}</span>
          )}
          {inAdvisory && (
            <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold"
              title="This molecule is already in your advisory for this crop.">
              ✓ in advisory
            </span>
          )}
          {showCropChip && row.crop_name_raw && (
            <span className="text-[10px] bg-sky-100 text-sky-800 px-1.5 py-0.5 rounded"
              title="Row is CIBRC-approved for this crop in the family — SE picking extends the claim.">
              Crop: {row.crop_name_raw}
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
    </div>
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
  // 2026-12-11 — image upload parity with My Brands. Backend endpoint
  // (`/brand-list/own-brands/{brand}/image`) was widened same day to
  // accept Recommended Brands too; same (client, brand) storage
  // (client_brand_images) drives the farmer-facing live-link render
  // via _cluster_payload_for_sub.
  const [busyBrand, setBusyBrand] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)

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

  async function handleRemoveImage(brandCoshId: string) {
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

          {uploadError && (
            <div className="bg-rose-50 border border-rose-200 rounded-lg px-4 py-2 text-sm text-rose-800 flex items-center justify-between">
              <span>{uploadError}</span>
              <button
                onClick={() => setUploadError(null)}
                className="text-xs underline text-rose-700 hover:text-rose-900 ml-4">
                Dismiss
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs font-medium text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left px-3 py-2">Image</th>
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
                    <td className="px-3 py-2">
                      <BrandImageCell
                        row={r}
                        busy={busyBrand === r.brand_cosh_id}
                        onUpload={(file) => handleUpload(r.brand_cosh_id, file)}
                        onRemove={() => handleRemoveImage(r.brand_cosh_id)}
                      />
                    </td>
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
  // 2026-12-11 — SA/CM → CA SE guidance; library-only. Shown
  // truncated below each row with a "more" affordance on hover.
  curator_note: string | null
  // 2026-12-20 — Server-computed humanised value chip; see
  // Package Library backend router _summarise_elements.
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
interface PLCrop { cosh_id: string; name_en: string }

function PackageLibraryBrowser({ clientId }: { clientId: string }) {
  const [crops, setCrops] = useState<PLCrop[]>([])
  const [cropId, setCropId] = useState('')
  const [payload, setPayload] = useState<PLPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [openCats, setOpenCats] = useState<Set<string>>(new Set())
  const [chips, setChips] = useState<Record<string, 'CROP' | 'CROP_GROUP'>>({})

  useEffect(() => {
    api.get<PLCrop[]>(`/client/${clientId}/package-library/crops`)
      .then(r => setCrops(r.data))
      .catch(() => setCrops([]))
  }, [clientId])

  useEffect(() => {
    if (!cropId) { setPayload(null); setChips({}); return }
    setLoading(true)
    setOpenCats(new Set())
    api.get<PLPayload>(`/client/${clientId}/package-library/${cropId}`)
      .then(r => setPayload(r.data))
      .finally(() => setLoading(false))
    api.get<{ chips: Record<string, 'CROP' | 'CROP_GROUP'> }>(
      `/client/${clientId}/package-library/${cropId}/label-claim-chips`,
    ).then(r => setChips(r.data.chips || {}))
      .catch(() => setChips({}))
  }, [clientId, cropId])

  function toggleCat(id: string) {
    setOpenCats(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  function countPractices(cats: PLCategory[]): number {
    return cats.reduce(
      (a, c) => a + c.practices.length + countPractices(c.children), 0,
    )
  }

  return (
    <div className="space-y-4">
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
              chips={chips}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function PLCategoryBlock({
  cat, depth, openCats, onToggleCat, chips,
}: {
  cat: PLCategory
  depth: number
  openCats: Set<string>
  onToggleCat: (id: string) => void
  chips: Record<string, 'CROP' | 'CROP_GROUP'>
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
                  <div key={p.id} className="px-4 py-2 hover:bg-slate-50">
                    {(p.common_name_of_input || p.general_information) && (
                      <div className="text-xs font-medium text-slate-900">
                        {p.common_name_of_input || p.general_information}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                      <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l0}</span>
                      <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l1} · {p.l2}</span>
                      {/* 2026-12-20 — Humanised data after the L0-L1-L2 taxonomy chips.
                          Backend-computed; skipped when no meaningful value. */}
                      {p.values_summary && (
                        <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.values_summary}</span>
                      )}
                      {chips[p.id] === 'CROP' && (
                        <span className="bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-semibold"
                          title="CIBRC-approved for this crop (any pest).">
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
                    {p.curator_note && (
                      <CuratorNoteChip note={p.curator_note} />
                    )}
                  </div>
                ))}
            </div>
          )}
          {hasChildren && (
            <div className="p-2 space-y-2 bg-slate-50/50">
              {cat.children.map(c => (
                <PLCategoryBlock
                  key={c.id} cat={c} depth={depth + 1}
                  openCats={openCats} onToggleCat={onToggleCat}
                  chips={chips}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}


// 2026-12-11 — SA/CM → CA SE curator note display. Truncated first
// pass (~90 chars + "more") to keep rows dense; click to expand the
// full text inline. Library-only — doesn't travel to the composed
// Practice, so this is the SE's only view window.
function CuratorNoteChip({ note }: { note: string }) {
  const [expanded, setExpanded] = useState(false)
  const TRUNCATE = 90
  const short = note.length > TRUNCATE
  const shown = !expanded && short ? note.slice(0, TRUNCATE).trim() + '…' : note
  return (
    <div className="mt-1 text-[11px] bg-indigo-50 border border-indigo-100 rounded px-2 py-1">
      <span className="font-semibold text-indigo-900 mr-1">SE note:</span>
      <span className="text-slate-700">{shown}</span>
      {short && (
        <button
          onClick={() => setExpanded(v => !v)}
          className="ml-1 text-indigo-700 hover:text-indigo-900 underline">
          {expanded ? 'less' : 'more'}
        </button>
      )}
    </div>
  )
}


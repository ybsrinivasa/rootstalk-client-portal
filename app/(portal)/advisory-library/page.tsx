'use client'
import { useEffect, useMemo, useState } from 'react'
import api from '@/lib/api'
import { getClient } from '@/lib/auth'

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
          SA-curated practices per problem. Pick a crop to browse.
          Selection + Add-to-recommendation lands in a future release.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-end gap-3 flex-wrap">
          <label className="block flex-1 max-w-sm">
            <span className="text-xs font-medium text-slate-700">Crop</span>
            <select
              value={cropId}
              onChange={e => setCropId(e.target.value)}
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
  // Group practices by OR run for visual bracketing. A run of
  // consecutive non-zero OR values forms one "pick one of these"
  // alternative group. Standalone (OR=0) practices sit on their own.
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
            <div key={i} className="border-l-2 border-sky-300 pl-3 py-1 bg-sky-50/50 rounded-r">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700 mb-1">
                OR — pick one
              </div>
              <div className="space-y-1.5">
                {g.items.map(pr => <PracticeRow key={pr.id} p={pr} />)}
              </div>
            </div>
          ) : (
            <PracticeRow key={g.items[0].id} p={g.items[0]} />
          )
        ))}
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

function PracticeRow({ p }: { p: LibraryPractice }) {
  const isInfo = p.l0 === 'General Information'
  return (
    <div className={`border ${l0Tint(p.l0)} rounded-md px-3 py-2`}>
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
  )
}

'use client'

// TimelineDraftPanel (v2.5, 2026-12-27) — "Describe the whole timeline
// in words" surface that mounts above the "+ Add Practice" button on
// each Timeline section (SA Portal Global Package Library +
// Global CHA Library).
//
// v2.5 shift from v2.0: DraftPractice now carries a per-L2 `elements`
// dict keyed by actual element field names (COMMON_NAME, DOSAGE,
// TEMPERATURE, DISTANCE, DEPTH_OF_SOWING, …) rather than the old flat
// chemical/dose/method shape. Lets v2.5 handle all 70 L2s, not just
// the ~20 input-pesticide-shaped ones.
//
// Flow:
//   1. CM types a paragraph describing N practices in this timeline
//      window.
//   2. POST /sa/ai-timeline-draft → backend returns N draft practices
//      (each with an elements dict) + any unparsed segments.
//   3. Compact draft cards render below the textarea. CM reviews.
//   4. [Edit] opens PracticeFormModal pre-populated from the elements
//      dict; CM fills missing mandatory fields (cascade dropdowns
//      like BRAND_NAME, FORMULATION-from-cascade), saves via modal.
//   5. [Delete] removes one draft from local state.
//   6. [Save all] sequentially POSTs to the pipe's create endpoint
//      using the elements dict directly (works for L2s where every
//      mandatory field is resolved).
//
// Companion to v1 (single-practice ✨ textarea inside PracticeFormModal
// itself — stays as the fallback for "add one more" flow).

import { useEffect, useState } from 'react'
import api from '@/lib/api'
import {
  practiceEndpoints, relationEndpoints, cqEndpoints,
  type PipeContext,
} from '@/lib/advisory-pipe'
import { PracticeFormModal } from './PracticeFormModal'

interface ElementValue {
  cosh_ref?: string | null
  value?: string | null
  raw?: string | null
  hint?: string | null
}

interface DraftPractice {
  l0: string
  l1: string
  l2: string
  elements: Record<string, ElementValue>
  label_claim_flag: {
    chemical_name: string
    registered_qty: string
    registered_unit: string
    typed_qty: string
    typed_unit: string | null
    message: string
  } | null
  confidence_note: string | null
  source_segment: string | null
}

interface UnparsedSegment {
  text: string
  reason: string
}

interface SkippedDuplicate {
  text: string
  existing_summary: string
  reason: string
}

// v3 (2026-12-27) — Relations + Conditional Questions
interface DraftRelation {
  relation_type: 'AND' | 'OR'
  practice_indices: number[]  // 0-based into DraftResponse.drafts
  expression: string | null
}

interface DraftCQBinding {
  target: 'practice' | 'relation'
  index: number  // into drafts[] or relations[] respectively
  answer: 'YES' | 'NO'
}

interface DraftConditionalQuestion {
  question_text: string
  bindings: DraftCQBinding[]
}

interface UnparsedStructure {
  kind: 'relation' | 'conditional_question'
  detail: string
  reason: string
}

interface DraftResponse {
  drafts: DraftPractice[]
  unparsed_segments: UnparsedSegment[]
  skipped_duplicates: SkippedDuplicate[]
  relations: DraftRelation[]
  conditional_questions: DraftConditionalQuestion[]
  unparsed_structures: UnparsedStructure[]
}

interface Props {
  timelineId: string
  cropCoshId: string | null
  cropMeasure?: 'AREA_WISE' | 'PLANT_WISE' | null
  pipe: PipeContext
  startCollapsed: boolean
  onSaveComplete: () => void
}

function labelFromId(s: string | null): string {
  if (!s) return '—'
  return s
    .split('_')
    .map(w => w.length === 0 ? '' : w[0] + w.slice(1).toLowerCase())
    .join(' ')
}

// Which element names are "headline-worthy" for the compact draft card
// summary (shown next to the L2 badge). Order matters — first match
// wins; cap display at ~3 chips. Covers the fields CMs care about at
// a glance across the main patterns.
const CARD_SUMMARY_FIELDS = [
  // Primary identifiers
  'COMMON_NAME', 'TITLE', 'PLANTING_MATERIAL', 'ITK_NAME', 'MATURITY_INDEX',
  // Pesticide / fertilizer product fields
  'BRAND_NAME', 'MANUFACTURER', 'FORMULATION', 'AI_CONCENTRATION',
  // NPK (Pattern H + I — Chemical Fertilizers NPK Dosages / Fertigation NPK)
  'N_DOSAGE', 'P_DOSAGE', 'K_DOSAGE', 'UNIT',
  // Application + headline numerics across other patterns
  'APPLICATION_METHOD',
  'DOSAGE', 'QUANTITY', 'DISTANCE', 'TEMPERATURE', 'TIME',
  'DEPTH_OF_SOWING', 'NO_OF_SEEDLINGS_PER_HILL', 'NO_OF_SEEDS_PER_HOLE',
  'NUMBER_OF_PLANTS', 'IRRIGATION_DURATION',
  'BED_WIDTH', 'PIT_LENGTH',
  // Repeat/frequency tails
  'FERTIGATION_INTERVAL', 'IRRIGATION_INTERVAL', 'REPEAT_INTERVAL',
]
const CARD_SUMMARY_MAX = 5

function elementDisplay(ev: ElementValue | undefined): string | null {
  if (!ev) return null
  if (ev.cosh_ref) return '✓'  // resolved — don't dump UUID; label resolved by dropdown
  if (ev.value) return ev.value
  if (ev.hint) return ev.hint
  return null
}

export function TimelineDraftPanel({
  timelineId, cropCoshId, cropMeasure, pipe, startCollapsed, onSaveComplete,
}: Props) {
  const [aiEnabled, setAiEnabled] = useState(false)
  const [expanded, setExpanded] = useState(!startCollapsed)
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState<DraftPractice[]>([])
  const [unparsed, setUnparsed] = useState<UnparsedSegment[]>([])
  const [skipped, setSkipped] = useState<SkippedDuplicate[]>([])
  // v3
  const [relations, setRelations] = useState<DraftRelation[]>([])
  const [cqs, setCqs] = useState<DraftConditionalQuestion[]>([])
  const [unparsedStructures, setUnparsedStructures] = useState<UnparsedStructure[]>([])
  const [savingAll, setSavingAll] = useState(false)
  const [saveErrors, setSaveErrors] = useState<Record<number, string>>({})
  const [savedIndices, setSavedIndices] = useState<Set<number>>(new Set())
  // v3 2026-12-27 — preserve created practice_id per draft index so
  // Save-all's relation wave can reference drafts that were individually
  // saved via Edit→Save (not just Save-all's own wave 1 output).
  const [savedPracticeIds, setSavedPracticeIds] = useState<Record<number, string>>({})
  const [editingIdx, setEditingIdx] = useState<number | null>(null)
  // v3 — relation/CQ save-state + inline edit
  const [relationErrors, setRelationErrors] = useState<Record<number, string>>({})
  const [cqErrors, setCqErrors] = useState<Record<number, string>>({})
  const [savedRelations, setSavedRelations] = useState<Set<number>>(new Set())
  const [savedCqs, setSavedCqs] = useState<Set<number>>(new Set())

  useEffect(() => {
    api.get<{ enabled: boolean }>('/sa/ai-practice-draft/config')
      .then(r => setAiEnabled(!!r.data?.enabled))
      .catch(() => setAiEnabled(false))
  }, [])

  if (!aiEnabled) return null

  async function handleDraft() {
    if (!description.trim()) return
    setBusy(true); setError('')
    setDrafts([]); setUnparsed([]); setSkipped([]); setRelations([]); setCqs([]); setUnparsedStructures([])
    setSaveErrors({}); setSavedIndices(new Set()); setSavedPracticeIds({})
    setRelationErrors({}); setCqErrors({}); setSavedRelations(new Set()); setSavedCqs(new Set())
    try {
      const { data } = await api.post<DraftResponse>('/sa/ai-timeline-draft', {
        description: description.trim(),
        timeline_id: timelineId,
        crop_cosh_id: cropCoshId || null,
        crop_measure: cropMeasure || null,
      })
      setDrafts(data.drafts || [])
      setUnparsed(data.unparsed_segments || [])
      setSkipped(data.skipped_duplicates || [])
      setRelations(data.relations || [])
      setCqs(data.conditional_questions || [])
      setUnparsedStructures(data.unparsed_structures || [])
    } catch (err: unknown) {
      const e = err as { response?: { data?: { detail?: { message?: string } | string } } }
      const d = e?.response?.data?.detail
      const msg = typeof d === 'string' ? d : d?.message
      setError(msg || 'Draft unavailable. Please add practices manually.')
    } finally {
      setBusy(false)
    }
  }

  function deleteDraft(idx: number) {
    // If the draft is part of a relation or CQ, warn before dropping —
    // silent removal has surprised CMs who expected the relation to
    // survive (2026-12-27 bug: deleting the dedup-flagged phosphorus
    // draft silently nuked the AND relation).
    const inRels = relations.filter(r => r.practice_indices.includes(idx))
    const inCqs = cqs.filter(q => q.bindings.some(
      b => b.target === 'practice' && b.index === idx,
    ))
    if (inRels.length > 0 || inCqs.length > 0) {
      const warnings: string[] = []
      for (const rel of inRels) {
        const survivors = rel.practice_indices.filter(i => i !== idx).length
        if (survivors >= 2) {
          warnings.push(`${rel.relation_type} relation will be trimmed to ${survivors} practice${survivors === 1 ? '' : 's'}.`)
        } else {
          warnings.push(`${rel.relation_type} relation will be dropped (only ${survivors} practice would remain).`)
        }
      }
      for (const cq of inCqs) {
        warnings.push(`Question "${cq.question_text}" will lose its binding to this practice.`)
      }
      const ok = typeof window !== 'undefined' && window.confirm(
        `Delete this draft?\n\n${warnings.join('\n')}`,
      )
      if (!ok) return
    }

    setDrafts(ds => ds.filter((_, i) => i !== idx))
    setSaveErrors(prev => {
      const next = { ...prev }
      delete next[idx]
      return next
    })
    // Trim relations: remove the deleted index, keep relation if >= 2
    // survivors remain; shift remaining indices down.
    setRelations(rs => rs
      .map(r => {
        const survivors = r.practice_indices.filter(i => i !== idx)
        if (survivors.length < 2) return null
        return {
          ...r,
          practice_indices: survivors.map(i => (i > idx ? i - 1 : i)),
        }
      })
      .filter((r): r is DraftRelation => r !== null))
    setCqs(qs => qs.map(q => ({
      ...q,
      bindings: q.bindings
        .filter(b => !(b.target === 'practice' && b.index === idx))
        .map(b => b.target === 'practice' && b.index > idx ? { ...b, index: b.index - 1 } : b),
    })).filter(q => q.bindings.length > 0))
  }

  function deleteRelation(rIdx: number) {
    setRelations(rs => rs.filter((_, i) => i !== rIdx))
    setRelationErrors(prev => {
      const next = { ...prev }; delete next[rIdx]; return next
    })
    // Drop CQ bindings that pointed at this relation; shift indices for the rest.
    setCqs(qs => qs.map(q => ({
      ...q,
      bindings: q.bindings
        .filter(b => !(b.target === 'relation' && b.index === rIdx))
        .map(b => b.target === 'relation' && b.index > rIdx ? { ...b, index: b.index - 1 } : b),
    })).filter(q => q.bindings.length > 0))
  }

  function deleteCq(cIdx: number) {
    setCqs(qs => qs.filter((_, i) => i !== cIdx))
    setCqErrors(prev => {
      const next = { ...prev }; delete next[cIdx]; return next
    })
  }

  function updateCqText(cIdx: number, text: string) {
    setCqs(qs => qs.map((q, i) => i === cIdx ? { ...q, question_text: text } : q))
  }

  function draftLabel(idx: number): string {
    const d = drafts[idx]
    if (!d) return `#${idx + 1}`
    const primary = d.elements['COMMON_NAME']?.value
      || d.elements['TITLE']?.value
      || d.elements['PLANTING_MATERIAL']?.value
      || d.elements['ITK_NAME']?.value
    return primary || labelFromId(d.l2)
  }

  function draftToCreateBody(d: DraftPractice) {
    // Walk the elements dict and build the create-payload elements
    // array. The backend's L2 element validator will reject missing
    // mandatory fields with a MISSING_MANDATORY 422 — that surfaces
    // as a per-card error and the CM Edits to fill them.
    //
    // 2026-12-27 — special handling for frequency fields (FERTIGATION_
    // INTERVAL / IRRIGATION_INTERVAL / REPEAT_INTERVAL): the backend
    // reads frequency_days off the top-level body (not elements), so
    // we extract any *_INTERVAL value from the elements dict and set
    // it on both frequency_days AND the element row (the save path
    // double-books it for save-time consistency).
    const elements: { element_type: string; value?: string; cosh_ref?: string; unit_cosh_id?: string }[] = []
    let frequency_days: number | null = null
    for (const [name, ev] of Object.entries(d.elements || {})) {
      if (!ev) continue
      if (ev.cosh_ref) {
        elements.push({ element_type: name, cosh_ref: ev.cosh_ref })
      } else if (ev.value) {
        elements.push({ element_type: name, value: ev.value })
        if (name.endsWith('_INTERVAL')) {
          const n = parseInt(ev.value, 10)
          if (!Number.isNaN(n)) frequency_days = n
        }
      } else if (ev.hint) {
        // 2026-12-28 — cascade-field hints (FORMULATION, AI_CONCENTRATION,
        // BRAND_NAME, MANUFACTURER) go through as value strings; backend's
        // _resolve_cascade_hints (l2_element_validator.py) swaps them to
        // cosh_refs via matchOption before validation. If the backend can't
        // resolve (0 or 2+ matches), validation returns MISSING_MANDATORY
        // and the CM Edits the draft to pick manually from the cascade.
        elements.push({ element_type: name, value: ev.hint })
      }
    }
    return {
      l0_type: d.l0,
      l1_type: d.l1,
      l2_type: d.l2,
      display_order: 0,
      is_special_input: false,
      is_brand_locked: false,
      frequency_days,
      elements,
    }
  }

  function draftToPrefillElementValues(d: DraftPractice): Record<string, string> {
    // Flatten the elements dict into the modal's elementValues shape
    // ({FIELD_NAME: cosh_ref | value}). Hints are NOT pre-filled
    // (modal's dropdown shows blank; CM picks from live cascade —
    // see draftToPrefillElementHints for the ✨ chip displayed next
    // to the blank dropdown).
    const ev: Record<string, string> = {}
    for (const [name, elem] of Object.entries(d.elements || {})) {
      if (!elem) continue
      if (elem.cosh_ref) ev[name] = elem.cosh_ref
      else if (elem.value) ev[name] = elem.value
    }
    return ev
  }

  function draftToPrefillElementHints(d: DraftPractice): Record<string, string> {
    // Collect hints for every element where Claude extracted a raw
    // string but couldn't resolve to a cosh_ref / value (cascade
    // fields; cosh_core fields where semantic match failed). Modal
    // shows these next to the blank dropdown so CM knows what the
    // AI saw.
    const hints: Record<string, string> = {}
    for (const [name, elem] of Object.entries(d.elements || {})) {
      if (!elem) continue
      if (elem.hint) hints[name] = elem.hint
    }
    return hints
  }

  function draftFrequencyDays(d: DraftPractice): number | null {
    for (const [name, elem] of Object.entries(d.elements || {})) {
      if (!name.endsWith('_INTERVAL') || !elem) continue
      if (elem.value) {
        const n = parseInt(elem.value, 10)
        if (!Number.isNaN(n)) return n
      }
    }
    return null
  }

  async function saveAll() {
    // v3 four-wave orchestration:
    //   wave 1 — practices   (sequential — preserves display_order + collects practice_id per draft index)
    //   wave 2 — relations   (depends on wave 1; builds parts[][][]  from mapped practice_ids)
    //   wave 3 — CQs         (independent create — collects question_id per CQ index)
    //   wave 4 — bindings    (depends on waves 1 + 2 + 3)
    //
    // Any wave can partially fail; subsequent waves skip steps that
    // reference the failed parent. CM retries via per-card error chip.

    const practiceEP = practiceEndpoints(pipe).create(timelineId)
    const relationEP = relationEndpoints(pipe).create(timelineId)
    const cqEP = cqEndpoints(pipe).create(timelineId)

    setSavingAll(true)
    setSaveErrors({}); setRelationErrors({}); setCqErrors({})

    // Wave 1 — practices. Seed the id-map with anything already saved
    // via individual Edit→Save (so wave 2 can still build the relation
    // for a fully-individual save workflow).
    const practiceErrors: Record<number, string> = {}
    const draftIdxToPracticeId: Record<number, string> = { ...savedPracticeIds }
    const newlySavedPractices = new Set(savedIndices)
    for (let i = 0; i < drafts.length; i++) {
      if (newlySavedPractices.has(i)) continue
      try {
        const { data } = await api.post<{ id: string }>(practiceEP, draftToCreateBody(drafts[i]))
        newlySavedPractices.add(i)
        if (data?.id) draftIdxToPracticeId[i] = data.id
      } catch (err: unknown) {
        const e = err as { response?: { data?: { detail?: { message?: string } | string } } }
        const d = e?.response?.data?.detail
        practiceErrors[i] = (typeof d === 'string' ? d : d?.message) || 'Save failed'
      }
    }
    setSavedIndices(newlySavedPractices)
    setSavedPracticeIds(draftIdxToPracticeId)
    setSaveErrors(practiceErrors)

    // Wave 2 — relations (only if all referenced practices saved)
    const relErrors: Record<number, string> = {}
    const relIdxToRelationId: Record<number, string> = {}
    const newlySavedRels = new Set(savedRelations)
    for (let r = 0; r < relations.length; r++) {
      if (newlySavedRels.has(r)) continue
      const rel = relations[r]
      const practiceIds = rel.practice_indices.map(i => draftIdxToPracticeId[i])
      if (practiceIds.some(pid => !pid)) {
        relErrors[r] = 'A referenced practice did not save'
        continue
      }
      const parts = rel.relation_type === 'AND'
        ? [[practiceIds]]                      // AND of N: [[[p1, p2, …, pN]]]
        : [practiceIds.map(pid => [pid])]      // OR of N:  [[[p1], [p2], …, [pN]]]
      try {
        const { data } = await api.post<{ id: string }>(relationEP, {
          relation_type: rel.relation_type,
          expression: rel.expression || null,
          parts,
        })
        newlySavedRels.add(r)
        if (data?.id) relIdxToRelationId[r] = data.id
      } catch (err: unknown) {
        const e = err as { response?: { data?: { detail?: { message?: string } | string } } }
        const d = e?.response?.data?.detail
        relErrors[r] = (typeof d === 'string' ? d : d?.message) || 'Relation save failed'
      }
    }
    setSavedRelations(newlySavedRels)
    setRelationErrors(relErrors)

    // Wave 3 — CQ questions (independent)
    const cqErr: Record<number, string> = {}
    const cqIdxToId: Record<number, string> = {}
    const newlySavedCqs = new Set(savedCqs)
    for (let c = 0; c < cqs.length; c++) {
      if (newlySavedCqs.has(c)) continue
      const q = cqs[c]
      try {
        const { data } = await api.post<{ id: string }>(cqEP, {
          question_text: q.question_text,
          display_order: c,
        })
        newlySavedCqs.add(c)
        if (data?.id) cqIdxToId[c] = data.id
      } catch (err: unknown) {
        const e = err as { response?: { data?: { detail?: { message?: string } | string } } }
        const d = e?.response?.data?.detail
        cqErr[c] = (typeof d === 'string' ? d : d?.message) || 'Question save failed'
      }
    }
    setSavedCqs(newlySavedCqs)

    // Wave 4 — CQ bindings (depends on practice/relation ids from waves 1-2)
    for (let c = 0; c < cqs.length; c++) {
      const questionId = cqIdxToId[c]
      if (!questionId) continue  // CQ itself failed
      const q = cqs[c]
      for (const b of q.bindings) {
        if (b.target === 'practice') {
          const pid = draftIdxToPracticeId[b.index]
          if (!pid) {
            cqErr[c] = cqErr[c] || 'A referenced practice did not save'
            continue
          }
          try {
            await api.post(cqEndpoints(pipe).bindPractice(pid), {
              practice_id: pid, question_id: questionId, answer: b.answer,
            })
          } catch (err: unknown) {
            const e = err as { response?: { data?: { detail?: { message?: string } | string } } }
            const d = e?.response?.data?.detail
            cqErr[c] = (typeof d === 'string' ? d : d?.message) || 'Binding failed'
          }
        } else {
          const rid = relIdxToRelationId[b.index]
          if (!rid) {
            cqErr[c] = cqErr[c] || 'A referenced relation did not save'
            continue
          }
          try {
            // Backend route accepts PracticeConditionalCreate; practice_id
            // is ignored for the relation endpoint (resource in URL).
            await api.post(cqEndpoints(pipe).bindRelation(rid), {
              practice_id: 'ignored', question_id: questionId, answer: b.answer,
            })
          } catch (err: unknown) {
            const e = err as { response?: { data?: { detail?: { message?: string } | string } } }
            const d = e?.response?.data?.detail
            cqErr[c] = (typeof d === 'string' ? d : d?.message) || 'Binding failed'
          }
        }
      }
    }
    setCqErrors(cqErr)
    setSavingAll(false)

    const allPracticesSaved = newlySavedPractices.size === drafts.length
    const noPracticeErr = Object.keys(practiceErrors).length === 0
    const noRelErr = Object.keys(relErrors).length === 0
    const noCqErr = Object.keys(cqErr).length === 0
    if (allPracticesSaved && noPracticeErr && noRelErr && noCqErr) {
      setDrafts([]); setUnparsed([]); setSkipped([]); setRelations([]); setCqs([]); setUnparsedStructures([]); setDescription('')
      setExpanded(false)
    }
    onSaveComplete()
  }

  if (!expanded && drafts.length === 0) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="w-full text-left text-xs font-medium text-indigo-600 py-2 px-3 rounded-lg border border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50 transition-colors mt-2">
        <span aria-hidden className="mr-1">✨</span>
        Add more practices from a description
      </button>
    )
  }

  const unsavedCount = drafts.length - savedIndices.size
  const unsavedRelations = relations.length - savedRelations.size
  const unsavedCqs = cqs.length - savedCqs.size

  // Per-draft-index — which relations / CQs attach, for inline badge render
  function relationsForDraft(idx: number): { rIdx: number; rel: DraftRelation }[] {
    return relations
      .map((rel, rIdx) => ({ rIdx, rel }))
      .filter(x => x.rel.practice_indices.includes(idx))
  }
  function cqsForDraft(idx: number): { cIdx: number; cq: DraftConditionalQuestion; answer: 'YES' | 'NO' }[] {
    const out: { cIdx: number; cq: DraftConditionalQuestion; answer: 'YES' | 'NO' }[] = []
    cqs.forEach((cq, cIdx) => {
      for (const b of cq.bindings) {
        if (b.target === 'practice' && b.index === idx) out.push({ cIdx, cq, answer: b.answer })
      }
    })
    return out
  }
  return (
    <div className="mt-2 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <label className="text-sm font-medium text-slate-700 flex items-center gap-1.5">
          <span aria-hidden>✨</span>
          Describe the practices for this timeline
        </label>
        {drafts.length === 0 && (
          <button type="button" onClick={() => setExpanded(false)}
            className="text-xs text-slate-400 hover:text-slate-600">
            Collapse
          </button>
        )}
      </div>
      <textarea
        value={description}
        onChange={e => setDescription(e.target.value)}
        placeholder="e.g. In the first two weeks after sowing, apply DAP 2 kg per acre once every 2 days via fertigation. Also spray chlorantraniliprole 0.5 ml/L if aphids appear on new shoots, repeat after 10 days. Check for fruit borer every 3 days."
        rows={4}
        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-y bg-white"
      />
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] text-slate-500">
          {busy
            ? 'Understanding your paragraph…'
            : drafts.length > 0
              ? 'Review the drafts below, then Save all.'
              : 'The parser drafts practices below; you review before saving.'}
        </p>
        <button type="button"
          onClick={handleDraft}
          disabled={busy || !description.trim()}
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed">
          {busy ? 'Drafting…' : (drafts.length > 0 ? 'Re-draft' : 'Draft practices')}
        </button>
      </div>
      {error && <p className="text-[11px] text-rose-700">{error}</p>}

      {/* Draft cards */}
      {drafts.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-indigo-100">
          {drafts.map((d, idx) => {
            const isSaved = savedIndices.has(idx)
            const err = saveErrors[idx]
            // Build the compact field summary (first N non-null headline fields;
            // cap at CARD_SUMMARY_MAX to keep card compact but still show NPK triples)
            const chips: { label: string; display: string }[] = []
            for (const fieldName of CARD_SUMMARY_FIELDS) {
              if (chips.length >= CARD_SUMMARY_MAX) break
              const ev = d.elements[fieldName]
              const disp = elementDisplay(ev)
              if (disp) chips.push({ label: labelFromId(fieldName), display: disp })
            }
            const instructions = d.elements['INSTRUCTIONS']?.value
            const inRels = relationsForDraft(idx)
            const inCqs = cqsForDraft(idx)
            return (
              <div key={idx}
                className={`rounded-lg border p-2.5 text-xs ${
                  isSaved ? 'border-emerald-200 bg-emerald-50/60'
                    : err ? 'border-rose-200 bg-rose-50/40'
                      : 'border-slate-200 bg-white'
                }`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium text-[10px]">
                        {labelFromId(d.l2)}
                      </span>
                      {isSaved && (
                        <span className="text-[10px] font-semibold text-emerald-700">✓ Saved</span>
                      )}
                      {inRels.map(({ rIdx, rel }) => {
                        const partners = rel.practice_indices
                          .filter(i => i !== idx)
                          .map(i => draftLabel(i))
                          .join(' + ')
                        return (
                          <span key={`r${rIdx}`}
                            className="text-[10px] font-medium text-violet-700 bg-violet-50 border border-violet-200 rounded px-1.5 py-0.5">
                            ↳ {rel.relation_type} with {partners}
                          </span>
                        )
                      })}
                      {inCqs.map(({ cIdx, cq, answer }) => (
                        <span key={`q${cIdx}`}
                          className="text-[10px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                          ↳ If {answer}: &ldquo;{cq.question_text}&rdquo;
                        </span>
                      ))}
                    </div>
                    <div className="mt-1 text-slate-700 flex flex-wrap gap-x-3 gap-y-0.5">
                      {chips.map((c, i) => (
                        <span key={i}>
                          <span className="text-slate-400">{c.label}:</span>{' '}
                          <span className="font-medium">{c.display}</span>
                        </span>
                      ))}
                      {chips.length === 0 && (
                        <span className="text-slate-400 italic">(No structured fields extracted)</span>
                      )}
                    </div>
                    {instructions && (
                      <p className="mt-1 text-slate-500 italic text-[11px]">{instructions}</p>
                    )}
                    {d.confidence_note && (
                      <p className="mt-1 text-[10px] text-amber-700">⚑ {d.confidence_note}</p>
                    )}
                    {d.label_claim_flag && (
                      <div className="mt-1.5 rounded border border-amber-300 bg-amber-50 p-2">
                        <p className="text-[10px] text-amber-900 leading-relaxed">
                          <span aria-hidden className="mr-1">⚠</span>
                          {d.label_claim_flag.message}
                        </p>
                      </div>
                    )}
                    {err && (
                      <p className="mt-1 text-[10px] text-rose-700">⚠ {err}</p>
                    )}
                  </div>
                  {!isSaved && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button type="button" onClick={() => setEditingIdx(idx)}
                        disabled={savingAll}
                        className="text-indigo-600 hover:text-indigo-800 text-[10px] font-semibold px-1.5 py-0.5 border border-indigo-200 rounded disabled:opacity-40"
                        aria-label="Edit draft">
                        Edit
                      </button>
                      <button type="button" onClick={() => deleteDraft(idx)}
                        disabled={savingAll}
                        className="text-slate-400 hover:text-rose-600 text-sm font-bold px-1 disabled:opacity-40"
                        aria-label="Delete draft">
                        ×
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Skipped duplicates — segments that already exist as practices in
          this timeline. Rendered differently from unparsed so CM sees
          the AI consciously chose NOT to redraft these. */}
      {skipped.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-indigo-100">
          <p className="text-[10px] font-semibold text-emerald-700 uppercase tracking-wide">Already in this timeline — not drafted again:</p>
          {skipped.map((s, i) => (
            <div key={i} className="rounded border border-emerald-200 bg-emerald-50/40 p-2 text-[11px]">
              <p className="text-slate-700 italic">&ldquo;{s.text}&rdquo;</p>
              <p className="text-emerald-700 mt-0.5">↳ matches: <span className="font-mono">{s.existing_summary}</span></p>
              {s.reason && <p className="text-slate-400 mt-0.5">{s.reason}</p>}
            </div>
          ))}
        </div>
      )}

      {/* Unparsed segments */}
      {unparsed.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-indigo-100">
          <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">Not drafted — add manually if needed:</p>
          {unparsed.map((u, i) => (
            <div key={i} className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px]">
              <p className="text-slate-700 italic">&ldquo;{u.text}&rdquo;</p>
              <p className="text-slate-400 mt-0.5">{u.reason}</p>
            </div>
          ))}
        </div>
      )}

      {/* v3 — proposed Relations + CQs preview */}
      {(relations.length > 0 || cqs.length > 0) && (
        <div className="space-y-1.5 pt-2 border-t border-indigo-100">
          <p className="text-[10px] font-semibold text-violet-700 uppercase tracking-wide">
            Relations &amp; Conditional Questions proposed:
          </p>
          {relations.map((rel, rIdx) => {
            const partLabels = rel.practice_indices.map(i => draftLabel(i))
            const joiner = rel.relation_type === 'AND' ? ' + ' : ' or '
            const err = relationErrors[rIdx]
            const saved = savedRelations.has(rIdx)
            return (
              <div key={`rel-${rIdx}`}
                className={`rounded border p-2 text-[11px] flex items-start justify-between gap-2 ${
                  saved ? 'border-emerald-200 bg-emerald-50/60'
                    : err ? 'border-rose-200 bg-rose-50/40'
                      : 'border-violet-200 bg-violet-50/40'
                }`}>
                <div className="min-w-0">
                  <span className="font-semibold text-violet-800 mr-1">{rel.relation_type}:</span>
                  <span className="text-slate-700">{partLabels.join(joiner)}</span>
                  {rel.expression && (
                    <p className="text-[10px] text-slate-400 italic mt-0.5">&ldquo;{rel.expression}&rdquo;</p>
                  )}
                  {err && <p className="text-[10px] text-rose-700 mt-0.5">⚠ {err}</p>}
                  {saved && <p className="text-[10px] text-emerald-700 mt-0.5">✓ Saved</p>}
                </div>
                {!saved && (
                  <button type="button" onClick={() => deleteRelation(rIdx)}
                    disabled={savingAll}
                    className="shrink-0 text-slate-400 hover:text-rose-600 text-sm font-bold px-1 disabled:opacity-40"
                    aria-label="Delete relation">×</button>
                )}
              </div>
            )
          })}
          {cqs.map((cq, cIdx) => {
            const err = cqErrors[cIdx]
            const saved = savedCqs.has(cIdx)
            return (
              <div key={`cq-${cIdx}`}
                className={`rounded border p-2 text-[11px] ${
                  saved ? 'border-emerald-200 bg-emerald-50/60'
                    : err ? 'border-rose-200 bg-rose-50/40'
                      : 'border-amber-200 bg-amber-50/40'
                }`}>
                <div className="flex items-start justify-between gap-2">
                  <input
                    type="text"
                    value={cq.question_text}
                    onChange={e => updateCqText(cIdx, e.target.value)}
                    disabled={savingAll || saved}
                    className="flex-1 min-w-0 bg-transparent border-0 border-b border-amber-300 focus:outline-none focus:border-amber-600 text-amber-900 font-medium px-0.5 py-0.5 text-[11px] disabled:opacity-60"
                  />
                  {!saved && (
                    <button type="button" onClick={() => deleteCq(cIdx)}
                      disabled={savingAll}
                      className="shrink-0 text-slate-400 hover:text-rose-600 text-sm font-bold px-1 disabled:opacity-40"
                      aria-label="Delete question">×</button>
                  )}
                </div>
                <div className="mt-1 space-y-0.5">
                  {cq.bindings.map((b, bIdx) => {
                    const label = b.target === 'practice'
                      ? draftLabel(b.index)
                      : (() => {
                        const rel = relations[b.index]
                        if (!rel) return `Relation #${b.index + 1}`
                        return `${rel.relation_type} group`
                      })()
                    return (
                      <p key={bIdx} className="text-[10px] text-slate-600">
                        <span className="font-semibold text-amber-700">{b.answer}:</span>{' '}
                        {label}
                      </p>
                    )
                  })}
                </div>
                {err && <p className="text-[10px] text-rose-700 mt-0.5">⚠ {err}</p>}
                {saved && <p className="text-[10px] text-emerald-700 mt-0.5">✓ Saved</p>}
              </div>
            )
          })}
        </div>
      )}

      {/* v3 — unparsed structures (relations/CQs Claude emitted but orchestrator rejected) */}
      {unparsedStructures.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-indigo-100">
          <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
            Structures not applied — add manually if needed:
          </p>
          {unparsedStructures.map((u, i) => (
            <div key={i} className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px]">
              <p className="text-slate-700">
                <span className="font-semibold uppercase text-[10px] mr-1">{u.kind === 'relation' ? 'Relation' : 'Question'}:</span>
                {u.detail}
              </p>
              <p className="text-slate-400 mt-0.5">{u.reason}</p>
            </div>
          ))}
        </div>
      )}

      {drafts.length > 0 && (
        <div className="pt-2 border-t border-indigo-100 flex justify-end">
          <button type="button"
            onClick={saveAll}
            disabled={savingAll || (unsavedCount === 0 && unsavedRelations === 0 && unsavedCqs === 0)}
            className="px-4 py-2 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40">
            {savingAll ? 'Saving…'
              : (unsavedCount === 0 && unsavedRelations === 0 && unsavedCqs === 0) ? 'All saved'
                : (() => {
                  const bits: string[] = []
                  if (unsavedCount > 0) bits.push(`${unsavedCount} practice${unsavedCount === 1 ? '' : 's'}`)
                  if (unsavedRelations > 0) bits.push(`${unsavedRelations} relation${unsavedRelations === 1 ? '' : 's'}`)
                  if (unsavedCqs > 0) bits.push(`${unsavedCqs} question${unsavedCqs === 1 ? '' : 's'}`)
                  return `Save ${bits.join(' · ')}`
                })()}
          </button>
        </div>
      )}

      {/* Edit-a-draft modal */}
      {editingIdx !== null && drafts[editingIdx] && (() => {
        const d = drafts[editingIdx]
        return (
          <PracticeFormModal
            open={true}
            mode="create"
            timelineId={timelineId}
            cropCoshId={cropCoshId || ''}
            pipe={pipe}
            prefill={{
              l0: d.l0,
              l1: d.l1,
              l2: d.l2,
              elementValues: draftToPrefillElementValues(d),
              elementHints: draftToPrefillElementHints(d),
              frequency_days: draftFrequencyDays(d),
            }}
            onClose={() => setEditingIdx(null)}
            onSaved={(createdId) => {
              const idx = editingIdx
              setEditingIdx(null)
              if (idx !== null) {
                setSavedIndices(prev => new Set(prev).add(idx))
                if (createdId) {
                  setSavedPracticeIds(prev => ({ ...prev, [idx]: createdId }))
                }
              }
              onSaveComplete()
            }}
          />
        )
      })()}
    </div>
  )
}

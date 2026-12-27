'use client'
import { useEffect, useState, FormEvent } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import api from '@/lib/api'
import { extractErrorMessage } from '@/lib/errors'
import { canPublishAdvisory, getClient, getUser } from '@/lib/auth'
import { PracticeFormModal, type ExistingPractice } from '@/components/advisory-authoring/PracticeFormModal'
import { TimelineDraftPanel } from '@/components/advisory-authoring/TimelineDraftPanel'
import {
  AddFromLabelClaimModal, AddFromAdvisoryLibraryModal,
} from '@/components/advisory-authoring/InTimelineLibraryModals'
import { RelationsSection } from '@/components/advisory-authoring/RelationsSection'
import { CQsSection } from '@/components/advisory-authoring/CQsSection'
import { useReadOnlyGuard } from '@/components/advisory-authoring/ReadOnlyGuard'
import {
  ReadOnlyBanner, VersionHistorySection, type LineageRow,
} from '@/components/advisory-authoring/LineageSection'
import { practiceShortLabel } from '@/lib/practice-label'
import PracticeBrandsModal from '@/components/PracticeBrandsModal'

// v1.10 — Brands button gate.
const BRANDS_BUTTON_L1_TYPES = new Set(['PESTICIDE', 'FERTILIZER', 'SPECIAL_INPUT'])

interface SP {
  id: string
  specific_problem_cosh_id: string
  client_id: string
  crop_cosh_id: string | null
  // Resolved by backend from Cosh's crop_area_plant_wise Connect.
  // Drives the Import-from-PG filter — only same-measure CA-PGs are
  // offered as import sources.
  crop_measure: 'AREA_WISE' | 'PLANT_WISE' | null
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE'
  version: number
}

interface ImportablePG {
  id: string
  problem_group_cosh_id: string
  problem_group_name_en: string
  area_or_plant: 'AREA_WISE' | 'PLANT_WISE' | null
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE'
  version: number
  timeline_count: number
}

interface PracticeElement {
  element_type: string
  label: string
  cosh_ref: string | null
  value: string | null
  unit_cosh_id: string | null
  display_value: string | null
  display_order: number
}

interface Practice {
  id: string
  l0_type: 'INPUT' | 'NON_INPUT' | 'INSTRUCTION' | 'MEDIA'
  l1_type: string | null
  l2_type: string | null
  display_order: number
  is_special_input: boolean
  is_brand_locked?: boolean
  brand_image_url?: string | null
  frequency_days?: number | null
  relation_id?: string | null
  elements?: PracticeElement[]
}

interface Timeline {
  id: string
  name: string
  from_type: string
  from_value: number
  to_value: number
  status?: 'ACTIVE' | 'INACTIVE'
  practices: Practice[]
}

interface SpProblem {
  cosh_id: string
  name_en: string
}

interface PublishReadiness {
  ready: boolean
  status: string
  version: number
  blocker_code?: string
  missing?: { code: string; message: string }[]
}

const STATUS_COLOUR: Record<string, string> = {
  DRAFT: 'bg-amber-100 text-amber-700',
  ACTIVE: 'bg-green-100 text-green-700',
  INACTIVE: 'bg-slate-100 text-slate-500',
}
const L0_COLOUR: Record<string, string> = {
  INPUT: 'bg-blue-100 text-blue-700',
  NON_INPUT: 'bg-purple-100 text-purple-700',
  INSTRUCTION: 'bg-amber-100 text-amber-700',
  MEDIA: 'bg-pink-100 text-pink-700',
}

export default function SpDetailPage() {
  const { recId } = useParams<{ recId: string }>()
  const router = useRouter()
  const client = getClient()
  const clientId = client?.id
  const colour = client?.primary_colour || '#1A5C2A'
  const canPublish = canPublishAdvisory(getUser())

  const [sp, setSp] = useState<SP | null>(null)
  const [problemName, setProblemName] = useState('')
  const [cropName, setCropName] = useState('')
  const [timelines, setTimelines] = useState<Timeline[]>([])
  const [practiceMap, setPracticeMap] = useState<Record<string, Practice[]>>({})
  // Per-practice Label Claim relevance chip ("PEST" | "CROP").
  // Live-derived from CIBRC Label Claim library; omit → no chip.
  // User call 2026-12-08.
  const [labelClaimChips, setLabelClaimChips] = useState<Record<string, 'PEST' | 'CROP' | 'CROP_GROUP'>>({})

  // Per-practice brand-source chip (Phase 5 Chunk D + Phase 2 Chunks H/2b).
  // Lives alongside label-claim chips. Values:
  //   - OWN_BRAND         — brand's manufacturer in Client's linked
  //                         Cosh manufacturers.
  //   - RECOMMENDED_BRAND — brand in Client's Recommended set,
  //                         manufacturer NOT linked.
  //   - STALE_BRAND       — brand attached but neither Own nor
  //                         Recommended. Informational.
  //   - PICK_BRAND        — INPUT practice with NO brand but matcher
  //                         has candidates. Clickable — opens a
  //                         per-practice resolver modal.
  const [ownBrandChips, setOwnBrandChips] = useState<Record<string, 'OWN_BRAND' | 'RECOMMENDED_BRAND' | 'STALE_BRAND' | 'PICK_BRAND'>>({})
  // Candidate count per PICK_BRAND practice — shown in chip tooltip.
  const [pickBrandCandidates, setPickBrandCandidates] = useState<Record<string, number>>({})
  // When SE clicks a PICK_BRAND chip, fetch candidates and open the
  // per-practice resolver modal. Phase 2b inline-resolve flow.
  const [resolveBrandPractice, setResolveBrandPractice] = useState<{
    practice_id: string
    options: Array<{ brand_cosh_id: string; brand_name: string; manufacturer_cosh_id: string; manufacturer_name: string | null; source?: string }>
    common_name: string | null
    ai_concentration: string | null
    formulation_type: string | null
    timeline: string | null
  } | null>(null)
  const [resolveBrandLoading, setResolveBrandLoading] = useState(false)
  const [resolveBrandError, setResolveBrandError] = useState<string | null>(null)
  // Phase 5 Chunk C follow-up (2026-12-09) — Client-scoped Brand
  // Image library fallback URL per OWN_BRAND practice. Keyed by
  // practice_id. Priority stack enforced at render: Practice.
  // brand_image_url (per-practice override) → libraryImage (library
  // default) → nothing. Powers the SP editor's BrandImagePanel so
  // the SE sees the effective image, not blank, when the library
  // has one and the practice has no override.
  const [libraryImages, setLibraryImages] = useState<Record<string, string>>({})

  // IPM sequence rank for a composed Practice. Lower = more
  // conservative/preventive, higher = more chemistry. Drives the
  // display-time sort inside each Timeline (user call 2026-12-08):
  //   1 General Instructions · 2 Non-Input (ITKs)
  //   3 Fertilizers/Manures  · 4 Insect Traps
  //   5 Biocontrol Agents    · 6 Microbial Pesticides
  //   7 Botanical Pesticides · 8 Other Pesticides
  //   9 Chemical Pesticides / Herbicides
  function practiceSequenceRank(p: Practice): number {
    if (p.l0_type === 'INSTRUCTION') return 1
    if (p.l0_type === 'NON_INPUT') return 2
    const l2 = p.l2_type || ''
    if (['CHEMICAL_FERTILIZER_PRODUCTS', 'BIOFERTILIZERS', 'MANURES'].includes(l2)) return 3
    if (l2 === 'INSECT_TRAPS') return 4
    if (l2 === 'INSECT_BIOCONTROL_AGENTS') return 5
    if (l2 === 'MICROBIAL_PESTICIDES') return 6
    if (l2 === 'BOTANICAL_PESTICIDES') return 7
    if (l2 === 'OTHER_PESTICIDES') return 8
    if (l2 === 'CHEMICAL_PESTICIDES' || l2 === 'CHEMICAL_HERBICIDES') return 9
    return 50
  }
  const [readiness, setReadiness] = useState<PublishReadiness | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [expandedPractice, setExpandedPractice] = useState<string | null>(null)
  const [brandsPracticeId, setBrandsPracticeId] = useState<string | null>(null)
  // Move-practice popover (Phase 3 Slice 6, 2026-12-04). Open per
  // practice; null = no popover showing. Click the Move button on a
  // row to open it; picking a target timeline (or clicking outside)
  // closes it.
  const [movePracticeId, setMovePracticeId] = useState<string | null>(null)

  // Add timeline
  const [showAddTL, setShowAddTL] = useState(false)
  const [addingTL, setAddingTL] = useState(false)
  const [tlError, setTlError] = useState('')
  const [tlForm, setTlForm] = useState({ name: '', from_value: '0', to_value: '7' })

  // Edit timeline (Phase 4 of CA-portal parity, 2026-05-17). SP
  // Reference Type is fixed to DAYS_AFTER_DETECTION — locked.
  const [showEditTL, setShowEditTL] = useState<Timeline | null>(null)
  const [editingTL, setEditingTL] = useState(false)
  const [editTLError, setEditTLError] = useState('')
  const [editTLForm, setEditTLForm] = useState({
    name: '', from_value: '0', to_value: '7', status: 'ACTIVE',
  })

  // Practice authoring goes through <PracticeFormModal> — same
  // component the SA-portal + CA-CCA + CA-PG editors use. mode
  // flips by editingPractice.
  const [showAddPractice, setShowAddPractice] = useState<string | null>(null)
  // 2026-12-11 — "+ Add Practice" 3-option menu (Manual + CHA
  // Library + Label Claim). Package Library omitted by design:
  // Package Library is crop-scoped CCA content, mismatched with
  // CHA's problem-scoped authoring. The CHA Library (`/advisory-
  // library/{crop}` payload) is the right library here — modal
  // filters to the SpRec's problem name client-side.
  const [addMenuFor, setAddMenuFor] = useState<string | null>(null)
  const [showChaLibFor, setShowChaLibFor] = useState<string | null>(null)
  const [showLcFor, setShowLcFor] = useState<string | null>(null)
  const [hasChaLibForCrop, setHasChaLibForCrop] = useState<boolean | null>(null)
  const [hasLcForCrop, setHasLcForCrop] = useState<boolean | null>(null)
  // Relations mirror — feeds CQsSection. Same pattern as N1.
  const [relationsByTimeline, setRelationsByTimeline] = useState<Record<string, unknown[]>>({})
  // 2026-12-27 — bump to force RelationsSection + CQsSection to re-fetch
  // after TimelineDraftPanel's Save-all persists relations/CQs.
  const [reloadNonce, setReloadNonce] = useState(0)
  const [editingPractice, setEditingPractice] = useState<{ timelineId: string; practice: Practice } | null>(null)

  // Publish
  const [showPublishConfirm, setShowPublishConfirm] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [pubError, setPubError] = useState('')

  // Lineage (Phase 2, 2026-05-21) — natural key is (client_id,
  // specific_problem_cosh_id, crop_cosh_id). Single-DRAFT invariant
  // enforced server-side. Mirrors the CA-PG versioning UI.
  const [lineage, setLineage] = useState<LineageRow[]>([])
  const [cloning, setCloning] = useState(false)
  const [cloneError, setCloneError] = useState('')
  const [makingEditable, setMakingEditable] = useState<string | null>(null)

  // Import-from-PG (Task G, 2026-05-18). Picker lists this client's
  // CA-PGs whose area_or_plant matches the SP's crop_measure. Backend
  // POST /import-from-pg/{pg_id} either seeds the SP with content or
  // refuses with 409 import_would_overwrite when the SP already has
  // timelines — surfaced as a force-overwrite confirm step.
  const [showImport, setShowImport] = useState(false)
  const [importablePGs, setImportablePGs] = useState<ImportablePG[]>([])
  const [loadingImportablePGs, setLoadingImportablePGs] = useState(false)
  const [importing, setImporting] = useState<string | null>(null)
  const [importError, setImportError] = useState('')
  const [overwriteConfirmPg, setOverwriteConfirmPg] = useState<ImportablePG | null>(null)

  const loadSp = async () => {
    if (!clientId || !recId) return
    try {
      const { data } = await api.get<SP>(`/client/${clientId}/sp-recommendations/${recId}`)
      setSp(data)
    } catch {
      router.replace('/cha/sp/specific-problems')
    }
  }
  const loadTimelines = async () => {
    if (!clientId || !recId) return
    const { data } = await api.get<Timeline[]>(`/client/${clientId}/sp-recommendations/${recId}/timelines`)
    const sorted = data.sort((a, b) => a.from_value - b.from_value)
    setTimelines(sorted)
    const seed: Record<string, Practice[]> = {}
    for (const tl of sorted) {
      if (tl.practices) seed[tl.id] = tl.practices
    }
    setPracticeMap(seed)
    // Fetch Label Claim relevance chips in parallel (non-blocking).
    api.get<{ chips: Record<string, 'PEST' | 'CROP'> }>(
      `/client/${clientId}/sp-recommendations/${recId}/label-claim-chips`,
    ).then(r => setLabelClaimChips(r.data.chips || {}))
      .catch(() => setLabelClaimChips({}))
    // Fetch Own Brand chips + library image URLs in parallel.
    api.get<{
      chips: Record<string, 'OWN_BRAND' | 'RECOMMENDED_BRAND' | 'STALE_BRAND' | 'PICK_BRAND'>
      images: Record<string, string>
      pick_brand_candidates?: Record<string, number>
    }>(
      `/client/${clientId}/sp-recommendations/${recId}/own-brand-chips`,
    ).then(r => {
      setOwnBrandChips(r.data.chips || {})
      setLibraryImages(r.data.images || {})
      setPickBrandCandidates(r.data.pick_brand_candidates || {})
    }).catch(() => {
      setOwnBrandChips({})
      setLibraryImages({})
      setPickBrandCandidates({})
    })
  }

  // Per-timeline practices with elements + server-resolved labels.
  // Polymorphic — same /client/{cid}/timelines/{tl}/practices works
  // for any pipe (CCA / PG / SP / QA).
  const loadPractices = async (tlId: string) => {
    if (!clientId) return
    try {
      const { data } = await api.get<Practice[]>(
        `/client/${clientId}/timelines/${tlId}/practices`,
      )
      setPracticeMap(m => ({ ...m, [tlId]: data.sort((a, b) => a.display_order - b.display_order) }))
    } catch { /* leave existing entry alone */ }
  }
  const loadReadiness = async () => {
    if (!clientId || !recId) return
    try {
      const { data } = await api.get<PublishReadiness>(
        `/client/${clientId}/sp-recommendations/${recId}/publish-readiness`,
      )
      setReadiness(data)
    } catch {
      setReadiness(null)
    }
  }
  const loadLineage = async () => {
    if (!clientId || !recId) return
    try {
      const { data } = await api.get<LineageRow[]>(
        `/client/${clientId}/sp-recommendations/${recId}/lineage`,
      )
      setLineage(data)
    } catch { setLineage([]) }
  }
  const loadFriendlyNames = async () => {
    if (!clientId || !sp) return
    try {
      // SP problem name from the per-crop list
      if (sp.crop_cosh_id) {
        const { data: probs } = await api.get<SpProblem[]>(
          `/client/${clientId}/cha-sp/specific-problems?crop_cosh_id=${encodeURIComponent(sp.crop_cosh_id)}`,
        )
        const match = probs.find(p => p.cosh_id === sp.specific_problem_cosh_id)
        if (match) setProblemName(match.name_en)
        // Crop friendly name from the eligible-crops list
        const { data: crops } = await api.get<{ crop_cosh_id: string; name_en: string }[]>(
          `/client/${clientId}/cha-sp/eligible-crops`,
        )
        const cropMatch = crops.find(c => c.crop_cosh_id === sp.crop_cosh_id)
        if (cropMatch) setCropName(cropMatch.name_en)
      }
    } catch { /* non-fatal */ }
  }

  async function openImport() {
    if (!sp || !clientId) return
    setShowImport(true)
    setImportError('')
    setOverwriteConfirmPg(null)
    setLoadingImportablePGs(true)
    try {
      const { data } = await api.get<ImportablePG[]>(
        `/client/${clientId}/cha/recommendations`,
      )
      // Filter to same crop measure as this SP. If the SP's crop
      // hasn't been classified by Cosh yet (crop_measure null), show
      // nothing — the empty state surfaces a clearer message.
      const filtered = sp.crop_measure
        ? data.filter(pg => pg.area_or_plant === sp.crop_measure)
        : []
      setImportablePGs(filtered)
    } catch {
      setImportablePGs([])
    } finally {
      setLoadingImportablePGs(false)
    }
  }

  async function doImport(pg: ImportablePG, force: boolean) {
    if (!clientId || !recId) return
    setImporting(pg.id); setImportError('')
    try {
      await api.post(
        `/client/${clientId}/sp-recommendations/${recId}/import-from-pg/${pg.id}`
          + (force ? '?force=true' : ''),
      )
      setShowImport(false)
      setOverwriteConfirmPg(null)
      await loadTimelines()
      await loadReadiness()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const code = typeof detail === 'object' ? (detail as { code?: string })?.code : undefined
      const msg = typeof detail === 'string'
        ? detail
        : (detail as { message?: string })?.message || 'Failed to import.'
      if (code === 'import_would_overwrite') {
        // Drop into the confirm step — same modal, different body.
        setOverwriteConfirmPg(pg)
        setImportError('')
      } else {
        setImportError(msg)
      }
    } finally {
      setImporting(null)
    }
  }

  useEffect(() => {
    loadSp(); loadTimelines(); loadReadiness(); loadLineage()
  }, [clientId, recId])

  useEffect(() => { loadFriendlyNames() }, [sp, clientId])

  // 2026-12-11 — content-presence probe for the "+ Add Practice" menu
  // on each Timeline. Show-but-disable with tooltip over hide-when-empty.
  useEffect(() => {
    if (!clientId || !sp?.crop_cosh_id) return
    const crop = sp.crop_cosh_id
    api.get<{ cosh_id: string; name_en: string }[]>(
      `/client/${clientId}/advisory-library/crops`,
    )
      .then(r => setHasChaLibForCrop(r.data.some(c => c.cosh_id === crop)))
      .catch(() => setHasChaLibForCrop(false))
    // Presence probe across ALL chemistries — if the crop has ANY LC
    // claim (insecticide OR fungicide OR future), the modal's own
    // chemistry filter chips let the SE narrow.
    api.get<{ cosh_id: string }[]>(
      `/client/${clientId}/advisory-library/label-claim/crops`,
      { params: { chemistry_class: 'ALL' } },
    )
      .then(r => setHasLcForCrop(r.data.some(c => c.cosh_id === crop)))
      .catch(() => setHasLcForCrop(false))
  }, [clientId, sp?.crop_cosh_id])

  async function handleAddTimeline(e: FormEvent) {
    e.preventDefault()
    setAddingTL(true); setTlError('')
    try {
      await api.post(`/client/${clientId}/sp-recommendations/${recId}/timelines`, {
        name: tlForm.name,
        from_type: 'DAYS_AFTER_DETECTION',
        from_value: parseInt(tlForm.from_value, 10),
        to_value: parseInt(tlForm.to_value, 10),
      })
      setShowAddTL(false)
      setTlForm({ name: '', from_value: '0', to_value: '7' })
      await loadTimelines()
      loadReadiness()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string' ? detail : (detail as { message?: string })?.message
      setTlError(msg || 'Failed to add timeline.')
    } finally { setAddingTL(false) }
  }

  function openEditTimeline(tl: Timeline) {
    setEditTLForm({
      name: tl.name,
      from_value: String(tl.from_value),
      to_value: String(tl.to_value),
      status: tl.status || 'ACTIVE',
    })
    setEditTLError('')
    setShowEditTL(tl)
  }

  async function handleEditTimeline(e: FormEvent) {
    e.preventDefault()
    if (!showEditTL) return
    setEditTLError('')
    const fromVal = parseInt(editTLForm.from_value, 10)
    const toVal = parseInt(editTLForm.to_value, 10)
    if (Number.isNaN(fromVal) || Number.isNaN(toVal)) {
      setEditTLError('FROM and TO must be whole numbers.'); return
    }
    if (fromVal > toVal) {
      setEditTLError('FROM must be ≤ TO (the window cannot run backwards).'); return
    }
    setEditingTL(true)
    try {
      await api.put(
        `/client/${clientId}/sp-recommendations/${recId}/timelines/${showEditTL.id}`,
        {
          name: editTLForm.name,
          from_value: fromVal,
          to_value: toVal,
          status: editTLForm.status,
        },
      )
      // Refetch instead of merging the PUT response — the SP timeline
      // update endpoint has no response_model, so the raw ORM
      // serialization sometimes omits from_value/to_value, and a
      // naive spread leaves the list showing stale days (user flag
      // 2026-12-04: changed TL to 0 → 6 but background still showed
      // "0 to 5 days").
      await loadTimelines()
      setShowEditTL(null)
      loadReadiness()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string' ? detail : (detail as { message?: string })?.message
      setEditTLError(msg || 'Failed to save timeline.')
    } finally { setEditingTL(false) }
  }

  async function deleteTimeline(tl: Timeline) {
    if (!confirm(`Delete timeline "${tl.name}"? All practices in it will also be removed.`)) return
    try {
      await api.delete(`/client/${clientId}/sp-recommendations/${recId}/timelines/${tl.id}`)
      await loadTimelines()
      loadReadiness()
    } catch (err: unknown) {
      alert(extractErrorMessage(err, 'Failed to delete timeline.'))
    }
  }

  // Phase 2b (2026-12-09) — Inline-resolve for brand-less INPUT
  // practices. Fetches brand candidates for the clicked practice and
  // opens the resolver modal (reuses the Phase 2 BrandChoiceResolver
  // defined below, scoped to a single practice).
  async function handlePickBrand(practiceId: string) {
    if (!clientId || !recId) return
    setResolveBrandLoading(true)
    setResolveBrandError(null)
    try {
      const r = await api.get<{
        practice_id: string
        timeline: string | null
        common_name: string | null
        ai_concentration: string | null
        formulation_type: string | null
        options: Array<{ brand_cosh_id: string; brand_name: string; manufacturer_cosh_id: string; manufacturer_name: string | null; source?: string }>
      }>(
        `/client/${clientId}/sp-recommendations/${recId}/practices/${practiceId}/brand-candidates`,
      )
      setResolveBrandPractice({
        practice_id: r.data.practice_id,
        timeline: r.data.timeline,
        common_name: r.data.common_name,
        ai_concentration: r.data.ai_concentration,
        formulation_type: r.data.formulation_type,
        options: r.data.options,
      })
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setResolveBrandError(
        typeof detail === 'string'
          ? detail
          : (detail && typeof detail === 'object' && 'message' in detail)
            ? String((detail as { message: unknown }).message)
            : 'Could not fetch brand candidates.'
      )
    } finally {
      setResolveBrandLoading(false)
    }
  }

  async function commitBrandChoice(brandCoshId: string) {
    if (!clientId || !resolveBrandPractice) return
    setResolveBrandLoading(true)
    try {
      await api.post(
        `/client/${clientId}/brand-list/resolve-choices`,
        { choices: [{ practice_id: resolveBrandPractice.practice_id, brand_cosh_id: brandCoshId }] },
      )
      setResolveBrandPractice(null)
      // Refresh so the new brand + chip show up inline.
      loadTimelines()
      loadReadiness()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setResolveBrandError(
        typeof detail === 'string'
          ? detail
          : (detail && typeof detail === 'object' && 'message' in detail)
            ? String((detail as { message: unknown }).message)
            : 'Could not save brand choice.'
      )
    } finally {
      setResolveBrandLoading(false)
    }
  }

  async function deletePractice(timelineId: string, practiceId: string) {
    if (!confirm('Delete this practice?')) return
    try {
      await api.delete(
        `/client/${clientId}/sp-recommendations/${recId}/timelines/${timelineId}/practices/${practiceId}`,
      )
      await loadTimelines()
    } catch (err: unknown) {
      alert(extractErrorMessage(err, 'Failed to delete practice.'))
    }
  }

  async function movePractice(practiceId: string, targetTimelineId: string, targetName: string) {
    if (!confirm(
      `Move this practice to "${targetName}"?\n\n`
      + `Any OR/AND group membership on this practice will be removed, `
      + `since those group semantics are per-timeline.`
    )) return
    try {
      await api.patch(
        `/client/${clientId}/sp-recommendations/${recId}/practices/${practiceId}/move`,
        { target_timeline_id: targetTimelineId },
      )
      setMovePracticeId(null)
      await loadTimelines()
    } catch (err: unknown) {
      alert(extractErrorMessage(err, 'Failed to move practice.'))
    }
  }

  async function handlePublish() {
    setPublishing(true); setPubError('')
    try {
      await api.post(`/client/${clientId}/sp-recommendations/${recId}/publish`)
      setShowPublishConfirm(false)
      await loadSp()
      await loadReadiness()
      await loadLineage()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string' ? detail : (detail as { message?: string })?.message
      setPubError(msg || 'Failed to publish.')
      await loadReadiness()
    } finally { setPublishing(false) }
  }

  async function handleCloneToDraft() {
    // Single-DRAFT invariant — if a DRAFT already exists in the
    // lineage, the backend returns it (no new row). So no confirm
    // step; the SE just lands on the editable DRAFT.
    setCloning(true); setCloneError('')
    try {
      const { data } = await api.post<SP>(
        `/client/${clientId}/sp-recommendations/${recId}/clone-to-draft`,
      )
      router.push(`/cha/sp/specific-problems/${data.id}`)
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string' ? detail : (detail as { message?: string })?.message
      setCloneError(msg || 'Failed to start a new draft.')
    } finally { setCloning(false) }
  }

  async function handleMakeEditable(srcId: string, srcVersion: number) {
    const existing = lineage.find(r => r.status === 'DRAFT')
    if (existing && existing.id !== srcId) {
      const ok = confirm(
        `A v${existing.version} DRAFT already exists in this lineage. ` +
        `Open it instead of cloning v${srcVersion}?`,
      )
      if (ok) {
        router.push(`/cha/sp/specific-problems/${existing.id}`)
        return
      }
    }
    setMakingEditable(srcId); setCloneError('')
    try {
      const { data } = await api.post<SP>(
        `/client/${clientId}/sp-recommendations/${srcId}/clone-to-draft`,
      )
      router.push(`/cha/sp/specific-problems/${data.id}`)
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string' ? detail : (detail as { message?: string })?.message
      setCloneError(msg || 'Failed to make this version editable.')
    } finally { setMakingEditable(null) }
  }

  // 2026-05-21 Phase 1 — gate every edit action on DRAFT status.
  // Pre-fix, the backend silently wrote mutations to ACTIVE rows
  // (the sp_not_draft helper now 422s them); this hook stops the
  // user before they fill in a form that will fail. Hook lives
  // ABOVE the early-return so Rules of Hooks hold.
  const editorReadOnly = sp ? sp.status !== 'DRAFT' : true
  const { tryEdit, GuardModal } = useReadOnlyGuard({
    isReadOnly: editorReadOnly,
    statusLabel: sp?.status?.toLowerCase() || 'published',
  })

  if (!sp) return (
    <div className="max-w-4xl mx-auto pt-20 text-center text-slate-400">Loading recommendation…</div>
  )

  const totalPractices = timelines.reduce((s, t) => s + t.practices.length, 0)
  const isDraft = sp.status === 'DRAFT'
  const existingLineageDraft = lineage.find(r => r.status === 'DRAFT' && r.id !== sp.id)
  // "+ Start new edit" CTA copy must read the version the new DRAFT
  // will become on publish — max(lineage) + 1. When lineage hasn't
  // loaded yet, fall back to current version + 1.
  const nextVersion = Math.max(sp.version, ...lineage.map(r => r.version)) + 1

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <ReadOnlyBanner
        status={sp.status}
        currentVersion={sp.version}
        nextVersion={nextVersion}
        existingDraft={existingLineageDraft || null}
        continueDraftHref={(draft) => `/cha/sp/specific-problems/${draft.id}`}
        cloning={cloning}
        cloneError={cloneError}
        onCloneToDraft={handleCloneToDraft}
      />
      <VersionHistorySection
        lineage={lineage}
        rowDetailUrl={(row) => `/cha/sp/specific-problems/${row.id}`}
        makingEditable={makingEditable}
        onMakeEditable={handleMakeEditable}
        versionLabel={(row) => {
          if (row.status === 'DRAFT') {
            const otherMax = Math.max(
              0, ...lineage.filter(r => r.id !== row.id).map(r => r.version),
            )
            return `v${otherMax + 1} (draft)`
          }
          return `v${row.version}`
        }}
      />
      <div className="flex items-start gap-4">
        <Link href="/cha/sp/specific-problems" className="mt-1 text-slate-400 hover:text-slate-600">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </Link>
        <div className="flex-1">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-bold text-slate-900">
              {problemName || '(loading…)'}
            </h1>
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${STATUS_COLOUR[sp.status]}`}>
              {sp.status}
            </span>
          </div>
          <p className="text-slate-500 text-sm mt-1">
            {cropName || '(loading crop…)'} · v{sp.version}
          </p>
        </div>
        <div className="shrink-0 flex flex-col items-end gap-2">
          <Link href={`/cha/sp/specific-problems/${recId}/preview`}
            className="text-sm font-medium px-4 py-2 rounded-xl border"
            style={{ borderColor: colour, color: colour }}>
            👁 Preview
          </Link>
          {sp.status === 'DRAFT' && (
            <button onClick={openImport}
              className="text-sm font-medium px-4 py-2 rounded-xl border"
              style={{ borderColor: colour, color: colour }}>
              ↓ Import from PG
            </button>
          )}
          {sp.status === 'DRAFT' && canPublish && (
            <button onClick={() => setShowPublishConfirm(true)}
              disabled={publishing || !readiness?.ready}
              title={!readiness?.ready ? 'Resolve the items below first' : ''}
              className="text-white text-sm font-semibold px-4 py-2.5 rounded-xl disabled:opacity-50"
              style={{ background: colour }}>
              {publishing ? 'Publishing…' : '✓ Publish'}
            </button>
          )}
          {sp.status === 'DRAFT' && !canPublish && (
            <span className="text-xs text-slate-500 italic px-2 py-2.5">
              Publishing requires the Subject Expert role.
            </span>
          )}
        </div>
      </div>

      {sp.status === 'DRAFT' && readiness && (
        readiness.ready ? (
          <div className="bg-green-50 border border-green-100 rounded-2xl p-4 flex items-start gap-3">
            <span className="text-green-600 mt-0.5">✓</span>
            <div className="text-sm">
              <p className="font-medium text-green-800">Ready to publish</p>
              <p className="text-green-700 mt-0.5">
                Click <strong>Publish</strong> to make this v{sp.version + 1}.
              </p>
            </div>
          </div>
        ) : (
          <div className="bg-amber-50 border border-amber-100 rounded-2xl p-4">
            <div className="flex items-start gap-3 mb-3">
              <span className="text-amber-600 mt-0.5">⚠</span>
              <div className="text-sm">
                <p className="font-medium text-amber-800">
                  {readiness.missing?.length === 1
                    ? '1 thing to fix before publishing'
                    : `${readiness.missing?.length || 0} things to fix before publishing`}
                </p>
              </div>
            </div>
            <ul className="space-y-1.5 ml-7 text-sm text-amber-900">
              {(readiness.missing || []).map((m, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="text-amber-500 mt-0.5 text-xs">●</span>
                  <span>{m.message}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      )}

      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-slate-800">
            Timelines <span className="text-slate-400 font-normal text-sm">({timelines.length})</span>
          </h2>
          <button onClick={() => tryEdit(() => setShowAddTL(true))}
            className="text-sm font-medium px-3 py-1.5 rounded-xl border"
            style={{ borderColor: colour, color: colour }}>
            + Add Timeline
          </button>
        </div>

        {timelines.length === 0 ? (
          <div className="bg-white rounded-2xl p-12 text-center border border-dashed border-slate-200">
            <p className="text-slate-400 text-4xl mb-3">📅</p>
            <p className="text-slate-600 font-medium">No timelines yet</p>
            <p className="text-slate-400 text-sm mt-1">
              Add the first timeline (in days after problem detection) to start authoring practices.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {timelines.map(tl => (
              <div key={tl.id} className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
                <button onClick={() => {
                    const next = expanded === tl.id ? null : tl.id
                    setExpanded(next)
                    if (next === tl.id) loadPractices(tl.id)
                  }}
                  className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-slate-50">
                  <div className="text-left">
                    <p className="font-medium text-slate-800">
                      {tl.name}
                      {tl.status === 'INACTIVE' && (
                        <span className="ml-2 text-[10px] uppercase tracking-wide bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded-full">Inactive</span>
                      )}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5 font-mono">
                      Day {tl.from_value} → {tl.to_value} after detection · {(practiceMap[tl.id] || tl.practices).length} practice{(practiceMap[tl.id] || tl.practices).length === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button onClick={e => { e.stopPropagation(); tryEdit(() => openEditTimeline(tl)) }}
                      className="text-slate-300 hover:text-blue-500 p-1.5"
                      title="Edit timeline">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                    </button>
                    <button onClick={e => { e.stopPropagation(); tryEdit(() => deleteTimeline(tl)) }}
                      className="text-slate-300 hover:text-red-400 p-1.5"
                      title="Delete timeline">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                    <span className="text-slate-400 text-sm ml-1">
                      {expanded === tl.id ? '▾' : '▸'}
                    </span>
                  </div>
                </button>

                {expanded === tl.id && (
                  <div className="px-5 pb-4 pt-1 border-t border-slate-50 space-y-2">
                    {!practiceMap[tl.id] ? (
                      <p className="text-xs text-slate-400 py-3">Loading practices…</p>
                    ) : practiceMap[tl.id].length === 0 ? (
                      <p className="text-xs text-slate-400 py-3">No practices yet.</p>
                    ) : (
                      practiceMap[tl.id]
                        .slice()
                        .sort((a, b) =>
                          practiceSequenceRank(a) - practiceSequenceRank(b)
                          || (a.display_order || 0) - (b.display_order || 0)
                        )
                        .map(p => {
                        const isPExpanded = expandedPractice === p.id
                        const hasElements = (p.elements?.length || 0) > 0
                        return (
                          <div key={p.id} className="border-b border-slate-50 last:border-0">
                            <div
                              className="flex items-center gap-3 py-2 cursor-pointer hover:bg-slate-50 -mx-2 px-2 rounded"
                              onClick={() => setExpandedPractice(isPExpanded ? null : p.id)}>
                              <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${L0_COLOUR[p.l0_type] || 'bg-slate-100'}`}>{p.l0_type}</span>
                              <span className="text-sm text-slate-700 flex-1 min-w-0 truncate">
                                {p.l2_type ? practiceShortLabel(p) : <span className="text-slate-400 italic">No sub-type</span>}
                              </span>
                              {ownBrandChips[p.id] === 'OWN_BRAND' && (
                                <span className="text-[10px] bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded font-semibold"
                                  title="Own Brand auto-attached (manufacturer linked to this Client)">
                                  Own Brand
                                </span>
                              )}
                              {ownBrandChips[p.id] === 'RECOMMENDED_BRAND' && (
                                <span className="text-[10px] bg-violet-100 text-violet-800 px-2 py-0.5 rounded font-semibold"
                                  title="Recommended Brand auto-attached (brand in this Client's Recommended list)">
                                  Recommended Brand
                                </span>
                              )}
                              {ownBrandChips[p.id] === 'STALE_BRAND' && (
                                <span className="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded font-semibold"
                                  title="Brand attached but no longer in Own or Recommended Brands. Farmer still sees it — clear or re-add the brand if needed.">
                                  Stale Brand
                                </span>
                              )}
                              {ownBrandChips[p.id] === 'PICK_BRAND' && (
                                <button
                                  onClick={e => {
                                    e.stopPropagation()
                                    handlePickBrand(p.id)
                                  }}
                                  className="text-[10px] bg-sky-100 hover:bg-sky-200 text-sky-800 px-2 py-0.5 rounded font-semibold"
                                  title={`${pickBrandCandidates[p.id] || 0} brand${pickBrandCandidates[p.id] === 1 ? '' : 's'} in your Own or Recommended lists match this molecule. Click to pick one.`}>
                                  Pick a brand ({pickBrandCandidates[p.id] || 0})
                                </button>
                              )}
                              {labelClaimChips[p.id] === 'PEST' && (
                                <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-semibold"
                                  title="CIBRC-approved for this crop + this pest">
                                  Pest Label Claim
                                </span>
                              )}
                              {labelClaimChips[p.id] === 'CROP' && (
                                <span className="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded font-semibold"
                                  title="CIBRC-approved for this crop but for a different pest. SE's judgment extends the claim.">
                                  Crop Label Claim
                                </span>
                              )}
                              {labelClaimChips[p.id] === 'CROP_GROUP' && (
                                <span className="text-[10px] bg-sky-100 text-sky-800 px-2 py-0.5 rounded font-semibold"
                                  title="CIBRC-approved for a related crop in the same family. SE's judgment extends the claim across the crop group.">
                                  CropGroup Label Claim
                                </span>
                              )}
                              {p.is_special_input && <span className="text-xs bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded-full">special</span>}
                              {p.is_brand_locked && <span className="text-xs bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full" title="Locked brand">🔒 locked</span>}
                              <span className="text-[11px] text-slate-400">
                                {hasElements ? `${p.elements!.length} element${p.elements!.length === 1 ? '' : 's'}` : 'no elements'}
                              </span>
                              {p.l0_type === 'INPUT'
                                && p.l1_type
                                && BRANDS_BUTTON_L1_TYPES.has(p.l1_type)
                                && (
                                  <button
                                    onClick={e => { e.stopPropagation(); setBrandsPracticeId(p.id) }}
                                    className="text-xs font-medium text-purple-700 bg-purple-50 border border-purple-200 hover:bg-purple-100 rounded-lg px-2.5 py-1"
                                    title="Show Cosh brands matching this chemistry">
                                    Brands
                                  </button>
                                )}
                              {/* Move-practice-to-another-timeline
                                  button + popover (Phase 3 Slice 6).
                                  Only renders when there IS another
                                  timeline to move to. */}
                              {timelines.length > 1 && (
                                <div className="relative">
                                  <button onClick={e => {
                                    e.stopPropagation()
                                    tryEdit(() => setMovePracticeId(
                                      movePracticeId === p.id ? null : p.id,
                                    ))
                                  }}
                                    className="text-slate-300 hover:text-emerald-600 p-1"
                                    title="Move to another timeline">
                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                                        d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                                    </svg>
                                  </button>
                                  {movePracticeId === p.id && (
                                    <div
                                      onClick={e => e.stopPropagation()}
                                      className="absolute right-0 top-full mt-1 z-20 bg-white border border-slate-200 rounded-lg shadow-lg py-1 min-w-[220px]">
                                      <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-100">
                                        Move to timeline
                                      </div>
                                      {timelines.filter(t => t.id !== tl.id).map(t => (
                                        <button
                                          key={t.id}
                                          onClick={() => movePractice(p.id, t.id, t.name)}
                                          className="w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-emerald-50 hover:text-emerald-700">
                                            {t.name}
                                        </button>
                                      ))}
                                      <button
                                        onClick={() => setMovePracticeId(null)}
                                        className="w-full text-center px-3 py-1 text-xs text-slate-400 hover:text-slate-600 border-t border-slate-100 mt-0.5 pt-1.5">
                                        Cancel
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                              <button onClick={e => {
                                e.stopPropagation()
                                tryEdit(() => {
                                  setEditingPractice({ timelineId: tl.id, practice: p })
                                  setShowAddPractice(tl.id)
                                })
                              }}
                                className="text-slate-300 hover:text-blue-500 p-1" title="Edit practice">
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                </svg>
                              </button>
                              <button onClick={e => { e.stopPropagation(); tryEdit(() => deletePractice(tl.id, p.id)) }}
                                className="text-slate-300 hover:text-red-400 p-1" title="Delete practice">
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                              </button>
                              <svg className={`w-3.5 h-3.5 text-slate-300 transition-transform ${isPExpanded ? 'rotate-180' : ''}`}
                                fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                              </svg>
                            </div>
                            {isPExpanded && (
                              <div className="ml-2 pl-3 border-l-2 border-slate-100 py-2 space-y-1 mb-2">
                                {/* Phase 5 Chunk C+ (2026-12-09) — Brand Image
                                    panel. Only shown for brand-locked INPUT
                                    practices (same gate as the Nov-26 CCA
                                    panel). Library fallback URL from
                                    libraryImages[p.id]. */}
                                {p.is_brand_locked && clientId && (
                                  <BrandImagePanel
                                    clientId={clientId}
                                    timelineId={tl.id}
                                    practice={p}
                                    libraryImageUrl={libraryImages[p.id] || null}
                                    onChanged={updated => {
                                      setPracticeMap(m => ({
                                        ...m,
                                        [tl.id]: (m[tl.id] || []).map(x =>
                                          x.id === updated.id ? { ...x, brand_image_url: updated.brand_image_url } : x
                                        ),
                                      }))
                                    }}
                                  />
                                )}
                                {hasElements ? p.elements!.map(el => (
                                  <div key={el.element_type} className="flex items-baseline gap-2 text-xs">
                                    <span className="text-slate-500 min-w-[140px] shrink-0">{el.label}:</span>
                                    <span className="text-slate-800 font-medium min-w-0">
                                      {el.display_value || <span className="text-slate-300 italic">—</span>}
                                    </span>
                                  </div>
                                )) : (
                                  <p className="text-xs text-slate-400 italic">No elements on this Practice.</p>
                                )}
                              </div>
                            )}
                          </div>
                        )
                      })
                    )}
                    {/* "+ Add Practice" menu (2026-12-11) — three
                        routes: Add Manually (Cosh-cascade form) + Add
                        from CHA Library (crop+problem filtered) + Add
                        from Label Claim (compact molecule picker).
                        Package Library intentionally omitted on CHA:
                        Package Library is crop-scoped CCA content,
                        mismatched with CHA's problem-scoped authoring. */}
                    <div className="relative inline-block mt-2">
                      <button onClick={() => setAddMenuFor(addMenuFor === tl.id ? null : tl.id)}
                        className="text-xs font-medium text-slate-600 hover:text-slate-900">
                        + Add Practice {addMenuFor === tl.id ? '▴' : '▾'}
                      </button>
                      {addMenuFor === tl.id && (
                        <>
                          <div className="fixed inset-0 z-10"
                            onClick={() => setAddMenuFor(null)} />
                          <div className="absolute z-20 mt-1 w-64 bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
                            <button
                              onClick={() => { setAddMenuFor(null); tryEdit(() => { setEditingPractice(null); setShowAddPractice(tl.id) }) }}
                              className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 border-b border-slate-100">
                              <div className="font-medium text-slate-900">Add Manually</div>
                              <div className="text-[11px] text-slate-500 mt-0.5">Full Cosh-cascade form</div>
                            </button>
                            <button
                              onClick={() => { setAddMenuFor(null); if (hasChaLibForCrop) setShowChaLibFor(tl.id) }}
                              disabled={!hasChaLibForCrop}
                              title={hasChaLibForCrop === false
                                ? `No published CHA Library for ${cropName || 'this crop'} yet`
                                : undefined}
                              className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 border-b border-slate-100 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white">
                              <div className="font-medium text-slate-900">Add from CHA Library</div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                SA-curated practices for this crop + problem
                              </div>
                            </button>
                            <button
                              onClick={() => { setAddMenuFor(null); if (hasLcForCrop) setShowLcFor(tl.id) }}
                              disabled={!hasLcForCrop}
                              title={hasLcForCrop === false
                                ? `No CIBRC Label Claim rows for ${cropName || 'this crop'}`
                                : undefined}
                              className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white">
                              <div className="font-medium text-slate-900">Add from Label Claim</div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                CIBRC-approved molecules
                              </div>
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    {/* 2026-12-27 — AI drafter (paragraph → N practices
                        + relations + CQs). Mounts below "+ Add Practice"
                        menu; collapsed when timeline has practices. */}
                    <TimelineDraftPanel
                      timelineId={tl.id}
                      cropCoshId={sp?.crop_cosh_id || null}
                      pipe={{
                        pipe: 'SP_CLIENT',
                        clientId: clientId || '',
                        parentId: recId,
                      }}
                      startCollapsed={(practiceMap[tl.id] || []).length > 0}
                      onSaveComplete={() => {
                        loadPractices(tl.id)
                        setReloadNonce(n => n + 1)
                      }}
                    />

                    {/* Relations + CQs — shared with CA-CCA (Batch N2). */}
                    <RelationsSection
                      timelineId={tl.id}
                      timelineName={tl.name}
                      practices={(practiceMap[tl.id] || []).map(p => ({
                        id: p.id,
                        l0_type: p.l0_type,
                        l1_type: p.l1_type,
                        l2_type: p.l2_type,
                        is_special_input: p.is_special_input,
                        elements: p.elements?.map(e => ({
                          element_type: e.element_type,
                          value: e.value,
                          display_value: e.display_value,
                        })),
                      }))}
                      pipe={{
                        pipe: 'SP_CLIENT',
                        clientId: clientId || '',
                        parentId: recId,
                      }}
                      reloadKey={reloadNonce}
                      onRelationsChange={(tid, rels) =>
                        setRelationsByTimeline(m => ({ ...m, [tid]: rels }))
                      }
                    />
                    <CQsSection
                      timelineId={tl.id}
                      timelineName={tl.name}
                      practices={(practiceMap[tl.id] || []).map(p => ({
                        id: p.id,
                        l0_type: p.l0_type,
                        l1_type: p.l1_type,
                        l2_type: p.l2_type,
                        is_special_input: p.is_special_input,
                        relation_id: p.relation_id ?? null,
                        elements: p.elements?.map(e => ({
                          element_type: e.element_type,
                          value: e.value,
                          display_value: e.display_value,
                        })),
                      }))}
                      relations={(relationsByTimeline[tl.id] || []) as never}
                      pipe={{
                        pipe: 'SP_CLIENT',
                        clientId: clientId || '',
                        parentId: recId,
                      }}
                      reloadKey={reloadNonce}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Import-from-PG modal (Task G, 2026-05-18). Two states:
            (1) Picker — pick a CA-PG of matching measure to seed this SP.
            (2) Force-overwrite confirm — when SP already has content
                and the user picked a PG (server returned 409). */}
      {showImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[80vh] flex flex-col">
            <div className="p-6 border-b border-slate-100">
              <h2 className="font-bold text-slate-900">
                {overwriteConfirmPg ? 'Overwrite existing content?' : 'Import from a CA-PG'}
              </h2>
              <p className="text-slate-500 text-sm mt-0.5">
                {overwriteConfirmPg
                  ? `This SP already has timelines. Importing from ${overwriteConfirmPg.problem_group_name_en} will replace them with a fresh copy.`
                  : sp?.crop_measure
                    ? `Seed this SP with a copy of one of your ${sp.crop_measure === 'AREA_WISE' ? 'area-wise' : 'plant-wise'} CA-PGs. You can edit freely after.`
                    : 'Pick a CA-PG to seed this SP.'}
              </p>
            </div>

            {overwriteConfirmPg ? (
              <div className="flex-1 overflow-y-auto p-6 space-y-3">
                <div className="rounded-xl bg-amber-50 border border-amber-100 p-3 text-sm text-amber-900">
                  <p className="font-medium mb-1">⚠ This action can't be undone in V1.</p>
                  <p className="text-xs">
                    Existing timelines + practices will be deleted and replaced with the {overwriteConfirmPg.problem_group_name_en} bundle.
                  </p>
                </div>
                {importError && <p className="text-sm text-red-600">{importError}</p>}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                {loadingImportablePGs ? (
                  <p className="text-center text-slate-400 text-sm py-8">Loading PGs…</p>
                ) : !sp?.crop_measure ? (
                  <p className="text-center text-slate-400 text-sm py-8 px-4">
                    {cropName || 'This crop'} isn&apos;t classified as area-wise or plant-wise yet, so we can&apos;t pick matching PGs. Contact RootsTalk support.
                  </p>
                ) : importablePGs.length === 0 ? (
                  <p className="text-center text-slate-400 text-sm py-8 px-4">
                    No {sp.crop_measure === 'AREA_WISE' ? 'area-wise' : 'plant-wise'} CA-PGs to import from yet. Create one under <Link href="/cha/problems" className="text-green-700 hover:underline">Problem Groups</Link> first.
                  </p>
                ) : (
                  importablePGs.map(pg => (
                    <div key={pg.id} className="flex items-center gap-3 p-3 rounded-xl border border-slate-100 hover:bg-slate-50">
                      <div className="flex-1">
                        <p className="font-medium text-sm text-slate-800">{pg.problem_group_name_en}</p>
                        <p className="text-xs text-slate-400">
                          {pg.area_or_plant === 'AREA_WISE' ? 'Area-wise' : 'Plant-wise'} · v{pg.version} · {pg.status.toLowerCase()} · {pg.timeline_count} timeline{pg.timeline_count === 1 ? '' : 's'}
                        </p>
                      </div>
                      <button onClick={() => doImport(pg, false)}
                        disabled={importing === pg.id}
                        className="text-xs font-semibold text-white px-3 py-1.5 rounded-lg disabled:opacity-50"
                        style={{ background: colour }}>
                        {importing === pg.id ? 'Importing…' : 'Import'}
                      </button>
                    </div>
                  ))
                )}
                {importError && <p className="text-sm text-red-600 px-2">{importError}</p>}
              </div>
            )}

            <div className="p-4 border-t border-slate-100 flex gap-3">
              {overwriteConfirmPg ? (
                <>
                  <button type="button"
                    onClick={() => { setOverwriteConfirmPg(null); setImportError('') }}
                    disabled={importing !== null}
                    className="flex-1 border border-slate-200 text-slate-700 font-medium py-2.5 rounded-xl text-sm hover:bg-slate-50 disabled:opacity-50">
                    Back
                  </button>
                  <button type="button"
                    onClick={() => doImport(overwriteConfirmPg, true)}
                    disabled={importing !== null}
                    className="flex-1 text-white font-semibold py-2.5 rounded-xl text-sm disabled:opacity-50"
                    style={{ background: 'linear-gradient(135deg, #b45309cc, #b45309)' }}>
                    {importing ? 'Overwriting…' : 'Yes, overwrite'}
                  </button>
                </>
              ) : (
                <button type="button"
                  onClick={() => { setShowImport(false); setImportError('') }}
                  className="w-full border border-slate-200 text-slate-700 font-medium py-2.5 rounded-xl text-sm hover:bg-slate-50">
                  Close
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add Timeline modal */}
      {showAddTL && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md">
            <div className="p-6 border-b border-slate-100">
              <h2 className="font-bold text-slate-900">Add Timeline</h2>
              <p className="text-slate-500 text-sm mt-0.5">
                Pick a day-range after the farmer reports the problem.
              </p>
            </div>
            <form onSubmit={handleAddTimeline} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Name</label>
                <input value={tlForm.name}
                  onChange={e => setTlForm(f => ({ ...f, name: e.target.value }))}
                  required placeholder="e.g. Day 0–3 — initial response"
                  className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-green-500" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">From (days after detection)</label>
                  <input type="number" min="0" value={tlForm.from_value}
                    onChange={e => setTlForm(f => ({ ...f, from_value: e.target.value }))}
                    required
                    className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-green-500" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">To (days after detection)</label>
                  <input type="number" min="0" value={tlForm.to_value}
                    onChange={e => setTlForm(f => ({ ...f, to_value: e.target.value }))}
                    required
                    className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-green-500" />
                </div>
              </div>
              {tlError && <p className="text-sm text-red-600">{tlError}</p>}
              <div className="flex gap-3 pt-2">
                <button type="button"
                  onClick={() => { setShowAddTL(false); setTlError('') }}
                  className="flex-1 border border-slate-200 text-slate-700 font-medium py-2.5 rounded-xl text-sm hover:bg-slate-50">
                  Cancel
                </button>
                <button type="submit" disabled={addingTL}
                  className="flex-1 text-white font-semibold py-2.5 rounded-xl text-sm disabled:opacity-50"
                  style={{ background: colour }}>
                  {addingTL ? 'Adding…' : 'Add Timeline'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* In-Timeline CHA Advisory Library picker (2026-12-11 PM).
          Filters library to the SpRec's crop + problem. */}
      {showChaLibFor && sp && sp.crop_cosh_id && clientId && problemName && (
        <AddFromAdvisoryLibraryModal
          clientId={clientId}
          cropId={sp.crop_cosh_id}
          cropName={cropName || 'this crop'}
          problemName={problemName}
          timelineName={timelines.find(t => t.id === showChaLibFor)?.name || ''}
          composeUrl={`/client/${clientId}/sp-recommendations/${recId}/timelines/${showChaLibFor}/advisory-library/compose`}
          onInserted={async (r) => {
            await loadPractices(showChaLibFor)
            setShowChaLibFor(null)
            if (r.duplicates > 0) {
              alert(`${r.composed} practice${r.composed === 1 ? '' : 's'} added · ${r.duplicates} skipped as duplicates.`)
            } else if (r.composed > 0) {
              alert(`${r.composed} practice${r.composed === 1 ? '' : 's'} added.`)
            }
          }}
          onClose={() => setShowChaLibFor(null)}
        />
      )}

      {/* In-Timeline Label Claim picker (2026-12-11). Package Library
          omitted on CHA by design (problem-scoped vs crop-scoped). */}
      {showLcFor && sp && sp.crop_cosh_id && clientId && (
        <AddFromLabelClaimModal
          clientId={clientId}
          cropId={sp.crop_cosh_id}
          cropName={cropName || 'this crop'}
          // 2026-12-12 — pass the SpRec's pest so the modal auto-
          // selects it in the pest-filter dropdown on mount. Silent
          // no-op if the pest isn't in the CIBRC INSECTICIDE catalog
          // for this crop (e.g. disease SpRecs) — modal falls back
          // to the default "All pests" state.
          pestCoshId={sp.specific_problem_cosh_id}
          timelineName={timelines.find(t => t.id === showLcFor)?.name || ''}
          composeUrl={`/client/${clientId}/sp-recommendations/${recId}/timelines/${showLcFor}/label-claim/compose`}
          onInserted={async (r) => {
            await loadPractices(showLcFor)
            setShowLcFor(null)
            if (r.duplicates > 0) {
              alert(`${r.composed} molecule${r.composed === 1 ? '' : 's'} added · ${r.duplicates} skipped as duplicates.`)
            } else if (r.composed > 0) {
              alert(`${r.composed} molecule${r.composed === 1 ? '' : 's'} added.`)
            }
          }}
          onClose={() => setShowLcFor(null)}
        />
      )}

      {/* Add / Edit Practice — shared modal (Phase 4 of CA-portal
          parity, 2026-05-17). cropCoshId comes from the SP row so
          plant-wise extras render correctly. */}
      <PracticeFormModal
        open={!!showAddPractice}
        mode={editingPractice ? 'edit' : 'create'}
        timelineId={showAddPractice || ''}
        cropCoshId={sp?.crop_cosh_id || ''}
        existingPractice={editingPractice?.practice as ExistingPractice | undefined}
        contextSubtitle={(() => {
          if (!showAddPractice) return undefined
          const tl = timelines.find(t => t.id === showAddPractice)
          if (!tl) return undefined
          return `${tl.name} · Day ${tl.from_value} → ${tl.to_value} after detection`
        })()}
        timelineWindow={(() => {
          if (!showAddPractice) return undefined
          const tl = timelines.find(t => t.id === showAddPractice)
          if (!tl) return undefined
          return { from_value: tl.from_value, to_value: tl.to_value }
        })()}
        pipe={{ pipe: 'SP_CLIENT', clientId: clientId || '', parentId: recId }}
        usedCommonNames={(() => {
          if (!showAddPractice) return new Set<string>()
          const peers = practiceMap[showAddPractice] || []
          const out = new Set<string>()
          for (const p of peers) {
            if (p.l1_type !== 'PESTICIDE' && p.l1_type !== 'FERTILIZER') continue
            const cn = (p.elements || []).find(e => e.element_type === 'COMMON_NAME')?.cosh_ref
            if (cn) out.add(cn)
          }
          return out
        })()}
        onClose={() => {
          setShowAddPractice(null)
          setEditingPractice(null)
        }}
        onSaved={() => {
          const tlId = showAddPractice
          if (tlId) loadPractices(tlId)
          loadReadiness()
        }}
      />

      {/* Edit Timeline modal */}
      {showEditTL && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md">
            <div className="p-6 border-b border-slate-100">
              <h2 className="font-bold text-slate-900">Edit Timeline</h2>
              <p className="text-slate-500 text-sm mt-0.5">
                Reference Type: <span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">Days After Detection</span>
                <span className="ml-2 text-xs text-slate-400">(locked — CHA timelines always anchor on detection)</span>
              </p>
            </div>
            <form onSubmit={handleEditTimeline} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Name</label>
                <input value={editTLForm.name}
                  onChange={e => setEditTLForm(f => ({ ...f, name: e.target.value }))}
                  required
                  className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-green-500" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">From (Day)</label>
                  <input type="number" min="0" value={editTLForm.from_value}
                    onChange={e => setEditTLForm(f => {
                      // Auto-sync Name iff it still matches the
                      // auto-generated "N to M days" pattern — so a
                      // custom name like "Pre-flowering spray" is
                      // preserved, but a composer-defaulted name like
                      // "0 to 5 days" keeps up with From/To edits.
                      // Addresses user flag 2026-12-04: changed To=6
                      // but headline still read "0 to 5 days" because
                      // Name wasn't touched.
                      const auto = `${f.from_value} to ${f.to_value} days`
                      const next = { ...f, from_value: e.target.value }
                      if (f.name.trim() === auto) {
                        next.name = `${e.target.value} to ${f.to_value} days`
                      }
                      return next
                    })}
                    required
                    className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-green-500" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">To (Day)</label>
                  <input type="number" min="0" value={editTLForm.to_value}
                    onChange={e => setEditTLForm(f => {
                      const auto = `${f.from_value} to ${f.to_value} days`
                      const next = { ...f, to_value: e.target.value }
                      if (f.name.trim() === auto) {
                        next.name = `${f.from_value} to ${e.target.value} days`
                      }
                      return next
                    })}
                    required
                    className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-green-500" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Status</label>
                <div className="flex gap-2">
                  {(['ACTIVE', 'INACTIVE'] as const).map(s => (
                    <button key={s} type="button"
                      onClick={() => setEditTLForm(f => ({ ...f, status: s }))}
                      className={`flex-1 py-2 rounded-xl text-sm font-medium border ${
                        editTLForm.status === s
                          ? (s === 'ACTIVE'
                              ? 'bg-green-50 border-green-300 text-green-700'
                              : 'bg-slate-100 border-slate-300 text-slate-700')
                          : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                      }`}>
                      {s.charAt(0) + s.slice(1).toLowerCase()}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Inactive timelines stay visible on this page with a badge but are excluded from the farmer&apos;s daily advisory.
                </p>
              </div>
              {editTLError && <p className="text-sm text-red-600">{editTLError}</p>}
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => { setShowEditTL(null); setEditTLError('') }}
                  className="flex-1 border border-slate-200 text-slate-700 font-medium py-2.5 rounded-xl text-sm hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={editingTL}
                  className="flex-1 text-white font-semibold py-2.5 rounded-xl text-sm disabled:opacity-50"
                  style={{ background: colour }}>
                  {editingTL ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Publish confirmation */}
      {showPublishConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md">
            <div className="p-6 border-b border-slate-100">
              <h2 className="font-bold text-slate-900">
                Publish {problemName || '(loading…)'}?
              </h2>
              <p className="text-slate-500 text-sm mt-1.5">
                {cropName || '—'} · {sp.version > 0 ? `will become v${sp.version + 1}` : 'first publication'}.
              </p>
            </div>
            <div className="p-6 space-y-3">
              <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600 space-y-1">
                <p><strong>Timelines:</strong> {timelines.length}</p>
                <p><strong>Practices:</strong> {totalPractices}</p>
              </div>
              {pubError && <p className="text-sm text-red-600">{pubError}</p>}
            </div>
            <div className="p-4 border-t border-slate-100 flex gap-3">
              <button
                onClick={() => { setShowPublishConfirm(false); setPubError('') }}
                disabled={publishing}
                className="flex-1 border border-slate-200 text-slate-700 font-medium py-2.5 rounded-xl text-sm hover:bg-slate-50 disabled:opacity-50">
                Cancel
              </button>
              <button onClick={handlePublish} disabled={publishing}
                className="flex-1 text-white font-semibold py-2.5 rounded-xl text-sm disabled:opacity-50"
                style={{ background: colour }}>
                {publishing ? 'Publishing…' : 'Confirm Publish'}
              </button>
            </div>
          </div>
        </div>
      )}
      <GuardModal />
      <PracticeBrandsModal
        practiceId={brandsPracticeId}
        onClose={() => setBrandsPracticeId(null)}
      />
      {resolveBrandPractice && (
        <PickBrandResolverModal
          context={resolveBrandPractice}
          busy={resolveBrandLoading}
          error={resolveBrandError}
          onCommit={commitBrandChoice}
          onClose={() => { setResolveBrandPractice(null); setResolveBrandError(null) }}
        />
      )}
    </div>
  )
}


// Phase 2b (2026-12-09) — single-practice brand resolver modal. Opened
// by the PICK_BRAND chip on brand-less INPUT practices. Scoped to one
// practice; same visual shape as the compose-time BrandChoiceModal
// (list of radio options with brand + manufacturer + source badge)
// but adapted for the SpRec detail page.
function PickBrandResolverModal({
  context, busy, error, onCommit, onClose,
}: {
  context: {
    practice_id: string
    timeline: string | null
    common_name: string | null
    ai_concentration: string | null
    formulation_type: string | null
    options: Array<{ brand_cosh_id: string; brand_name: string; manufacturer_cosh_id: string; manufacturer_name: string | null; source?: string }>
  }
  busy: boolean
  error: string | null
  onCommit: (brandCoshId: string) => void
  onClose: () => void
}) {
  const [pick, setPick] = useState<string>(context.options[0]?.brand_cosh_id || '')
  return (
    <div
      className="fixed inset-0 bg-slate-900/50 z-50 flex items-end md:items-center justify-center p-4"
      onClick={busy ? undefined : onClose}>
      <div
        className="bg-white rounded-xl max-w-xl w-full max-h-[85vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 bg-white px-5 py-3 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">Pick a brand for this practice</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {context.common_name || 'Practice'}
            {context.ai_concentration ? ` · ${context.ai_concentration}%` : ''}
            {context.formulation_type ? ` · ${context.formulation_type}` : ''}
            {context.timeline ? ` · ${context.timeline}` : ''}
          </p>
        </div>
        <div className="p-5 space-y-2">
          {context.options.map(opt => (
            <label key={opt.brand_cosh_id}
              className="flex items-center gap-2 text-sm py-1 px-2 rounded hover:bg-slate-50 cursor-pointer">
              <input
                type="radio"
                name={`pick-brand-${context.practice_id}`}
                value={opt.brand_cosh_id}
                checked={pick === opt.brand_cosh_id}
                onChange={() => setPick(opt.brand_cosh_id)}
                className="shrink-0"
              />
              <span className="font-medium text-slate-800">{opt.brand_name}</span>
              <span className="text-slate-500 text-xs">· {opt.manufacturer_name || '—'}</span>
              {opt.source === 'OWN' && (
                <span className="text-[10px] bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded font-semibold ml-auto">Own</span>
              )}
              {opt.source === 'RECOMMENDED' && (
                <span className="text-[10px] bg-violet-100 text-violet-700 px-1.5 py-0.5 rounded font-semibold ml-auto">Recommended</span>
              )}
            </label>
          ))}
          {error && (
            <div className="bg-rose-50 border border-rose-200 rounded-md px-3 py-2 text-sm text-rose-800">
              {error}
            </div>
          )}
        </div>
        <div className="sticky bottom-0 bg-white border-t border-slate-200 px-5 py-3 flex items-center justify-end gap-3">
          <button
            onClick={onClose}
            disabled={busy}
            className="text-sm text-slate-600 hover:text-slate-900 underline disabled:text-slate-400">
            Cancel
          </button>
          <button
            onClick={() => onCommit(pick)}
            disabled={busy || !pick}
            className="text-sm bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-medium px-4 py-1.5 rounded-md">
            {busy ? 'Saving…' : 'Attach brand'}
          </button>
        </div>
      </div>
    </div>
  )
}


// Phase 5 Chunk C+ (2026-12-09) — Brand Image panel for the SP
// editor, mirroring the Nov-26 CCA package-editor BrandImagePanel
// with one addition: when the practice has no per-practice override
// but the Client's Brand Image Library has an entry for the attached
// brand, that library image is previewed with a muted "Library
// default" caption so the SE sees what the farmer will see.
//
// Priority stack (render-side):
//   1. practice.brand_image_url       — per-practice override
//   2. libraryImageUrl                 — library default
//   3. nothing                         — empty upload prompt
//
// Upload / Replace / Remove always acts on the per-practice override.
// Removing the override while a library default exists reveals the
// library image (no gap).
function BrandImagePanel({
  clientId, timelineId, practice, libraryImageUrl, onChanged,
}: {
  clientId: string
  timelineId: string
  practice: Practice
  libraryImageUrl: string | null
  onChanged: (updated: Practice) => void
}) {
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      setError('Image too large. Max 5 MB.')
      e.target.value = ''
      return
    }
    setUploading(true); setError('')
    try {
      const form = new FormData()
      form.append('file', file)
      const { data } = await api.put<Practice>(
        `/client/${clientId}/timelines/${timelineId}/practices/${practice.id}/brand-image`,
        form,
        { headers: { 'Content-Type': 'multipart/form-data' } },
      )
      onChanged(data)
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string' ? detail : (detail as { message?: string })?.message
      setError(msg || 'Upload failed.')
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  async function onRemove() {
    if (!confirm('Remove the per-practice brand image override? The library default (if any) will be used instead.')) return
    setUploading(true); setError('')
    try {
      const { data } = await api.delete<Practice>(
        `/client/${clientId}/timelines/${timelineId}/practices/${practice.id}/brand-image`,
      )
      onChanged(data)
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string' ? detail : (detail as { message?: string })?.message
      setError(msg || 'Could not remove image.')
    } finally { setUploading(false) }
  }

  const effectiveUrl = practice.brand_image_url || libraryImageUrl
  const isOverride = !!practice.brand_image_url
  const isLibraryOnly = !practice.brand_image_url && !!libraryImageUrl

  return (
    <div className="mb-3 pb-3 border-b border-dashed border-slate-200">
      <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-2">
        Brand image
      </p>
      {effectiveUrl ? (
        <div className="flex items-start gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={effectiveUrl}
            alt="Brand"
            className={`w-24 h-24 object-contain rounded-lg bg-slate-50 border ${isOverride ? 'border-slate-200' : 'border-dashed border-slate-300'}`}
          />
          <div className="flex-1 flex flex-col gap-2">
            <p className="text-xs text-slate-500">
              {isLibraryOnly
                ? 'Library default — same image shows on every practice that attaches this brand. Upload here to override for THIS practice only.'
                : 'Shown below the practice card on the farmer’s advisory.'}
            </p>
            <div className="flex gap-2">
              <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="file" onChange={onPick}
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  disabled={uploading}
                  className="hidden"
                />
                <span className="px-3 py-1 border border-slate-300 rounded-lg text-slate-700 hover:border-slate-400">
                  {uploading ? 'Uploading…' : isOverride ? 'Replace' : 'Upload override'}
                </span>
              </label>
              {isOverride && (
                <button
                  type="button" onClick={onRemove} disabled={uploading}
                  className="text-xs px-3 py-1 border border-rose-200 rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                >Remove override</button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
          <input
            type="file" onChange={onPick}
            accept="image/jpeg,image/png,image/webp,image/gif"
            disabled={uploading}
            className="hidden"
          />
          <span className="px-3 py-1 border-2 border-dashed border-slate-300 rounded-lg text-slate-600 hover:border-slate-400">
            {uploading ? 'Uploading…' : '+ Upload brand image (JPEG / PNG / WebP / GIF, ≤ 5 MB)'}
          </span>
        </label>
      )}
      {error && <p className="text-xs text-rose-600 mt-2">{error}</p>}
    </div>
  )
}

'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import Link from 'next/link'
import { getToken, getUser, getClient, setClient, setUser as setUserCache, logout, installCrossTabLogout, CPClient, CPUser } from '@/lib/auth'
import { isCoachView } from '@/lib/tokenStore'
import api from '@/lib/api'

// ── SVG icon components ──────────────────────────────────────────────────────
function IconHome() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  )
}
function IconAdvisory() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
    </svg>
  )
}
function IconCHA() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
  )
}
function IconFieldManager() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  )
}
function IconFarmPundits() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 14l9-5-9-5-9 5 9 5z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 14l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14z" />
    </svg>
  )
}
function IconAlerts() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
    </svg>
  )
}
function IconMegaphone() {
  // Campaigns / Messaging — chosen to echo the "broadcast" framing
  // (not a messenger).
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M10.34 15.84c-.688-.06-1.386-.09-2.09-.09H7.5a4.5 4.5 0 110-9h.75c.704 0 1.402-.03 2.09-.09m0 9.18c.253.962.584 1.892.985 2.783.247.55.06 1.21-.463 1.511l-.657.38c-.551.318-1.26.117-1.527-.461a20.845 20.845 0 01-1.44-4.282m3.102.069a18.03 18.03 0 01-.59-4.59c0-1.586.205-3.124.59-4.59m0 9.18a23.848 23.848 0 018.835 2.535M10.34 6.66a23.847 23.847 0 008.835-2.535m0 0A23.74 23.74 0 0018.795 3m.38 1.125a23.91 23.91 0 011.014 5.395m-1.014 8.855c-.118.38-.245.754-.38 1.125m.38-1.125a23.91 23.91 0 001.014-5.395m0-3.46c.495.413.811 1.035.811 1.73 0 .695-.316 1.317-.811 1.73m0-3.46a24.347 24.347 0 010 3.46" />
    </svg>
  )
}
function IconSeed() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="3" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83" />
    </svg>
  )
}
function IconCustomParams() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
    </svg>
  )
}
function IconQR() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h.01M12 4h.01M4 4h4v4H4V4zm12 0h4v4h-4V4zM4 16h4v4H4v-4z" />
    </svg>
  )
}
function IconTraining() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 14l9-5-9-5-9 5 9 5z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 14l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14z" />
    </svg>
  )
}
function IconUsers() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
    </svg>
  )
}
function IconSetup() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}
function IconBuilding() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
    </svg>
  )
}
function IconLock() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
    </svg>
  )
}
function IconCard() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
    </svg>
  )
}
function IconReports() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a1 1 0 011-1h4a1 1 0 011 1v6m-7 0h8m-8 0H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v11a2 2 0 01-2 2h-3M9 7h1m4 0h1m-6 4h1m4 0h1" />
    </svg>
  )
}
function IconTrash() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
    </svg>
  )
}

// ── Nav definition ────────────────────────────────────────────────────────────
interface NavItem {
  href: string
  label: string
  Icon: React.ComponentType
  caOnly?: boolean
  seedOnly?: boolean
  /** 2026-07-05 — QR Product Authentication is meaningful only for
   *  clients who put branded product into the supply chain: either
   *  pesticide/fertilizer manufacturers (is_manufacturer=true) or
   *  seed companies (org_type includes SEED_COMPANY_COSH_ID). Both
   *  paths coexist for Bayer-shaped clients. */
  manufacturerOrSeedOnly?: boolean
  /** 2026-10-16 — Hidden unless the Client has
   *  soil_nutrient_module_enabled=true (SA toggles from SA Portal). */
  soilNutrientModule?: boolean
  /** 2026-10-16 — Hidden unless the Client has has_soil_testing_lab=true. */
  soilTestingLab?: boolean
  /** 2026-11-22 — Hidden unless the Client has messaging_enabled=true
   *  (SA toggles from SA Portal Feature Access panel). */
  messagingFeature?: boolean
  /** 2026-11-24 — Hidden unless the Client has touchpoints_enabled=true
   *  (SA toggles from SA Portal Feature Access panel). */
  touchpointsFeature?: boolean
  /** 2026-12-16 — Hidden unless the Client has
   *  internal_training_enabled=true (spec v0.3). Also CA-only. */
  internalTrainingFeature?: boolean
  group: string
}

const ALL_NAV: NavItem[] = [
  { href: '/dashboard',          label: 'Dashboard',                Icon: IconHome,         group: 'PORTAL' },
  // 2026-07-28 — Client Reports Phase 1. Sidebar lands on Overview
  // (/reports); Subscriptions and Orders drills live under it via
  // the ReportSubjectTabs sub-nav. Access: CA, REPORT_USER,
  // SA-email, CM(EDIT) — see _assert_client_report_reader in
  // app/modules/reports/access.py.
  { href: '/reports',            label: 'Reports',           Icon: IconReports,      group: 'PORTAL' },
  // 2026-05-17 — one entry per pipe (mirror of SA Global CCA's
  // single "CCA · Crops" entry pattern). Each entry is the
  // drill-down entry point; deeper pages (packages / timelines /
  // practices / recommendations / SR detail) are reached by
  // clicking through, not from the sidebar.
  { href: '/cca/crops',          label: 'Crop Cycle Advisories',    Icon: IconAdvisory,     group: 'CCA' },
  { href: '/cha/problems',       label: 'Problem Groups',           Icon: IconCHA,          group: 'CHA' },
  { href: '/cha/sp/crops',       label: 'Specific Problems',        Icon: IconCHA,          group: 'CHA' },
  { href: '/advisory-library',   label: 'Advisory Library',         Icon: IconCHA,          group: 'CHA' },
  { href: '/qa/crops',           label: 'Q&A',                      Icon: IconCHA,          group: 'QA' },
  // 2026-10-10 — Custom Parameters review surface. SEs author
  // per-client Custom P/V inside the Set Signature modal of a
  // Package; this screen is where they review the auto-generated
  // Claude translations (hi/ta/kn) and approve/edit/regenerate
  // per Parameter and per Variable. See
  // project_rootstalk_pv_translation_2026_10_10.md.
  { href: '/custom-parameters',  label: 'Custom Parameters',        Icon: IconCustomParams, group: 'CONTENT' },
  // 2026-10-15 — Soil Nutrient Management Phase 3 (Decision L). Client's
  // Global Product List for Tier 1 of the 3-tier recommendation
  // hierarchy. Visible to CA/SUBJECT_EXPERT/CM-EDIT. Backend enforces
  // soil_nutrient_module_enabled on every endpoint; page shows a
  // friendly "module not enabled" state if the flag is off.
  { href: '/soil-nutrient/products', label: 'Soil-Nutrient Products', Icon: IconCustomParams, group: 'CONTENT', soilNutrientModule: true },
  // Decision W (2026-10-17) — geography-based Soil Range Templates
  // (walks back the Phase 4 crop-level Normal Ranges page). Each
  // Package picks a template; Package-level overrides + Decision V
  // adjustments live on the Package editor.
  { href: '/soil-nutrient/soil-range-templates', label: 'Soil Range Templates', Icon: IconCustomParams, group: 'CONTENT', soilNutrientModule: true },
  // 2026-10-17 — Soil Nutrient Phase 7 (Mock). Simulate the engine
  // against a hypothetical soil state for one of this Client's
  // Packages. Precursor to the Real engine go-live (Decision Q — CAs
  // need to be satisfied with Mock output before authorising per-
  // Package go-live).
  { href: '/soil-nutrient/mock', label: 'Soil Nutrient Mock', Icon: IconCustomParams, group: 'CONTENT', soilNutrientModule: true },
  { href: '/field-manager',      label: 'Field Manager',     Icon: IconFieldManager, group: 'FIELD' },
  // 2026-11-10 — Farmer Support View. Superset of /alerts; adds
  // full farmer list + 360° view + call log. /alerts stays live for
  // now (deprecated in Phase 5 once Farmer Support is battle-tested).
  { href: '/farmer-support',     label: 'Farmer Support',    Icon: IconAlerts,       group: 'FIELD' },
  { href: '/alerts',             label: 'Alerts',            Icon: IconAlerts,       group: 'FIELD' },
  // 2026-11-22 — Messaging Module (paid add-on). Feature-flag gated
  // via messaging_enabled on CPClient. CA / CLIENT_RM see it; other
  // roles invisible. Future entry for Touchpoints will share the group.
  { href: '/campaigns',          label: 'All Campaigns',     Icon: IconMegaphone,    group: 'CAMPAIGNS', messagingFeature: true },
  { href: '/campaigns/new',      label: 'New Campaign',      Icon: IconMegaphone,    group: 'CAMPAIGNS', messagingFeature: true },
  { href: '/touchpoints',        label: 'All Touchpoints',   Icon: IconMegaphone,    group: 'CAMPAIGNS', touchpointsFeature: true },
  { href: '/touchpoints/new',    label: 'New Touchpoint',    Icon: IconMegaphone,    group: 'CAMPAIGNS', touchpointsFeature: true },
  { href: '/seed',               label: 'Seed Varieties',    Icon: IconSeed,         group: 'DATA', seedOnly: true },
  { href: '/qr',                 label: 'QR Codes',          Icon: IconQR,           group: 'DATA', manufacturerOrSeedOnly: true },
  // 2026-07-24 — Training Sandbox V1. CA-only surface for starting/
  // ending a 12-day practice session. Shows current session status
  // + counts + End button, or a Start button when no session is
  // running. Backend endpoints in app/modules/clients/training_router.py.
  { href: '/training',           label: 'Farmer Training Sandbox', Icon: IconTraining, group: 'DATA', caOnly: true },
  // 2026-12-16 — Internal Training (spec v0.3). CA creates ≤3-day in-
  // person training sessions for the Client's own field team. Trainees
  // use the PWA; all data isolated in a workspace Client auto-deleted
  // at session end. SA enables the feature per-Client.
  { href: '/internal-training',  label: 'Internal Training', Icon: IconTraining,     group: 'DATA', caOnly: true, internalTrainingFeature: true },
  { href: '/farm-pundits',       label: 'FarmPundits',       Icon: IconFarmPundits,  group: 'PORTAL', caOnly: true },
  { href: '/users',              label: 'Users',             Icon: IconUsers,        group: 'PORTAL' },
  { href: '/setup',              label: 'Setup',             Icon: IconSetup,        group: 'PORTAL' },
  // 2026-12-19 — CA-visible monthly markup payout report. Shows what
  // eywafarm owes this client + the payment-ack workflow state. CA-
  // only because acknowledgement is a CA-level action.
  { href: '/settlements',        label: 'Payouts',           Icon: IconReports,      group: 'PORTAL', caOnly: true },
  { href: '/profile',            label: 'Company Profile',   Icon: IconBuilding,     group: 'PORTAL', caOnly: true },
  // 2026-06-28 — CA-only test-data cleanup screen. Clears practice
  // subscriptions (and their cascade) ahead of client training going
  // live. Soft-delete only; no scheduled purge. See
  // project_rootstalk_ca_admin_test_cleanup_2026_06_27.md.
  { href: '/cleanup',            label: 'Cleanup',           Icon: IconTrash,        group: 'PORTAL', caOnly: true },
  { href: '/change-password',    label: 'Change Password',   Icon: IconLock,         group: 'ACCOUNT' },
  { href: '/subscription',       label: 'Subscription',      Icon: IconCard,         group: 'ACCOUNT' },
]

const ROLE_NAV: Record<string, string[]> = {
  // /alerts is the Relationship Manager's queue — restricted to CA
  // + CLIENT_RM. Other roles drop it from their sidebar
  // (2026-05-18 per user).
  //
  // Batch X (2026-05-19) — /seed moved into SUBJECT_EXPERT (the SDM
  // role is gone; Seed Data is now an SE privilege). The route is
  // still seedOnly so non-Seed-Company SEs don't see it.
  // Backend enforces the privilege check on every mutation; an SE
  // without the privilege sees the link but every action will 403
  // with `seed_data_or_ca_only` and a helpful message via Batch W-2
  // error surfacing.
  SUBJECT_EXPERT:   ['/dashboard', '/cca/crops', '/cha/problems', '/cha/sp/crops', '/advisory-library', '/qa/crops', '/custom-parameters', '/soil-nutrient/products', '/soil-nutrient/soil-range-templates', '/soil-nutrient/mock', '/seed'],
  FIELD_MANAGER:    ['/dashboard', '/field-manager'],
  // CLIENT_RM gets Alerts + Farmer Support (2026-11-10). Farmer
  // Support is the richer CRM-style home for the role; Alerts stays
  // temporarily for backwards compatibility until Phase 5 deprecates
  // it. CLIENT_RM still cannot see /field-manager (backend gate
  // _assert_ca_or_field_manager rejects the role).
  // CLIENT_RM also gets the Messaging Module per spec §2 (CA + RM
  // are the only full-access roles). Messaging nav entries are
  // further gated on the per-client messaging_enabled flag.
  CLIENT_RM:        ['/dashboard', '/alerts', '/farmer-support', '/campaigns', '/campaigns/new', '/touchpoints', '/touchpoints/new'],
  // Legacy: pre Batch X migration, SDM was its own role. Kept here
  // for any straggler accounts; safe no-op now.
  SEED_DATA_MANAGER:['/dashboard', '/seed'],
  PRODUCT_MANAGER:  ['/dashboard', '/qr'],
  // REPORT_USER does NOT get /dashboard — the dashboard fetches
  // packages/pool/alerts, all behind _assert_can_view_client_advisory
  // (SUBJECT_EXPERT + CA + CM-EDIT only). A REPORT_USER-only account
  // would 403 on every tile. Post-login lands them straight on
  // /reports via landingRouteForUser (see lib/auth.ts).
  REPORT_USER:      ['/reports'],
}

const GROUP_ORDER = ['PORTAL', 'CCA', 'CHA', 'QA', 'CONTENT', 'FIELD', 'CAMPAIGNS', 'DATA', 'ACCOUNT']

function getNavForRoles(roles: string[], client: CPClient | null): NavItem[] {
  // 2026-05-22: org types switched from legacy slugs to live Cosh
  // UUIDs. "Seed Company" Cosh UUID = `4b0847f9-…`. Mirror of
  // SEED_COMPANY_COSH_ID in backend and the same constant in
  // app/(portal)/users/page.tsx.
  const isSeedClient = client?.org_type_cosh_ids?.includes(
    '4b0847f9-a590-452f-9129-ee0e2d946dd9',
  ) ?? false
  const isManufacturer = client?.is_manufacturer ?? false
  // 2026-10-16 — Soil Nutrient module gating. Hide items that
  // require soil_nutrient_module_enabled or has_soil_testing_lab
  // when the Client doesn't have those flags on. Undefined on the
  // cached CPClient (pre-upgrade localStorage payloads) is treated
  // the same as false — the layout refreshes the branding on mount
  // so this becomes correct within a second of first render.
  const soilNutrientOn = client?.soil_nutrient_module_enabled === true
  const soilTestingLabOn = client?.has_soil_testing_lab === true
  // 2026-11-22 — Messaging add-on gate. SA toggles messaging_enabled
  // per-client with an access_until date; backend returns false once
  // expired. Undefined on pre-upgrade cached CPClient — treated as
  // off until the branding refresh lands.
  const messagingOn = client?.messaging_enabled === true
  // 2026-11-24 — Subscription Touchpoints add-on gate. Mirror of
  // messaging — SA toggles per-client with access_until; backend
  // returns false once expired. Undefined on pre-upgrade cached
  // CPClient — treated as off until the branding refresh lands.
  const touchpointsOn = client?.touchpoints_enabled === true
  // 2026-12-16 — Internal Training gate. Mirror of messaging/
  // touchpoints — SA toggles internal_training_enabled per-Client.
  const internalTrainingOn = client?.internal_training_enabled === true

  // CA is exclusive (Batch K) — sees everything. CONTENT_MANAGER
  // (Batch Q, 2026-05-18) is the synthesised role for a CM who
  // SSO'd into the CA Portal via /cm-login; they get full
  // CA-equivalent access per user rule: "The CM will have all the
  // privileges inside the Client — that of the CA, Subject Experts,
  // and all other roles."
  if (roles.includes('CA') || roles.includes('CONTENT_MANAGER')) {
    return ALL_NAV.filter(item => {
      if (item.seedOnly && !isSeedClient) return false
      if (item.manufacturerOrSeedOnly && !(isManufacturer || isSeedClient)) return false
      if (item.soilNutrientModule && !soilNutrientOn) return false
      if (item.soilTestingLab && !soilTestingLabOn) return false
      if (item.messagingFeature && !messagingOn) return false
      if (item.touchpointsFeature && !touchpointsOn) return false
      if (item.internalTrainingFeature && !internalTrainingOn) return false
      return true
    })
  }

  // For multi-role users (e.g. FIELD_MANAGER + SUBJECT_EXPERT), the
  // sidebar shows the UNION of per-role allowed-hrefs. A user with
  // no recognised role sees nothing past the dashboard.
  const allowedSet = new Set<string>()
  for (const role of roles) {
    const list = ROLE_NAV[role]
    if (list) {
      for (const href of list) allowedSet.add(href)
    }
  }
  if (allowedSet.size === 0) {
    // Fallback: at least show the dashboard.
    allowedSet.add('/dashboard')
  }

  return ALL_NAV.filter(item => {
    if (!allowedSet.has(item.href)) return false
    if (item.seedOnly && !isSeedClient) return false
    if (item.manufacturerOrSeedOnly && !(isManufacturer || isSeedClient)) return false
    if (item.soilNutrientModule && !soilNutrientOn) return false
    if (item.soilTestingLab && !soilTestingLabOn) return false
    if (item.messagingFeature && !messagingOn) return false
    if (item.touchpointsFeature && !touchpointsOn) return false
    if (item.internalTrainingFeature && !internalTrainingOn) return false
    if (item.caOnly) return false
    return true
  })
}

// ── Group label component ─────────────────────────────────────────────────────
function GroupLabel({ label }: { label: string }) {
  return (
    <p className="px-3 pt-4 pb-1 text-[10px] font-semibold uppercase tracking-widest text-white/25">
      {label}
    </p>
  )
}

// ── Layout ────────────────────────────────────────────────────────────────────
export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [client, setClientState] = useState<CPClient | null>(null)
  const [user, setUser] = useState<CPUser | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [coachView, setCoachView] = useState(false)
  // 2026-11-20 — Live user ref for the cross-tab logout installer.
  // The listener closure needs the current user_id at event time,
  // not whatever was in scope when the installer mounted. useRef
  // keeps it fresh across re-renders without re-installing the
  // BroadcastChannel on every state change.
  const userRef = useRef<CPUser | null>(null)
  userRef.current = user

  useEffect(() => {
    if (!getToken()) { router.replace('/login'); return }
    const cached = getClient()
    setClientState(cached)
    setUser(getUser())
    setCoachView(isCoachView())

    // 2026-10-16 — Refresh branding on mount so cached CPClient
    // payloads pick up newly-shipped flags (soil_nutrient_module_enabled,
    // has_soil_testing_lab, etc.) without forcing the user to log
    // out and back in. The /portal/{short_name}/branding endpoint
    // is public and cheap. If the client's short_name isn't cached
    // (very old payload), skip — login will catch it on next sign-in.
    if (cached?.short_name) {
      api.get<CPClient>(`/portal/${cached.short_name}/branding`)
        .then(({ data }) => {
          setClient(data)
          setClientState(data)
        })
        .catch(() => {
          // Silent — stale cached client is better than a hard failure.
        })
    }

    // 2026-11-16 — Refresh the user payload on mount too. Same
    // pattern as the branding refresh above, same motivation: when
    // the CA adds a new role (e.g. CLIENT_RM on top of an existing
    // SUBJECT_EXPERT user), the sidebar's role-gated items should
    // appear WITHOUT the user having to log out + log back in. The
    // rt_cp_user payload in localStorage was previously set only at
    // login time (lib/auth.ts::login). /auth/me is auth-gated so this
    // uses the existing JWT; silent on failure (keep cached payload).
    api.get<CPUser>('/auth/me')
      .then(({ data }) => {
        setUserCache(data)
        setUser(data)
      })
      .catch(() => {
        // Silent — stale roles beat a broken layout. Next login
        // refresh will catch it anyway.
      })
  }, [router])

  // 2026-11-20 — Cross-tab logout. Install on portal mount; sibling
  // tabs broadcast session changes via BroadcastChannel (storage-event
  // fallback for older browsers). When a different user_id logs in
  // elsewhere in the same browser, this tab force-redirects to its
  // own tenant-branded login URL instead of silently serving the
  // other tenant's data under this tab's banner.
  useEffect(() => {
    const uninstall = installCrossTabLogout(() => userRef.current?.id ?? null)
    return uninstall
  }, [])

  // Prefer portal_roles (Batch K); fall back to portal_role list for
  // cached payloads from older sessions.
  const userRoles: string[] =
    user?.portal_roles?.length
      ? user.portal_roles
      : (user?.portal_role ? [user.portal_role] : [])
  const nav = getNavForRoles(userRoles, client)

  // Group nav items
  const grouped = GROUP_ORDER.map(group => ({
    group,
    items: nav.filter(item => item.group === group),
  })).filter(g => g.items.length > 0)

  // Initials for user avatar
  const initials = (() => {
    const name = user?.name || user?.email || ''
    const parts = name.split(/[\s@]/)
    return parts.length >= 2
      ? (parts[0][0] + parts[1][0]).toUpperCase()
      : name.slice(0, 2).toUpperCase()
  })()

  return (
    <div className="flex h-full">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-60 flex flex-col transition-transform lg:translate-x-0 lg:static lg:inset-auto bg-[#1A2332] ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-4 bg-[#1F2A3C] border-b border-white/5 flex-shrink-0">
          {client?.logo_url
            ? <img src={client.logo_url} alt="logo" className="h-10 w-10 object-cover rounded-full flex-shrink-0" />
            : <div className="h-10 w-10 rounded-full bg-white/10 flex items-center justify-center text-white font-bold text-sm flex-shrink-0">
                {client?.display_name?.[0] || 'R'}
              </div>
          }
          <div className="overflow-hidden">
            <p className="text-white font-semibold text-sm leading-tight truncate">{client?.display_name || 'RootsTalk'}</p>
            <p className="text-white/40 text-xs truncate">{client?.short_name || 'Client Portal'}</p>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto pb-2">
          {grouped.map(({ group, items }) => (
            <div key={group}>
              <GroupLabel label={group} />
              {items.map(item => {
                const active = pathname === item.href || pathname.startsWith(item.href + '/')
                const { Icon } = item
                return (
                  <Link key={item.href} href={item.href}
                    onClick={() => setSidebarOpen(false)}
                    className={`flex items-center gap-3 mx-2 px-3 py-2 rounded-lg text-sm transition-all ${
                      active
                        ? 'bg-white/10 border-l-2 border-[#C4994A] text-white font-medium pl-[10px]'
                        : 'text-white/50 hover:text-white hover:bg-white/5'
                    }`}>
                    <Icon />
                    {item.label}
                  </Link>
                )
              })}
            </div>
          ))}
        </nav>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-white/10 flex-shrink-0">
          <div className="flex items-center gap-3 mb-2">
            <div className="h-8 w-8 rounded-full bg-white/10 flex items-center justify-center text-white text-xs font-semibold flex-shrink-0">
              {initials}
            </div>
            <div className="overflow-hidden flex-1 min-w-0">
              <p className="text-white/80 text-xs font-medium truncate">{user?.name || user?.email}</p>
              {user?.name && <p className="text-white/40 text-xs truncate">{user.email}</p>}
            </div>
          </div>
          <button onClick={logout} className="text-white/40 text-xs hover:text-white transition-colors">
            {coachView ? 'Close view' : 'Sign out'}
          </button>
        </div>
      </aside>

      {/* Overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0 overflow-auto border-l border-stone-200">
        {/* Mobile topbar */}
        <div className="lg:hidden flex items-center gap-3 px-4 py-3 bg-[#F7F5F0] border-b border-stone-200">
          <button onClick={() => setSidebarOpen(true)} className="text-stone-600">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <span className="font-semibold text-stone-800 text-sm">{client?.display_name || 'RootsTalk'}</span>
        </div>

        {coachView && (
          <div className="sticky top-0 z-20 flex items-center justify-between gap-3 px-4 py-2 bg-purple-700 text-white text-sm">
            <div className="flex items-center gap-2 min-w-0">
              <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
              </svg>
              <span className="truncate">
                <span className="font-semibold">Coach view</span>
                {' · read-only · changes will not be saved'}
              </span>
            </div>
            <button
              onClick={logout}
              className="flex-shrink-0 px-2 py-0.5 rounded bg-purple-800 hover:bg-purple-900 text-white text-xs"
            >
              Close view
            </button>
          </div>
        )}
        <CoachingAccessBanner coachingAccess={client?.coaching_access} />
        <FeatureExpiringSoonBanner client={client} />
        <main className="flex-1 p-6 bg-[#F7F5F0]">
          {children}
        </main>
      </div>
    </div>
  )
}


// 2026-10-16 — GRACE days-remaining + ARCHIVED banners. Rendered
// above the main content for coaching workspaces. Absent for real
// clients (coaching_access undefined).
function CoachingAccessBanner({
  coachingAccess,
}: {
  coachingAccess: CPClient['coaching_access'] | undefined
}) {
  if (!coachingAccess) return null
  const { state, grace_ends_at } = coachingAccess

  if (state === 'GRACE' && grace_ends_at) {
    const now = new Date()
    const end = new Date(grace_ends_at)
    const msLeft = Math.max(0, end.getTime() - now.getTime())
    const daysLeft = Math.ceil(msLeft / (1000 * 60 * 60 * 24))
    return (
      <div className="bg-blue-50 border-b border-blue-200 px-6 py-2 text-sm text-blue-900">
        <strong>Coaching session complete.</strong>{' '}
        {daysLeft > 0
          ? `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} of practice access remaining.`
          : 'Practice access ends today.'}{' '}
        Your certification is on record.
      </div>
    )
  }

  if (state === 'ARCHIVED') {
    return (
      <div className="bg-slate-100 border-b border-slate-300 px-6 py-2 text-sm text-slate-800">
        <strong>Archive mode.</strong> This is your coaching workspace archive — read-only. Your certification remains valid.
      </div>
    )
  }

  return null
}


// 2026-11-22 — Expiring Soon banner for paid Feature Access add-ons.
// Shown at ≤7 days from access_until per the spec addendum §2.
// Separate from CoachingAccessBanner because the two can coexist.
function FeatureExpiringSoonBanner({ client }: { client: CPClient | null }) {
  if (!client) return null
  const items: { label: string; days: number; expiresAt: string | null }[] = []
  if (
    client.messaging_enabled
    && typeof client.messaging_days_remaining === 'number'
    && client.messaging_days_remaining <= 7
  ) {
    items.push({
      label: 'Messaging Module',
      days: client.messaging_days_remaining,
      expiresAt: client.messaging_expires_at ?? null,
    })
  }
  if (
    client.touchpoints_enabled
    && typeof client.touchpoints_days_remaining === 'number'
    && client.touchpoints_days_remaining <= 7
  ) {
    items.push({
      label: 'Subscription Touchpoints',
      days: client.touchpoints_days_remaining,
      expiresAt: client.touchpoints_expires_at ?? null,
    })
  }
  if (items.length === 0) return null
  return (
    <div className="bg-amber-50 border-b border-amber-200 px-6 py-2 text-sm text-amber-900">
      {items.map((i, idx) => (
        <span key={i.label}>
          {idx > 0 && ' · '}
          <strong>{i.label}</strong> access expires {
            i.days <= 0 ? 'today' : `in ${i.days} ${i.days === 1 ? 'day' : 'days'}`
          }. Contact your Neytiri representative to continue.
        </span>
      ))}
    </div>
  )
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// What a proposal card shows besides the summary: numbered rows with the engine's figures, the week
// strip, the title and the label. Everything here is formatting: no number is made up, each comes from a plan the engine built.
import type { PlannedExercise, PoolMove, SessionPlan, WeekPlan } from '../types'
import type { ProposalRow, WeekPreviewDay } from '../m2'
import { POOL_BY_ID } from '../pool'
import { estimateMinutes } from '../generate/time'
import { WEEKDAY_SHORT, dayMinutes, dayTitle, runMinutes, runName } from './describe'

export type WeightUnit = 'kg' | 'lb'
const LB_PER_KG = 2.2046226218
const LOWER = ['squat', 'hinge', 'lunge']

/** A load in the person's unit: "26", "7.5", "57.3". */
export function fmtLoad(kg: number, unit: WeightUnit): string {
  const v = unit === 'lb' ? Math.round(kg * LB_PER_KG * 10) / 10 : Math.round(kg * 100) / 100
  return String(v)
}

/** "92.5 kg × 5": a best set in the person's unit (the sentence quotes it, so the number is the engine's). */
export const fmtBest = (b: { loadKg: number; reps?: number }, unit: WeightUnit): string => `${fmtLoad(b.loadKg, unit)} ${unit}${b.reps ? ` × ${b.reps}` : ''}`

export interface Best { loadKg: number; reps?: number }

/** The heaviest set the person has done on each move: the one a "PR" egg is measured against. */
export function bestsOf(history: readonly { moveId: string; sets: { loadKg?: number; reps?: number }[] }[]): Map<string, Best> {
  const out = new Map<string, Best>()
  for (const p of history) {
    for (const s of p.sets) {
      if (!(typeof s.loadKg === 'number' && s.loadKg > 0)) continue
      const cur = out.get(p.moveId)
      if (!cur || s.loadKg > cur.loadKg || (s.loadKg === cur.loadKg && (s.reps ?? 0) > (cur.reps ?? 0))) out.set(p.moveId, { loadKg: s.loadKg, ...(s.reps !== undefined ? { reps: s.reps } : {}) })
    }
  }
  return out
}

const repsText = (r: [number, number]): string => (r[0] === r[1] ? String(r[1]) : `${r[0]}-${r[1]}`)

/** "4 × 5 · +7.5 KG", "3 × 30 S", "3 × 8 · 26 KG": the engine's figures for one row, in the person's unit. */
export function figureOf(it: PlannedExercise, unit: WeightUnit, move: PoolMove | undefined = POOL_BY_ID.get(it.moveId)): string | undefined {
  const parts: string[] = []
  if (it.holdSec !== undefined && !it.reps) parts.push(`${it.sets} × ${it.holdSec} S`)
  else if (it.reps) parts.push(`${it.sets} × ${repsText(it.reps)}`)
  if (typeof it.loadKg === 'number' && it.loadKg > 0) parts.push(`${move?.measure === 'added_load_reps' ? '+' : ''}${fmtLoad(it.loadKg, unit)} ${unit.toUpperCase()}`)
  else if (it.loadKg === 'calibrate') parts.push('FIND YOUR WEIGHT')
  return parts.length ? parts.join(' · ') : undefined
}

/** What a session trains, in one word for the card title: "Upper", "Lower", "Full body", "Push". */
export function focusWord(items: readonly PlannedExercise[], pool: ReadonlyMap<string, PoolMove> = POOL_BY_ID): string {
  const has = { lower: false, push: false, pull: false, core: false, cond: false }
  for (const it of items) {
    if (it.role === 'warmup') continue
    const p = pool.get(it.moveId)?.pattern
    if (!p) continue
    if (LOWER.includes(p)) has.lower = true
    else if (p === 'h_push' || p === 'v_push') has.push = true
    else if (p === 'h_pull' || p === 'v_pull') has.pull = true
    else if (p === 'core') has.core = true
    else if (p === 'conditioning') has.cond = true
  }
  const upper = has.push || has.pull
  if (has.lower && upper) return 'Full body'
  if (has.lower) return 'Lower'
  if (has.push && has.pull) return 'Upper'
  if (has.push) return 'Push'
  if (has.pull) return 'Pull'
  if (has.core) return 'Core'
  if (has.cond) return 'Conditioning'
  return 'Workout'
}

export interface SessionPreview { title: string; rows: ProposalRow[] }

/** The numbered rows of a session: name, figure, a gold egg when the load equals the best, a note for a swapped-in move. */
export function previewSession(
  plan: SessionPlan, o: { unit: WeightUnit; best?: ReadonlyMap<string, Best>; swappedFrom?: ReadonlyMap<string, string> },
): SessionPreview {
  const rows: ProposalRow[] = plan.items.filter((it) => it.role !== 'warmup').map((it) => {
    const mv = POOL_BY_ID.get(it.moveId)
    const best = o.best?.get(it.moveId)
    const figure = figureOf(it, o.unit, mv)
    const from = o.swappedFrom?.get(it.moveId)
    return {
      name: mv?.name ?? it.moveId, moveId: it.moveId,
      ...(figure ? { figure } : {}),
      ...(typeof it.loadKg === 'number' && best && Math.abs(best.loadKg - it.loadKg) < 0.011 ? { pr: true } : {}),
      ...(from ? { note: `swapped from ${from.toLowerCase()}` } : {}),
    }
  })
  const min = plan.estMin || estimateMinutes(plan)
  return { title: `${focusWord(plan.items)}, ${min} min`, rows }
}

/** The 7 days of a week as the strip shows them. A run day is "in Runr" unless the run is a bike, rowing or walking day. */
export function weekPreview(week: WeekPlan | undefined): WeekPreviewDay[] {
  if (!week) return []
  return [...week.days].sort((a, b) => a.weekday - b.weekday).map((d): WeekPreviewDay => {
    if (d.session) return { weekday: d.weekday, title: dayTitle(d), kind: 'session', minutes: dayMinutes(d) ?? 0 }
    if (d.run && d.type !== 'rest') return { weekday: d.weekday, title: runName(d.run), kind: 'run', minutes: runMinutes(d.run), ...(!d.run.modality ? { inRunr: true } : {}) }
    return { weekday: d.weekday, title: 'Rest', kind: 'rest' }
  })
}

/** Rows for a week or a program: "Mon · Lower body A" with its minutes, runs marked as done in Runr. */
export function weekRows(week: WeekPlan | undefined): ProposalRow[] {
  return weekPreview(week).filter((d) => d.kind !== 'rest').map((d) => {
    const lead = week?.days.find((x) => x.weekday === d.weekday)?.session?.label
    return {
      name: `${WEEKDAY_SHORT[d.weekday]} · ${d.kind === 'session' ? lead ?? d.title : d.title}`,
      ...(d.minutes ? { figure: `${d.minutes} MIN` } : {}),
      ...(d.inRunr ? { note: 'IN RUNR' } : {}),
    }
  })
}

const ARCHETYPE_TITLE = {
  hybrid: 'Hybrid strength', strength: 'Strength', hypertrophy: 'Muscle', general: 'General fitness', endurance: 'Endurance', calisthenics: 'Calisthenics',
} as const
export const programTitle = (archetype: keyof typeof ARCHETYPE_TITLE, weeks = 4): string => `${ARCHETYPE_TITLE[archetype] ?? 'Program'}, ${weeks} weeks`

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** "30 November" for 2026-11-30. */
export function dateWords(ymd: string): string {
  const [, m, d] = ymd.split('-').map(Number)
  return `${d} ${MONTHS[(m ?? 1) - 1]}`
}
/** The day after a YYYY-MM-DD date, as YYYY-MM-DD. */
export function nextDay(ymd: string): string {
  return new Date(Date.parse(`${ymd}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
}

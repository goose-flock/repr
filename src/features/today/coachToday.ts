// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Today with a coach: what the screen reads and the plain text it shows. No react-native imports, so
 * vitest runs it against the in-memory database.
 */
import type { CoachM2, TodayView, WeekTurn } from '../../coach/m2'
import { equipmentWord, sessionTitle } from '../../coach/ext/describe'
import { POOL_BY_ID } from '../../coach/pool'
import type { Equipment, PlannedExercise, SessionPlan } from '../../coach/types'
import type { Repos } from '../../data/repo'
import { loadText, type Unit } from './format'
import { loadToday, type TodayModel } from './model'
import { hasReserve } from '../session/coachSession'

export const MINUTE_CHOICES = [10, 15, 20, 30, 40] as const
/** A run can be cut to these (the engine keeps at least 10 minutes). */
export const RUN_MINUTE_CHOICES = [10, 15, 20, 30] as const
export const KV_WEEK_CARD = 'coach.weekCard'
export const KV_WEEK_CARD_SEEN = 'coach.weekCardSeen'

export interface TodayData {
  /** The manual-plan view's reading: the active session, last session, a manual program's next day. Always loaded. */
  m1: TodayModel
  unit: Unit
  /** Null when Today does not follow the coach: no coach program, a manual program is active, or the coach failed (`coachError`). */
  coach: { view: TodayView; card: WeekTurn | null } | null
  /** Set when there IS a coach program but reading it threw: Today shows the error with a retry, never the setup slab. */
  coachError?: string
}

export async function loadTodayData(repos: Repos, coach: CoachM2): Promise<TodayData> {
  const unit = (await repos.profile.getSettings()).weightUnit as Unit
  const m1 = await loadToday(repos, unit)
  if (!(await coach.hasProgram())) return { m1, unit, coach: null }
  // Today follows the program the user activated: a manual one wins over the coach's until the coach one is active again
  const active = await repos.programs.active()
  if (active && active.source !== 'coach') return { m1, unit, coach: null }
  try {
    const card = await loadWeekCard(repos, coach)
    const view = await coach.today()
    return { m1, unit, coach: { view, card } }
  } catch (e) {
    return { m1, unit, coach: null, coachError: e instanceof Error ? e.message : String(e) }
  }
}

type StoredCard = WeekTurn & { startedAt?: number }
interface SeenMarker { week: number; startedAt?: number }

/** The week card: runs the week turn once, keeps the result until "Got it", so leaving Today does not lose it. Both the kept card and the "seen" marker belong to one program, so a re-plan starts clean. */
export async function loadWeekCard(repos: Repos, coach: CoachM2): Promise<WeekTurn | null> {
  const startedAt = (await coach.program())?.startedAt
  const fresh = await coach.weekTurn()
  if (fresh) await repos.kv.set(KV_WEEK_CARD, { ...fresh, startedAt })
  const kept = fresh ? { ...fresh, startedAt } : await repos.kv.get<StoredCard | null>(KV_WEEK_CARD, null)
  if (!kept || kept.startedAt !== startedAt) return null
  const { startedAt: _drop, ...card } = kept
  void _drop
  const seen = await repos.kv.get<SeenMarker | null>(KV_WEEK_CARD_SEEN, null)
  return seen && seen.startedAt === startedAt && seen.week >= card.week ? null : card
}

export async function dismissWeekCard(repos: Repos, card: WeekTurn, coach: CoachM2): Promise<void> {
  const startedAt = (await coach.program())?.startedAt
  await repos.kv.set(KV_WEEK_CARD_SEEN, { week: card.week, startedAt })
}

/** "Week 1 done: 2 of 2 sessions, 2 runs." */
export function weekCardLine(t: WeekTurn): string {
  const runs = t.runsDone === 1 ? '1 run' : `${t.runsDone} runs`
  return `Week ${t.week + 1} done: ${t.done} of ${t.planned} ${t.planned === 1 ? 'session' : 'sessions'}, ${runs}.`
}

export const weekHeader = (v: TodayView): string => `Week ${v.weekIndex + 1} of 4`

/** The equipment today's work needs, for the "No ..." chips. Bodyweight needs nothing, so it is never listed. */
export function planEquipment(plan: SessionPlan): Equipment[] {
  const out: Equipment[] = []
  for (const it of plan.items) {
    if (it.role === 'warmup') continue
    for (const e of POOL_BY_ID.get(it.moveId)?.equipment ?? []) if (e !== 'none' && !out.includes(e)) out.push(e)
  }
  return out
}

export const withoutLabel = (es: readonly Equipment[]): string => `No ${es.map(equipmentWord).join(' or ')}`

/** "Ring dip day · 45 min": what the slab names. */
export function startFigure(plan: SessionPlan): string {
  return `${plan.source === 'generated' ? 'Guided workout' : sessionTitle(plan)} · ${plan.estMin} min`
}

const amount = (it: PlannedExercise): string =>
  it.holdSec ? `${it.sets} × ${it.holdSec} s` : it.reps ? `${it.sets} × ${it.reps[0] === it.reps[1] ? it.reps[0] : `${it.reps[0]}–${it.reps[1]}`}` : `${it.sets} sets`

export interface ItemLine { index: number; title: string; detail: string }

/** The exercises as the manual-plan view lists a plan: a name, then "3 × 6–8 · pick a weight · 2 in reserve". */
export function itemLines(plan: SessionPlan, unit: Unit): ItemLine[] {
  return plan.items.filter((i) => i.role !== 'warmup').map((it, i) => {
    const load = typeof it.loadKg === 'number' ? loadText(it.loadKg, unit) : it.loadKg === 'calibrate' ? 'pick a weight' : undefined
    return {
      index: i + 1,
      title: POOL_BY_ID.get(it.moveId)?.name ?? it.moveId,
      detail: [amount(it), load, hasReserve(it) ? `${it.rir} in reserve` : undefined].filter(Boolean).join(' · '),
    }
  })
}

export function planStats(plan: SessionPlan): { value: string; label: string }[] {
  const work = plan.items.filter((i) => i.role !== 'warmup')
  return [
    { value: String(plan.estMin), label: 'min' },
    { value: String(work.length), label: 'exercises' },
    { value: String(work.reduce((n, i) => n + i.sets, 0)), label: 'sets' },
  ]
}

export const READINESS_LABELS = ['Wrecked', 'Tired', 'Okay', 'Good', 'Great'] as const

/** The readiness the user tapped today, if any. */
export const readinessOf = (v: TodayView): number | undefined => v.constraints.find((c) => c.kind === 'readiness')?.readiness

/** "Next: Thursday, Ring dip day, 45 min", for the rest and done states. */
export function nextLineText(v: TodayView): string | undefined {
  const n = v.next
  if (!n) return undefined
  const day = n.daysAhead === 1 ? 'Tomorrow' : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][n.weekday]
  return `Next: ${day}, ${n.title}${n.kind === 'session' && n.minutes ? `, ${n.minutes} min` : ''}`
}

/** How a run zone should feel, for a run with no pace range (no benchmark run to set one from). */
export function effortCue(zone: number): string {
  if (zone <= 1) return 'Very easy. Walk-pace effort is fine.'
  if (zone === 2) return 'Talking pace: you could hold a conversation the whole way.'
  if (zone === 3) return 'Steady: comfortably hard, short sentences only.'
  if (zone === 4) return 'Hard: a few words at a time.'
  return 'All out in short bursts, with full recovery between.'
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * What a coached session shows on top of the plain session screen: the plan's cue and reps-in-reserve under
 * the exercise, a warm-up line above the first work set, and the per-exercise check-in after its last set. Pure functions on
 * the session's coach plan and the machine's plan, so vitest runs them without a phone.
 */
import { exerciseIdOfItem, poolMoveFor } from '../../coach/ext/ids'
import { POOL_BY_ID } from '../../coach/pool'
import type { Equipment, PlannedExercise, SessionPlan } from '../../coach/types'
import type { BlockSpec } from '../../ui/logic'
import type { Plan, PlanBlock, Slot } from './machine'

/** The coach plan a session was started from, or null for every other session. */
export function parseCoachPlan(json: string | undefined | null): SessionPlan | null {
  if (!json) return null
  try {
    const p = JSON.parse(json) as SessionPlan
    return p && Array.isArray(p.items) ? p : null
  } catch {
    return null
  }
}

/** The planned work item an exercise row was started from. */
export function plannedItemFor(plan: SessionPlan | null, exerciseId: string): PlannedExercise | undefined {
  if (!plan) return undefined
  return plan.items.find((it) => it.role !== 'warmup' && exerciseIdOfItem(it) === exerciseId)
}

/** The pool move id of an exercise row, for swap options and the chat. */
export function coachMoveId(exerciseId: string): string | undefined {
  return poolMoveFor(exerciseId)?.id
}

const range = (it: PlannedExercise): string =>
  it.holdSec ? `${it.holdSec} s` : it.reps ? (it.reps[0] === it.reps[1] ? String(it.reps[0]) : `${it.reps[0]}–${it.reps[1]}`) : ''

/** "Warm-up: 2 × 2-3 ring dips, easy". Empty when the lift has no warm-up in the plan. */
export function warmupLine(plan: SessionPlan | null, exerciseId: string): string {
  if (!plan) return ''
  const at = plan.items.findIndex((it) => it.role !== 'warmup' && exerciseIdOfItem(it) === exerciseId)
  if (at <= 0) return ''
  const parts: string[] = []
  for (let i = at - 1; i >= 0 && plan.items[i]!.role === 'warmup'; i--) {
    const it = plan.items[i]!
    const name = (POOL_BY_ID.get(it.moveId)?.name ?? it.moveId).toLowerCase()
    parts.unshift(`${it.sets} × ${range(it)} ${name}${typeof it.loadKg === 'number' ? ` at ${it.loadKg} kg` : ''}`.replace('  ', ' '))
  }
  return parts.length ? `Warm-up: ${parts.join('; ')}, easy` : ''
}

/** Reps in reserve mean something for lifts; mobility and timed work have no reps to leave. */
export function hasReserve(item: PlannedExercise): boolean {
  if (!(item.rir >= 1)) return false
  const m = POOL_BY_ID.get(item.moveId)
  return !(m && (m.measure === 'duration' || m.pattern === 'mobility'))
}

/** "leave 2 in the tank", from the plan's reps in reserve; nothing for an all-out or unset target. */
export function tankLine(item: PlannedExercise | undefined): string {
  if (!item || !hasReserve(item)) return ''
  return `${item.rir} in reserve`
}

/** True when `slot` is the last work set of its exercise and every work set of it is logged: the moment for the check-in. */
export function isLastWorkSet(plan: Plan, slot: Slot | null): boolean {
  if (!slot || slot.warmup) return false
  const mine = plan.slots.filter((s) => s.exerciseRowId === slot.exerciseRowId && !s.warmup)
  return mine.length > 0 && mine.every((s) => s.done)
}

/** Work sets of an exercise row that are not logged yet. */
export function unloggedSets(plan: Plan, exerciseRowId: string): number {
  return plan.slots.filter((s) => s.exerciseRowId === exerciseRowId && !s.warmup && !s.done).length
}

/**
 * Whether a coached session may offer added load on bodyweight moves. The coach only adds load for a user who listed something to
 * add it with (the engine's canAddLoad); a bar-and-rings user with no weights is not offered "+10 kg belt".
 */
export function canAddLoadWith(equipment: readonly Equipment[]): boolean {
  return equipment.some((e) => e === 'dumbbells' || e === 'kettlebell' || e === 'barbell')
}

/**
 * The block header's spec with the plan's own rep target ("3 × 5–8") on a coached straight-sets block: the header says what the
 * coach asked for, not the reps now sitting in the rows (which follow the user's edits). Any other block keeps its own spec.
 */
export function plannedBlockSpec(block: Pick<PlanBlock, 'kind' | 'spec' | 'exercises'>, plan: SessionPlan | null): BlockSpec | null {
  const spec = block.spec
  if (!spec || spec.kind !== 'straight' || block.kind !== 'straight' || block.exercises.length !== 1) return spec
  const it = plannedItemFor(plan, block.exercises[0]!.exerciseId)
  if (!it || it.holdSec || !it.reps) return spec
  return { ...spec, reps: range(it) }
}

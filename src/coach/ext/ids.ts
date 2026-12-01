// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Which pool move a data-layer exercise id stands for, outside a coach instance (the session screen needs it to show a plan's
// cue and warm-up). The same rule index.ts uses: a catalog id that names one move, a ladder step ('step:<key>'), or a pool id.
import { POOL } from '../pool'
import type { PlannedExercise, PoolMove } from '../types'

const catalogCount = new Map<string, number>()
for (const m of POOL) if (m.catalogId) catalogCount.set(m.catalogId, (catalogCount.get(m.catalogId) ?? 0) + 1)
const byCatalog = new Map(POOL.filter((m) => m.catalogId && catalogCount.get(m.catalogId) === 1).map((m) => [m.catalogId!, m]))
const byId = new Map(POOL.map((m) => [m.id, m]))
const byStep = new Map(POOL.filter((m) => m.ladder).map((m) => [m.ladder!.stepKey, m]))

export function poolMoveFor(exerciseId: string): PoolMove | undefined {
  if (exerciseId.startsWith('step:')) return byStep.get(exerciseId.slice(5))
  return byCatalog.get(exerciseId) ?? byId.get(exerciseId)
}

/** The data-layer exercise id a planned item is logged under (see createCoachCore's exerciseIdOf). */
export function exerciseIdOfItem(it: PlannedExercise): string {
  return it.catalogId && catalogCount.get(it.catalogId) === 1 ? it.catalogId : it.ladder ? `step:${it.ladder.stepKey}` : it.moveId
}

/** The one display name for a move a session row names: the pool name when the catalog id (or pool id) is a coach move. */
export function coachNameFor(id: string): string | undefined {
  return poolMoveFor(id)?.name
}

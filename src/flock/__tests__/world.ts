// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { bundledCatalog } from '../../data/catalog/bundled'
import { loadCatalog } from '../../data/catalog/loader'
import { seedExercises } from '../../data/catalog/seed'
import { setup } from '../../data/__tests__/helpers'
import { createCoachM2 } from '../../coach/m2'
import type { Assessment, Goal } from '../../coach/types'
import { REPR_RUN_EXERCISE_ID, RUNR_SOURCE, runCompletedId, type RunCompletedEvent, type RunPlan } from '@goose/flock-events'

export const MON = Date.UTC(2026, 10, 9, 7)
export const DAY = 86_400_000
const goal: Goal = { archetype: 'hybrid' }
const hybrid: Assessment = {
  level: 'intermediate', equipment: ['rings', 'pullup_bar', 'jump_rope'], daysPerWeek: 4, minutesPerSession: 50, limits: [],
  benchmarks: [
    { moveId: 'handstand-push-up', reps: 5, at: MON }, { moveId: 'ring-pull-up', reps: 8, at: MON }, { moveId: 'ring-dip', reps: 8, at: MON },
    { moveId: 'bodyweight-squat', reps: 30, at: MON }, { moveId: 'plank', holdSec: 60, at: MON },
  ],
  run: { continuousMin: 20, weeklyMin: 40, easyPaceSecPerKm: 360 },
}

/** Repr with a coach program, the catalog seeded, and a clock the test moves. */
export async function world(seeded = true) {
  const { repos } = await setup()
  if (seeded) await seedExercises(repos.exercises, await loadCatalog({ bundled: bundledCatalog }))
  let clock = MON
  const coach = createCoachM2(repos, { now: () => clock, utcOffsetMin: 0 })
  await coach.plan(goal, hybrid, { seed: 7 })
  return { repos, coach, at: (d: number, ms = 0) => { clock = MON + d * DAY + ms }, now: () => clock }
}
export type World = Awaited<ReturnType<typeof world>>

/** The first day (0..6 after Monday) whose today() is `kind`. */
export async function dayOf(w: World, kind: 'session' | 'run' | 'rest', from = 0): Promise<number> {
  for (let d = from; d < 7; d++) {
    w.at(d)
    if ((await w.coach.today()).day.kind === kind) return d
  }
  throw new Error(`no ${kind} day in the week`)
}

/** A valid runr.run.completed for run `id`, started at `startedAt`. */
export function runCompleted(id: string, startedAt: number, o: { planned?: RunPlan; feel?: 'right' | 'too_hard'; programDayId?: string } = {}): RunCompletedEvent {
  return {
    v: 1, type: 'runr.run.completed', id: runCompletedId(id), source: RUNR_SOURCE, issuedAt: startedAt + 3_600_000,
    session: {
      source: RUNR_SOURCE, externalId: id, name: 'Morning run', startedAt, durationSec: 1900,
      ...(o.feel ? { feel: o.feel } : {}), ...(o.programDayId ? { programDayId: o.programDayId } : {}),
      exercises: [{ exerciseId: REPR_RUN_EXERCISE_ID, sets: [{ distanceM: 5000, durationSec: 1800 }] }],
    },
    run: { id, distanceM: 5000, movingSec: 1800, elapsedSec: 1900, avgPaceSecPerKm: 360, elevationGainM: null, avgHeartRate: null, caloriesKcal: null, splits: [], ...(o.planned ? { planned: o.planned } : {}) },
  }
}

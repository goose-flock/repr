// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Time estimate and time fitting (docs/COACH.md 4.6). Pure.
import type { PlannedExercise, SessionPlan } from '../types';

export const WARMUP_SEC = 300;
export const SEC_PER_REP = 3.5;
export const CHANGEOVER_SEC = 45;

function workSec(e: PlannedExercise): number {
  if (e.holdSec) return e.holdSec;
  if (e.reps) return ((e.reps[0] + e.reps[1]) / 2) * SEC_PER_REP;
  return 30;
}

/** Warmup + per set (work + rest) + 45 s per exercise change. Supersets share one rest per round. */
export function estimateSeconds(items: PlannedExercise[]): number {
  // warm-up sets (a ramp per lift) are part of the flat five minutes, as in the generator's estimate
  let total = WARMUP_SEC;
  const done = new Set<string>();
  for (const e of items) {
    if (e.role === 'warmup') continue;
    if (e.group) {
      if (done.has(e.group)) continue;
      done.add(e.group);
      const mates = items.filter((x) => x.group === e.group);
      const rounds = Math.max(...mates.map((x) => x.sets));
      const perRound = mates.reduce((a, x) => a + workSec(x), 0) + Math.max(...mates.map((x) => x.restSec));
      total += rounds * perRound + CHANGEOVER_SEC * mates.length;
      continue;
    }
    total += e.sets * (workSec(e) + e.restSec) + CHANGEOVER_SEC;
  }
  return total;
}

export function estimateSessionMinutes(plan: Pick<SessionPlan, 'items'>): number {
  return Math.ceil(estimateSeconds(plan.items) / 60);
}

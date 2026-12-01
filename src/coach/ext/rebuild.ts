// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Sessions rebuilt from the pool for a day the program did not plan that way: a retyped day (ext/retype.ts) and an away week
// (ext/away.ts). They use the guided generator, limited to the patterns the day should train, so the moves, sets, reps and
// rest come from the same rules as everything else. Loads start from the benchmarks; planToday overlays the person's own
// state on the day when it is read.
import type { Assessment, CoachState, PlannedExercise, Pattern, PoolMove, Program, SessionPlan } from '../types'
import type { RetypeFocus } from '../m2'
import { generateSession } from '../generate/session'
import { hashSeed } from '../generate/rng'
import { DELOAD_RIR_ADD, DELOAD_SET_FACTOR } from '../rules/goals'
import type { WeekIdx } from '../generate/exercise'
import type { OverrideEnv } from './overrides'

const CORE: Pattern[] = ['core']
export const FOCUS_PATTERNS: Record<RetypeFocus, Pattern[]> = {
  upper: ['h_push', 'v_push', 'h_pull', 'v_pull', ...CORE],
  lower: ['squat', 'hinge', 'lunge', ...CORE],
  full: ['squat', 'hinge', 'h_push', 'h_pull', 'v_pull', 'v_push', ...CORE],
  push: ['h_push', 'v_push'],
  pull: ['h_pull', 'v_pull', ...CORE],
  legs: ['squat', 'hinge', 'lunge', ...CORE],
}
export const FOCUS_LABEL: Record<RetypeFocus, string> = {
  upper: 'Upper body', lower: 'Lower body', full: 'Full body', push: 'Push', pull: 'Pull', legs: 'Legs',
}
/** A day with these focuses is a heavy leg day: the next day is not another one. */
export const isHeavyFocus = (f: RetypeFocus): boolean => f === 'lower' || f === 'legs' || f === 'full'

const LOWER: Pattern[] = ['squat', 'hinge', 'lunge']

/** What a session trains, as a retype focus: used to hand a day's old type to the neighbour it trades with. */
export function focusOfPlan(plan: SessionPlan, pool: ReadonlyMap<string, PoolMove>): RetypeFocus {
  let lower = false, push = false, pull = false
  for (const it of plan.items) {
    if (it.role === 'warmup') continue
    const p = pool.get(it.moveId)?.pattern
    if (!p) continue
    if (LOWER.includes(p)) lower = true
    else if (p === 'h_push' || p === 'v_push') push = true
    else if (p === 'h_pull' || p === 'v_pull') pull = true
  }
  if (lower && (push || pull)) return 'full'
  if (lower) return 'lower'
  if (push && pull) return 'upper'
  if (push) return 'push'
  if (pull) return 'pull'
  return 'full'
}

export function emptyState(): CoachState {
  return {
    moves: {}, weeklySets: {} as CoachState['weeklySets'], fatigue: { signals: [] }, run: { weeklyMinTarget: 0, lastWeekMin: 0 },
    exclusions: [], level: {} as CoachState['level'],
  }
}

/** The deload week's version of a session: fewer sets, easier effort, the same weights. */
export function deloadSession(s: SessionPlan): SessionPlan {
  return {
    ...s,
    items: s.items.map((it) => (it.role === 'warmup' ? it : {
      ...it, sets: Math.max(1, Math.round(it.sets * DELOAD_SET_FACTOR.intermediate)), rir: Math.min(5, it.rir + DELOAD_RIR_ADD), deload: true,
    })),
  }
}

export function rebuildSession(o: {
  program: Program; assessment: Assessment; env: OverrideEnv; patterns: readonly Pattern[]; wi: WeekIdx; id: string; tag: string; label?: string
}): SessionPlan {
  const plan = generateSession(o.program.goal, o.assessment, emptyState(), undefined, {
    pool: o.env.pool, ladders: o.env.ladders, seed: hashSeed(o.program.seed, 'rebuild', o.tag), now: o.program.startedAt, history: [], patterns: o.patterns,
  })
  const { explanation: _dropped, ...rest } = plan
  void _dropped
  const base: SessionPlan = { ...rest, id: o.id, source: 'program', ...(o.label ? { label: o.label } : {}) }
  return o.wi === 3 ? deloadSession(base) : base
}

export const itemsOfWork = (items: readonly PlannedExercise[]): PlannedExercise[] => items.filter((i) => i.role !== 'warmup')

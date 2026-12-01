// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Test fixtures: a small hand-tagged pool (the real one is src/coach/pool.ts), the ladders including the ones the coach
// needs next (rows, hinge, L-sit, rope), and a set of athletes. Isolation moves use pattern 'carry', which no template asks for;
// they are only reachable through a muscle-group request (calves, arms, emphasis).
import { COACH_LADDERS } from '../../ladders'
import { POOL as COACH_POOL } from '../../pool'
import type {
  Assessment, CoachState, Equipment, Goal, Level, MuscleGroup, Pattern, PoolMove,
} from '../../types'

// The ladders and the pool moved to src/coach/ladders.ts and pool.ts; the generate tests run against the real ones.
export const LADDERS_X = COACH_LADDERS
export const POOL: PoolMove[] = [...COACH_POOL]

// ---- athletes ----

export interface Athlete { name: string; goal: Goal; assessment: Assessment }
const base = (a: Partial<Assessment> & Pick<Assessment, 'level' | 'equipment' | 'daysPerWeek' | 'minutesPerSession'>): Assessment => ({
  limits: [], benchmarks: [], ...a,
})

export const ATHLETES: Athlete[] = [
  {
    name: 'hybrid athlete (rings, bodyweight, no barbell)',
    goal: { archetype: 'hybrid' },
    assessment: base({
      level: 'intermediate', equipment: ['rings', 'pullup_bar', 'jump_rope'], daysPerWeek: 4, minutesPerSession: 45,
      benchmarks: [
        { moveId: 'handstand-push-up', reps: 5, at: 0 }, { moveId: 'ring-pull-up', reps: 8, at: 0 }, { moveId: 'ring-dip', reps: 8, at: 0 },
        { moveId: 'bodyweight-squat', reps: 30, at: 0 }, { moveId: 'plank', holdSec: 60, at: 0 },
      ],
      run: { continuousMin: 20, weeklyMin: 40, easyPaceSecPerKm: 360 },
    }),
  },
  { name: 'true beginner, no equipment', goal: { archetype: 'general' }, assessment: base({ level: 'beginner', equipment: ['none'], daysPerWeek: 3, minutesPerSession: 30 }) },
  {
    name: 'barbell gym lifter',
    goal: { archetype: 'strength' },
    assessment: base({
      level: 'intermediate', equipment: ['full_gym' as Equipment], daysPerWeek: 4, minutesPerSession: 75, bodyweightKg: 82,
      benchmarks: [{ moveId: 'back-squat', loadKg: 100, reps: 5, at: 0 }, { moveId: 'bench-press', loadKg: 70, reps: 5, at: 0 }, { moveId: 'deadlift', loadKg: 120, reps: 5, at: 0 }],
    }),
  },
  {
    name: 'home hypertrophy, dumbbells and bench',
    goal: { archetype: 'hypertrophy', emphasis: ['chest', 'back'] },
    assessment: base({ level: 'intermediate', equipment: ['dumbbells', 'bench'], daysPerWeek: 5, minutesPerSession: 45 }),
  },
  {
    name: 'endurance runner, bands only',
    goal: { archetype: 'endurance', run: { distanceKm: 21.1 } },
    assessment: base({ level: 'intermediate', equipment: ['bands'], daysPerWeek: 5, minutesPerSession: 30, run: { continuousMin: 40, weeklyMin: 150, easyPaceSecPerKm: 330 } }),
  },
  {
    name: 'hybrid with an avoid-knee limit',
    goal: { archetype: 'hybrid' },
    assessment: base({
      level: 'intermediate', equipment: ['dumbbells', 'bench', 'pullup_bar', 'kettlebell'], daysPerWeek: 5, minutesPerSession: 60,
      limits: [{ area: 'knee', severity: 'avoid' }], run: { continuousMin: 25, weeklyMin: 60, easyPaceSecPerKm: 345 },
    }),
  },
  {
    name: 'calisthenics, muscle-up goal',
    goal: { archetype: 'calisthenics', skill: { ladderId: 'pull-to-muscle-up', stepKey: 'muscle-up' } },
    assessment: base({
      level: 'intermediate', equipment: ['pullup_bar', 'rings', 'dip_bars', 'box'], daysPerWeek: 4, minutesPerSession: 60,
      benchmarks: [{ moveId: 'pull-up', reps: 10, at: 0 }],
    }),
  },
  {
    name: 'run/walk beginner hybrid, careful shoulder',
    goal: { archetype: 'hybrid' },
    assessment: base({
      level: 'beginner', equipment: ['dumbbells', 'bench'], daysPerWeek: 3, minutesPerSession: 40,
      limits: [{ area: 'shoulder', severity: 'careful' }], run: { continuousMin: 3, weeklyMin: 20 },
    }),
  },
  {
    name: 'advanced hybrid, six days, short sessions',
    goal: { archetype: 'hybrid' },
    assessment: base({ level: 'advanced', equipment: ['full_gym' as Equipment], daysPerWeek: 6, minutesPerSession: 20, run: { continuousMin: 45, weeklyMin: 180, easyPaceSecPerKm: 300 } }),
  },
]

// ---- coach state ----

export const LEVELS: Pattern[] = ['squat', 'hinge', 'lunge', 'h_push', 'v_push', 'h_pull', 'v_pull', 'core', 'carry', 'jump', 'conditioning', 'mobility']

export function emptyState(level: Level, groups: Partial<Record<MuscleGroup, { target: number; done: number }>> = {}): CoachState {
  const all: MuscleGroup[] = ['chest', 'back', 'delts', 'biceps', 'triceps', 'quads', 'hamstrings', 'glutes', 'calves', 'abs']
  return {
    moves: {},
    weeklySets: Object.fromEntries(all.map((g) => [g, groups[g] ?? { target: 10, done: 0 }])) as CoachState['weeklySets'],
    fatigue: { signals: [] },
    run: { weeklyMinTarget: 0, lastWeekMin: 0 },
    exclusions: [],
    level: Object.fromEntries(LEVELS.map((p) => [p, level])) as Record<Pattern, Level>,
  }
}

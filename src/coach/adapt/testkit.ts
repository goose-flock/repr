// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Fixtures for the adaptation tests: a hybrid athlete, plus a few loaded moves.
import { expect } from 'vitest';
import { COACH_LADDERS } from '../ladders';
import type {
  Adaptation, Assessment, Block, CheckIn, CoachState, Level, MoveState, MuscleGroup, Pattern, Performance, PlannedExercise, Program, SessionPlan,
} from '../types';
import { makeEnv, type MoveInfo } from './env';
import { MAX_EXPLANATION_CHARS } from './explain';
import { MUSCLE_GROUPS } from '../rules/goals';

const m = (x: Partial<MoveInfo> & Pick<MoveInfo, 'id' | 'name' | 'pattern'>): MoveInfo => ({
  measure: 'bodyweight', region: 'upper', incrementKg: 2.5, stresses: [], fatigueCost: 2, primary: [], secondary: [], ...x,
});

export const MOVES: MoveInfo[] = [
  m({ id: 'ring-pull-up', name: 'ring pull-up', pattern: 'v_pull', ladder: { id: 'pull-to-muscle-up', stepKey: 'pull-up' }, stresses: ['shoulder', 'elbow'], fatigueCost: 3, primary: ['back'], secondary: ['biceps'], canAddLoad: true }),
  m({ id: 'inverted-row', name: 'inverted row', pattern: 'h_pull', ladder: { id: 'pull-to-muscle-up', stepKey: 'inverted-row' }, stresses: ['elbow'], primary: ['back'], secondary: ['biceps'] }),
  m({ id: 'ring-dip', name: 'ring dip', pattern: 'h_push', ladder: { id: 'dip', stepKey: 'ring-dip' }, stresses: ['shoulder', 'elbow'], fatigueCost: 3, primary: ['chest', 'triceps'], secondary: ['delts'] }),
  m({ id: 'bar-dip', name: 'bar dip', pattern: 'h_push', ladder: { id: 'dip', stepKey: 'bar-dip' }, stresses: ['shoulder', 'elbow'], fatigueCost: 3, primary: ['chest', 'triceps'] }),
  m({ id: 'push-up', name: 'push-up', pattern: 'h_push', ladder: { id: 'push-to-handstand-push', stepKey: 'push-up' }, stresses: ['wrist'], primary: ['chest', 'triceps'], secondary: ['delts'] }),
  m({ id: 'hspu', name: 'handstand push-up', pattern: 'v_push', ladder: { id: 'push-to-handstand-push', stepKey: 'pike-push-up' }, stresses: ['shoulder', 'wrist'], fatigueCost: 3, primary: ['delts', 'triceps'] }),
  m({ id: 'plank', name: 'plank', pattern: 'core', measure: 'hold', ladder: { id: 'plank-hollow', stepKey: 'plank' }, holdTargetSec: 60, startHoldSec: 20, primary: ['abs'], fatigueCost: 1 }),
  m({ id: 'air-squat', name: 'air squat', pattern: 'squat', region: 'lower', ladder: { id: 'squat-to-pistol', stepKey: 'bodyweight-squat' }, stresses: ['knee'], primary: ['quads', 'glutes'] }),
  m({ id: 'goblet-squat', name: 'goblet squat', pattern: 'squat', region: 'lower', measure: 'load', stresses: ['knee'], primary: ['quads', 'glutes'] }),
  m({ id: 'back-squat', name: 'back squat', pattern: 'squat', region: 'lower', measure: 'load', stresses: ['knee', 'lower_back'], fatigueCost: 3, primary: ['quads', 'glutes'] }),
  m({ id: 'rdl', name: 'romanian deadlift', pattern: 'hinge', region: 'lower', measure: 'load', stresses: ['lower_back', 'hip'], fatigueCost: 3, primary: ['hamstrings', 'glutes'] }),
  m({ id: 'bench-press', name: 'bench press', pattern: 'h_push', measure: 'load', stresses: ['shoulder'], fatigueCost: 3, primary: ['chest', 'triceps'] }),
  m({ id: 'db-curl', name: 'dumbbell curl', pattern: 'v_pull', measure: 'load', incrementKg: 2, primary: ['biceps'], fatigueCost: 1 }),
  m({ id: 'lateral-raise', name: 'lateral raise', pattern: 'v_push', measure: 'load', incrementKg: 1, primary: ['delts'], fatigueCost: 1 }),
  m({ id: 'face-pull', name: 'face pull', pattern: 'h_pull', measure: 'load', primary: ['delts', 'back'], fatigueCost: 1 }),
  m({ id: 'calf-raise', name: 'calf raise', pattern: 'lunge', region: 'lower', measure: 'load', primary: ['calves'], fatigueCost: 1 }),
  m({ id: 'jump-rope', name: 'jump rope', pattern: 'conditioning', measure: 'duration', primary: [], fatigueCost: 1 }),
];

export const ENV = makeEnv(MOVES, COACH_LADDERS);
export const T0 = Date.UTC(2026, 10, 2, 8);      // Monday
export const DAY = 86_400_000;

export const ASSESSMENT: Assessment = {
  level: 'intermediate', equipment: ['rings', 'pullup_bar', 'jump_rope'], daysPerWeek: 4, minutesPerSession: 45,
  limits: [], benchmarks: [],
};

export function program(over: { level?: 'beginner' | 'intermediate' | 'advanced'; limits?: Assessment['limits']; slots?: string[]; archetype?: 'hybrid' | 'strength' } = {}): Program {
  const slots = (over.slots ?? ['ring-pull-up', 'ring-dip', 'hspu', 'back-squat', 'plank']).map((moveId, i) => ({
    id: `s${i}`, pattern: MOVES.find((x) => x.id === moveId)!.pattern as Pattern, role: 'main' as const, moveId, dayTemplate: 'A',
  }));
  const block: Block = {
    index: 0, levelAtStart: over.level ?? 'intermediate', slots,
    weeklySetTargets: Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, 8])) as Record<MuscleGroup, number>, weeks: [],
  };
  return {
    id: 'p1', goal: { archetype: over.archetype ?? 'hybrid' }, assessment: { ...ASSESSMENT, level: over.level ?? 'intermediate', limits: over.limits ?? [] },
    engineVersion: 'test', seed: 1, startedAt: T0, blocks: [block],
  };
}

export interface StateOver {
  moves?: Record<string, Partial<MoveState>>;
  level?: Partial<Record<Pattern, Level>>;
  weeklySets?: CoachState['weeklySets'];
  fatigue?: CoachState['fatigue'];
  exclusions?: CoachState['exclusions'];
  run?: CoachState['run'];
  weeklyDoneHistory?: CoachState['weeklyDoneHistory'];
}

export function state(over: StateOver = {}): CoachState {
  const moves: Record<string, MoveState> = {};
  for (const [id, x] of Object.entries(over.moves ?? {})) {
    moves[id] = { reps: [8, 12], hitStreak: 0, missStreak: 0, topStreak: 0, painAt: [], ...x, moveId: id };
  }
  const weeklySets = Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, { target: 8, done: 8 }])) as CoachState['weeklySets'];
  return {
    moves, weeklySets: over.weeklySets ?? weeklySets, fatigue: over.fatigue ?? { signals: [] },
    run: over.run ?? { weeklyMinTarget: 0, lastWeekMin: 0 }, exclusions: over.exclusions ?? [],
    level: (over.level ?? {}) as CoachState['level'],
    ...(over.weeklyDoneHistory ? { weeklyDoneHistory: over.weeklyDoneHistory } : {}),
  };
}

export const planned = (moveId: string, x: Partial<PlannedExercise> = {}): PlannedExercise => ({
  moveId, role: 'main', sets: 3, reps: [8, 12], rir: 2, restSec: 90, ...x,
});

export const perf = (p: PlannedExercise, sets: Performance['sets'] | number[], at = T0, sessionId = 's1'): Performance => ({
  sessionId, at, moveId: p.moveId, planned: p,
  sets: sets.map((s) => (typeof s === 'number' ? { reps: s, ...(typeof p.loadKg === 'number' ? { loadKg: p.loadKg } : {}) } : s)),
});

export const exerciseCheck = (moveId: string, x: Partial<CheckIn>, at = T0, sessionId = 's1'): CheckIn => ({
  at, scope: 'exercise', sessionId, moveId, soreness: [], source: 'tap', ...x,
});
export const sessionCheck = (x: Partial<CheckIn>, at = T0, sessionId = 's1'): CheckIn => ({ at, scope: 'session', sessionId, soreness: [], source: 'tap', ...x });
export const beforeCheck = (x: Partial<CheckIn>, at = T0): CheckIn => ({ at, scope: 'before', soreness: [], source: 'tap', ...x });

export const plan = (items: PlannedExercise[], budgetMin = 60): SessionPlan => ({ id: 'plan1', source: 'program', budgetMin, estMin: 0, items });

/** Every sentence: one sentence, within the limit, and every number in it is a number in its params. */
export function expectGoodExplanations(list: Adaptation[]) {
  for (const a of list) {
    const { text, params } = a.explanation;
    expect(text.length, text).toBeLessThanOrEqual(MAX_EXPLANATION_CHARS);
    expect(text.endsWith('.'), text).toBe(true);
    expect(text.slice(0, -1).includes('. '), text).toBe(false);
    const allowed = new Set<string>();
    for (const v of Object.values(params)) for (const n of String(v).match(/\d+(?:\.\d+)?/g) ?? []) allowed.add(n);
    for (const n of text.match(/\d+(?:\.\d+)?/g) ?? []) expect(allowed.has(n), `${n} in "${text}"`).toBe(true);
  }
}


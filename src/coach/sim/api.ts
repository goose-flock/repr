// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// What the simulator needs from the coach, written against docs/COACH.md section 3 and nothing else.
// The real engine (src/coach/engine.ts) and the local fake (fake-engine.ts) both satisfy CoachEngine, and
// engine-under-test.ts is the single place that chooses which one the property tests run.
import type {
  Adaptation, Assessment, BodyArea, Block, CheckIn, CoachState, Equipment, Explanation, Goal, MuscleGroup, Pattern,
  Performance, PlannedExercise, Program, RunPlan, RunResult, SessionPlan,
} from '../types';

export interface LadderLike {
  id: string;
  name: string;
  steps: { key: string; name: string; catalogId: string | null; note?: string }[];
}

/**
 * The part of a pool entry the athlete model and the property checks read. At integration, an adapter maps real
 * pool entries (src/coach/pool.ts) onto this; the simulator never imports the pool itself.
 * `moves(id)` must resolve every moveId the engine can put in a PlannedExercise, ladder step ids included.
 */
export interface SimMoveInfo {
  id: string;
  pattern: Pattern;
  equipment: Equipment[];
  primary: MuscleGroup[];
  secondary: MuscleGroup[];
  stresses: BodyArea[];
  fatigue: 1 | 2 | 3;
  /** How the set is measured: external load + reps, bodyweight reps, hold seconds, or a timed block. */
  measure: 'load_reps' | 'reps' | 'hold' | 'duration';
  /** Smallest load step in kg for load moves. */
  incrementKg?: number;
  /** Strength of this move relative to the pattern's reference lift (dumbbell moves are lower). */
  relStrength?: number;
  upper?: boolean;
}

export interface CreateProgramInput<P> {
  goal: Goal; assessment: Assessment; history: Performance[]; pool: P; ladders: LadderLike[]; seed: number;
}

export type TodayPlan = SessionPlan | RunPlan | { rest: Explanation };

export interface CoachEngine<P = unknown> {
  createProgram(i: CreateProgramInput<P>): Program;
  deriveState(program: Program, history: Performance[], runs: RunResult[], checkIns: CheckIn[]): CoachState;
  planToday(program: Program, state: CoachState, before?: CheckIn, now?: number): TodayPlan;
  generateSession(goal: Goal, assessment: Assessment, state: CoachState, before?: CheckIn): SessionPlan;
  adaptAfterSession(program: Program, state: CoachState, perf: Performance[], checkIns: CheckIn[]): Adaptation[];
  adaptWeek(program: Program, state: CoachState): Adaptation[];
  nextBlock(program: Program, state: CoachState): Block;
  estimateMinutes(plan: SessionPlan): number;
}

export interface SimWorld<P = unknown> {
  name: string;
  engine: CoachEngine<P>;
  pool: P;
  ladders: LadderLike[];
  moves: (moveId: string) => SimMoveInfo | undefined;
  /** Every move the pool can offer, so the balance check can tell which patterns a limit or equipment rules out. */
  allMoves: () => SimMoveInfo[];
  /**
   * Rungs between two steps of a ladder along the rungs this athlete can use (equipment, limits). Optional: without it
   * the property check counts rungs on the full ladder. A coach that skips a rung the athlete has no equipment for
   * still moves one rung for that athlete.
   */
  rungDistance?: (assessment: Assessment, ladderId: string, from: string, to: string) => number | undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Time. The simulation starts on a Monday 00:00 UTC so weekday arithmetic is unambiguous (0 = Monday).

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;
export const SIM_START = Date.UTC(2026, 10, 9); // Monday 2026-11-09

export function weekdayOf(ts: number): number {
  return (new Date(ts).getUTCDay() + 6) % 7;
}
export function dayIndexOf(startedAt: number, ts: number): number {
  return Math.floor((ts - startedAt) / DAY);
}
export function weekIndexOf(startedAt: number, ts: number): number {
  return Math.floor((ts - startedAt) / WEEK);
}

// ---------------------------------------------------------------------------------------------------------------
// Small shared helpers (kept dependency-free so the properties never trust the engine for their own measurements).

export const MUSCLES: MuscleGroup[] = [
  'chest', 'back', 'delts', 'biceps', 'triceps', 'quads', 'hamstrings', 'glutes', 'calves', 'abs',
];
export const LOWER: MuscleGroup[] = ['quads', 'hamstrings', 'glutes', 'calves'];
export const PUSH: Pattern[] = ['h_push', 'v_push'];
export const PULL: Pattern[] = ['h_pull', 'v_pull'];

export function emptyGroups(): Record<MuscleGroup, number> {
  return { chest: 0, back: 0, delts: 0, biceps: 0, triceps: 0, quads: 0, hamstrings: 0, glutes: 0, calves: 0, abs: 0 };
}

/** Epley, the estimator the doc's "e1RM" means throughout the simulator. */
export function e1rm(loadKg: number, reps: number): number {
  return reps <= 1 ? loadKg : loadKg * (1 + reps / 30);
}

export function hardSets(plan: SessionPlan): number {
  let n = 0;
  for (const it of plan.items) if (it.role !== 'warmup') n += it.sets;
  return n;
}

export function meanRir(plan: SessionPlan): number {
  let sets = 0, sum = 0;
  for (const it of plan.items) {
    if (it.role === 'warmup') continue;
    sets += it.sets;
    sum += it.sets * it.rir;
  }
  return sets ? sum / sets : 0;
}

/** The doc's 4.6 estimate, written independently: warmup + per set (work + rest) + 45 s per exercise change. */
export function estimateSessionMinutes(plan: SessionPlan): number {
  let sec = 5 * 60;
  for (const it of plan.items) {
    if (it.role === 'warmup') continue;
    const work = (it.holdSec ?? (it.reps ? ((it.reps[0] + it.reps[1]) / 2) * 3.5 : 30)) * (it.unilateral ? 2 : 1);
    sec += it.sets * (work + it.restSec) + 45;
  }
  return sec / 60;
}

/** Weighted lower-body hard sets (primary 1, secondary 0.5) and the heavy/light call the run-placement check uses. */
export function lowerBodyLoadOf(plan: SessionPlan, moves: SimWorld['moves']): 'none' | 'light' | 'heavy' {
  let weighted = 0;
  let heavyMain = false;
  for (const it of plan.items) {
    if (it.role === 'warmup') continue;
    const info = moves(it.moveId);
    if (!info) continue;
    const p = info.primary.some((g) => LOWER.includes(g));
    const s = info.secondary.some((g) => LOWER.includes(g));
    const w = p ? 1 : s ? 0.5 : 0;
    weighted += w * it.sets;
    if (p && it.role === 'main' && it.sets >= 3 && info.measure !== 'duration') heavyMain = true;
  }
  if (heavyMain || weighted >= 10) return 'heavy';
  return weighted >= 1 ? 'light' : 'none';
}

export function ladderOf(ladders: LadderLike[], id: string): LadderLike | undefined {
  return ladders.find((l) => l.id === id);
}
export function rungIndex(ladders: LadderLike[], ladderId: string, stepKey: string): number {
  return ladderOf(ladders, ladderId)?.steps.findIndex((s) => s.key === stepKey) ?? -1;
}

export function isRest(p: TodayPlan): p is { rest: Explanation } {
  return 'rest' in p;
}
export function isSession(p: TodayPlan): p is SessionPlan {
  return 'items' in p;
}
export function isRun(p: TodayPlan): p is RunPlan {
  return !('rest' in p) && !('items' in p);
}

export function deepFreeze<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x as Record<string, unknown>)) deepFreeze(v);
  }
  return x;
}

export function plannedKey(it: PlannedExercise): string {
  return it.moveId;
}

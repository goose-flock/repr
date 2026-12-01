// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Progression rules per move, after each session. docs/COACH.md section 4.4 and 4.5 (exercise feel).
// Pure functions: state in, decision out. The engine applies decisions and explain words them.
import type { Adaptation, Feel, Level, MoveState, PlannedExercise, ReasonCode, Role } from '../types';
import { DEFAULT_REP_CEILING } from './goals';

export type Region = 'upper' | 'lower';
export type MoveKind = 'load' | 'bodyweight' | 'hold';

/** Smallest practical increment by equipment, kg. Dumbbells: the next pair in a typical set (+2 kg per hand). */
export const INCREMENT_KG = {
  barbell: 2.5, dumbbells: 2, kettlebell: 4, cable: 2.5, machines: 5, vest: 2.5, belt: 2.5, plate: 2.5,
} as const;
export type LoadEquipment = keyof typeof INCREMENT_KG;

export const SAFE_STEP_PCT: Record<Region, number> = { upper: 0.05, lower: 0.075 };
export const PROMOTE_AFTER = 2;               // sessions at the top of the range before a ladder promotion
export const HOLD_STEP_SEC = 5;
export const LINEAR_STALL_MISSES = 3;
export const DROP_PCT = 0.075;                // load drop after two misses, inside the 5-10% band
export const ADDED_LOAD_STEP_KG = 2.5;

// --- Load arithmetic --------------------------------------------------------------------------------------------------

const eps = 1e-9;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Grid loads move on: the increment, or half of it under a `careful` limit. */
export const gridKg = (incrementKg: number, careful = false) => (careful ? incrementKg / 2 : incrementKg);

/** Largest allowed rise in one session: max(increment, 5% of load) upper body, max(increment, 7.5%) lower; halved when careful. */
export function safeStepKg(currentKg: number, incrementKg: number, region: Region, careful = false): number {
  const cap = Math.max(incrementKg, SAFE_STEP_PCT[region] * Math.max(0, currentKg));
  return round2(careful ? cap / 2 : cap);
}

export function isSafeLoadJump(fromKg: number, toKg: number, incrementKg: number, region: Region, careful = false): boolean {
  return toKg - fromKg <= safeStepKg(fromKg, incrementKg, region, careful) + eps;
}

export function roundToGrid(kg: number, grid: number, mode: 'nearest' | 'down' = 'nearest'): number {
  const q = kg / grid;
  return round2((mode === 'down' ? Math.floor(q + eps) : Math.round(q)) * grid);
}

/** The next load: `steps` increments (beginner lower-body mains may take 2) but never beyond the safe step, at least one grid step. */
export function nextLoad(
  currentKg: number,
  o: { incrementKg: number; region: Region; careful?: boolean; steps?: number },
): number {
  const grid = gridKg(o.incrementKg, o.careful);
  const cap = safeStepKg(currentKg, o.incrementKg, o.region, o.careful);
  const wanted = (o.steps ?? 1) * grid;
  const step = Math.max(grid, roundToGrid(Math.min(wanted, cap), grid, 'down'));
  return round2(currentKg + step);
}

/** Drop after two misses: about 7.5% (5-10%), rounded to the grid, at least one grid step, never below 0. */
export function dropLoad(currentKg: number, incrementKg: number, careful = false): number {
  const grid = gridKg(incrementKg, careful);
  const drop = Math.max(grid, roundToGrid(currentKg * DROP_PCT, grid));
  return Math.max(0, round2(currentKg - drop));
}

// --- Estimates --------------------------------------------------------------------------------------------------------

/** Epley estimated one-rep max. */
export function e1rm(loadKg: number, reps: number): number {
  if (reps <= 0 || loadKg <= 0) return 0;
  return reps === 1 ? loadKg : loadKg * (1 + reps / 30);
}

/**
 * Calibration (4.4): the first logged set tells the working weight. Estimate the 1RM from it, including reps left in
 * the tank, find the weight for the top of the rep range at the target RIR, and start at about 90% of that.
 */
export function calibrateLoad(
  first: { loadKg: number; reps: number; rpe?: number },
  target: { repsTop: number; rir: number },
  incrementKg: number,
): number {
  const spare = first.rpe === undefined ? 2 : Math.max(0, 10 - first.rpe);
  const est = e1rm(first.loadKg, first.reps + spare);
  const working = est / (1 + (target.repsTop + target.rir) / 30);
  return Math.max(incrementKg, roundToGrid(working * 0.9, incrementKg));
}

/** One comparable number per set group: e1RM for load moves, rung x 100 + reps for ladders, seconds for holds. */
export function performanceScore(p: { loadKg?: number; reps?: number; holdSec?: number; rung?: number }): number {
  if (p.holdSec !== undefined && p.reps === undefined) return p.holdSec + (p.rung ?? 0) * 100;
  if (p.loadKg && p.loadKg > 0 && p.reps) return e1rm(p.loadKg, p.reps) + (p.rung ?? 0) * 100;
  return (p.rung ?? 0) * 100 + (p.reps ?? 0);
}

// --- Evaluating a session ---------------------------------------------------------------------------------------------

export type SetResult = 'hit_top' | 'hit' | 'miss';
type DoneSet = { reps?: number; loadKg?: number; holdSec?: number; rpe?: number };

/**
 * hit_top: every planned set reached the top of the range (or the target hold) at or above the target RIR.
 * miss: a set below the bottom of the range (or under 80% of the hold), RPE more than 1 above target, or sets skipped.
 * hit: anything between.
 */
export function evaluateSets(
  planned: Pick<PlannedExercise, 'sets' | 'reps' | 'holdSec' | 'rir'>,
  done: DoneSet[],
): SetResult {
  if (planned.sets <= 0) return 'hit';
  if (done.length < planned.sets) return 'miss';
  const used = done.slice(0, planned.sets);
  const targetRpe = 10 - planned.rir;
  const rpes = used.map((s) => s.rpe).filter((x): x is number => x !== undefined);
  const meanRpe = rpes.length ? rpes.reduce((a, b) => a + b, 0) / rpes.length : undefined;
  if (meanRpe !== undefined && meanRpe > targetRpe + 1) return 'miss';
  const effortOk = used.every((s) => s.rpe === undefined || s.rpe <= targetRpe);

  if (planned.holdSec !== undefined && !planned.reps) {
    const hold = planned.holdSec;
    if (used.some((s) => (s.holdSec ?? 0) < hold * 0.8)) return 'miss';
    return used.every((s) => (s.holdSec ?? 0) >= hold) && effortOk ? 'hit_top' : 'hit';
  }
  const [lo, hi] = planned.reps ?? [1, 1];
  if (used.some((s) => (s.reps ?? 0) < lo)) return 'miss';
  return used.every((s) => (s.reps ?? 0) >= hi) && effortOk ? 'hit_top' : 'hit';
}

// --- The progression step ---------------------------------------------------------------------------------------------

export interface MoveRule {
  kind: MoveKind;
  role: Role;
  region: Region;
  level: Level;
  incrementKg: number;               // for load moves and for added load on bodyweight moves
  careful?: boolean;                 // `careful` limit on a stressed area: half-size steps
  nextRung?: string | null;          // ladder: the next harder step key, null at the top
  prevRung?: string | null;          // ladder: the next easier step key, null at the bottom
  addedLoadAllowed?: boolean;        // a belt or vest is listed
  holdTargetSec?: number;
  holdStartSec?: number;             // hold on arrival at a new rung
  repCeiling?: number;
}

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
export type AdaptationBody = DistributiveOmit<Adaptation, 'scope' | 'explanation'>;

export interface Decision {
  next: MoveState;
  change: AdaptationBody | null;
  code: ReasonCode;
  params: Record<string, string | number>;
}

/** Linear progression starts for beginners on weighted mains; it falls back to double progression on a stall. */
export function startMode(rule: Pick<MoveRule, 'kind' | 'role' | 'level'>): 'linear' | 'double' {
  return rule.kind === 'load' && rule.role === 'main' && rule.level === 'beginner' ? 'linear' : 'double';
}

export function progressMove(
  rule: MoveRule,
  state: MoveState,
  input: { result: SetResult; feel?: Feel; at: number },
): Decision {
  const next: MoveState = { ...state, painAt: [...state.painAt], lastFeel: input.feel ?? state.lastFeel };
  const mode = state.mode ?? startMode(rule);
  next.mode = mode;
  const id = state.moveId;
  const done = (code: ReasonCode, change: AdaptationBody | null = null, params: Record<string, string | number> = {}): Decision =>
    ({ next, change, code, params: { moveId: id, ...params } });

  if (input.feel === 'pain') {                       // never progress a painful move; swapping is the selector's job
    next.painAt.push(input.at);
    next.hitStreak = 0; next.topStreak = 0;
    return done('pain');
  }
  if (state.loadKg === 'calibrate') return done('calibrate');

  const missed = input.result === 'miss';
  if (input.feel === 'too_hard' && !missed) {        // finished the reps but it felt too hard: hold, no progress
    next.topStreak = 0; next.hitStreak = state.hitStreak + 1; next.missStreak = 0;
    return done('too_hard_hold');
  }

  if (missed) {
    next.hitStreak = 0; next.topStreak = 0;
    next.missStreak = state.missStreak + 1;
    next.blockMisses = (state.blockMisses ?? 0) + 1;
    if (mode === 'linear' && next.blockMisses >= LINEAR_STALL_MISSES) next.mode = 'double';
    if (next.missStreak < 2) return done('first_miss', null);
    next.missStreak = 0;                             // a drop resets the streak, so two drops in a row cannot happen
    return dropMove(rule, state, next, done);
  }

  next.missStreak = 0;
  next.hitStreak = state.hitStreak + 1;
  const topCounts = input.result === 'hit_top' || input.feel === 'too_easy';
  next.topStreak = topCounts ? state.topStreak + 1 : 0;

  if (rule.kind === 'load') return progressLoad(rule, state, next, input, mode, done);
  if (rule.kind === 'hold') return progressHold(rule, state, next, input, done);
  return progressBodyweight(rule, state, next, done);
}

type Done = (code: ReasonCode, change?: AdaptationBody | null, params?: Record<string, string | number>) => Decision;

function progressLoad(
  rule: MoveRule, state: MoveState, next: MoveState, input: { result: SetResult; feel?: Feel },
  mode: 'linear' | 'double', done: Done,
): Decision {
  const cur = typeof state.loadKg === 'number' ? state.loadKg : 0;
  const advance = mode === 'linear' || input.result === 'hit_top' || input.feel === 'too_easy';
  if (!advance) return done('top_of_range', null);
  const steps = mode === 'linear' && rule.region === 'lower' && rule.role === 'main' ? 2 : 1;
  const to = nextLoad(cur, { incrementKg: rule.incrementKg, region: rule.region, careful: rule.careful, steps });
  next.loadKg = to; next.topStreak = 0;
  const code: ReasonCode = input.feel === 'too_easy' && input.result !== 'hit_top' ? 'too_easy' : 'top_of_range';
  return done(code, { kind: 'load', moveId: state.moveId, fromKg: cur, toKg: to }, { fromKg: cur, toKg: to, reps: state.reps[1] });
}

function progressBodyweight(rule: MoveRule, state: MoveState, next: MoveState, done: Done): Decision {
  if (next.topStreak < PROMOTE_AFTER) return done('top_of_range', null);
  const reps = state.reps;
  if (rule.nextRung && state.ladder) {
    next.ladder = { id: state.ladder.id, stepKey: rule.nextRung };
    next.topStreak = 0; next.hitStreak = 0;
    return done('ladder_up', { kind: 'ladder', moveId: state.moveId, from: state.ladder.stepKey, to: rule.nextRung },
      { from: state.ladder.stepKey, to: rule.nextRung, reps: reps[1], sessions: PROMOTE_AFTER });
  }
  if (rule.addedLoadAllowed) {
    const cur = typeof state.loadKg === 'number' ? state.loadKg : 0;
    const to = nextLoad(cur, { incrementKg: ADDED_LOAD_STEP_KG, region: rule.region, careful: rule.careful });
    next.loadKg = to; next.topStreak = 0;
    return done('added_load', { kind: 'load', moveId: state.moveId, fromKg: cur, toKg: to }, { fromKg: cur, toKg: to });
  }
  const ceiling = rule.repCeiling ?? DEFAULT_REP_CEILING;
  const hi = Math.min(ceiling, reps[1] + 2);
  if (hi === reps[1]) { next.topStreak = 0; return done('tempo_slower', null); }
  const to: [number, number] = [reps[0] + (hi - reps[1]), hi];
  next.reps = to; next.topStreak = 0;
  return done('range_up', { kind: 'reps', moveId: state.moveId, from: reps, to }, { from: `${reps[0]}-${reps[1]}`, to: `${to[0]}-${to[1]}` });
}

function progressHold(
  rule: MoveRule, state: MoveState, next: MoveState, input: { result: SetResult }, done: Done,
): Decision {
  if (input.result !== 'hit_top') { next.topStreak = 0; return done('top_of_range', null); }
  const cur = state.holdSec ?? rule.holdStartSec ?? 10;
  const target = rule.holdTargetSec ?? cur;
  if (cur < target) {
    const to = Math.min(target, cur + HOLD_STEP_SEC);
    next.holdSec = to;
    return done('hold_up', { kind: 'hold', moveId: state.moveId, fromSec: cur, toSec: to }, { fromSec: cur, toSec: to });
  }
  if (rule.nextRung && state.ladder) {
    const start = rule.holdStartSec ?? 10;
    next.ladder = { id: state.ladder.id, stepKey: rule.nextRung };
    next.holdSec = start; next.topStreak = 0;
    return done('ladder_up', { kind: 'ladder', moveId: state.moveId, from: state.ladder.stepKey, to: rule.nextRung },
      { from: state.ladder.stepKey, to: rule.nextRung, holdSec: target });
  }
  return done('top_of_range', null, { holdSec: cur });
}

function dropMove(rule: MoveRule, state: MoveState, next: MoveState, done: Done): Decision {
  const id = state.moveId;
  const target = state.reps[0];
  if (rule.kind === 'hold') {
    const cur = state.holdSec ?? rule.holdStartSec ?? 10;
    const to = Math.max(HOLD_STEP_SEC, cur - HOLD_STEP_SEC);
    if (to === cur) return done('missed_twice', null);
    next.holdSec = to;
    return done('missed_twice', { kind: 'hold', moveId: id, fromSec: cur, toSec: to }, { fromSec: cur, toSec: to });
  }
  const loaded = typeof state.loadKg === 'number' && state.loadKg > 0;
  if (rule.kind === 'load' || (rule.kind === 'bodyweight' && loaded && !rule.prevRung)) {
    const cur = typeof state.loadKg === 'number' ? state.loadKg : 0;
    const to = dropLoad(cur, rule.incrementKg, rule.careful);
    if (to < cur) {
      next.loadKg = to;
      return done('missed_twice', { kind: 'load', moveId: id, fromKg: cur, toKg: to }, { fromKg: cur, toKg: to, reps: target });
    }
  }
  if (rule.prevRung && state.ladder) {
    next.ladder = { id: state.ladder.id, stepKey: rule.prevRung };
    return done('missed_twice', { kind: 'ladder', moveId: id, from: state.ladder.stepKey, to: rule.prevRung },
      { from: state.ladder.stepKey, to: rule.prevRung, reps: target });
  }
  const [lo, hi] = state.reps;
  const newLo = Math.max(1, lo - 2);
  const newHi = Math.max(newLo, hi - 2);
  if (newLo === lo && newHi === hi) return done('missed_twice', null, { reps: target });
  next.reps = [newLo, newHi];
  return done('missed_twice', { kind: 'reps', moveId: id, from: [lo, hi], to: [newLo, newHi] },
    { from: `${lo}-${hi}`, to: `${newLo}-${newHi}`, reps: target });
}

/** A fresh MoveState for a move entering the program. */
export function newMoveState(
  moveId: string, reps: [number, number],
  o: { loadKg?: number | 'calibrate'; holdSec?: number; ladder?: { id: string; stepKey: string }; rule?: Pick<MoveRule, 'kind' | 'role' | 'level'> } = {},
): MoveState {
  return {
    moveId, reps, loadKg: o.loadKg, holdSec: o.holdSec, ladder: o.ladder,
    hitStreak: 0, missStreak: 0, topStreak: 0, painAt: [], blockMisses: 0,
    mode: o.rule ? startMode(o.rule) : 'double',
  };
}

/** Ladder promotion criterion on its own: top of the range on 2 consecutive sessions, felt right or too easy. */
export function shouldPromoteRung(topStreak: number, lastFeel?: Feel): boolean {
  return topStreak >= PROMOTE_AFTER && lastFeel !== 'too_hard' && lastFeel !== 'pain';
}

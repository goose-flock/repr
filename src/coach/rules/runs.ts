// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Run rules: mix, weekly volume, paces, progression, run/walk and interval ladders. docs/COACH.md section 4.8.
import type { Archetype, Feel, Level, RunPlan, RunResult } from '../types';
import { runPlacementOk, type RunKind, type RunSlotKind } from './split';

export const RUN_ZONE: Record<RunKind, 1 | 2 | 3 | 4 | 5> = {
  recovery: 1, easy: 2, long: 2, run_walk: 2, tempo: 4, intervals: 5,
};

export const MAX_WEEKLY_GROWTH = 0.10;      // run volume rises at most 10% a week
export const DELOAD_RUN_FACTOR = 0.7;       // and falls 30% in the deload week
export const MIN_RUN_MIN = 15;
export const MAX_LONG_RUN_MIN = 120;
export const HARD_SHARE_MAX = 0.2;          // 80/20: at most 20% of minutes hard

const eps = 1e-9;

/** Hard minutes inside a quality session (the rest is warm-up, recovery jogs, cool-down). */
export const HARD_FRACTION: Record<'tempo' | 'intervals', number> = { tempo: 0.45, intervals: 0.35 };

export function maxWeeklyRunMin(archetype: Archetype, level: Level): number {
  const base = archetype === 'endurance' ? { beginner: 150, intermediate: 240, advanced: 360 }
    : archetype === 'hybrid' ? { beginner: 90, intermediate: 150, advanced: 210 }
    : { beginner: 45, intermediate: 60, advanced: 90 };
  return base[level];
}

/** Starting weekly run minutes: the athlete's own weekly minutes, else one session of their continuous time (min 20) per run. */
export function startWeeklyRunMin(
  run: { continuousMin: number; weeklyMin: number } | undefined, runDays: number, archetype: Archetype, level: Level,
): number {
  if (runDays <= 0) return 0;
  const cap = maxWeeklyRunMin(archetype, level);
  const raw = run && run.weeklyMin > 0 ? run.weeklyMin : runDays * Math.max(20, run?.continuousMin ?? 20);
  return Math.min(cap, Math.max(runDays * MIN_RUN_MIN, Math.round(raw)));
}

/** Largest weekly minutes allowed after `lastLoadingMin`: +10%, floored to whole minutes, never above the cap. */
export function nextWeeklyMin(lastLoadingMin: number, cap: number): number {
  if (lastLoadingMin >= cap) return lastLoadingMin;       // at or over the cap: hold, never cut outside a deload
  return Math.min(cap, Math.max(lastLoadingMin, Math.floor(lastLoadingMin * (1 + MAX_WEEKLY_GROWTH) + eps)));
}

/** Weekly minutes for the four weeks of a block: start, +10%, +10%, deload at 70% of week 3. */
export function weeklyRunTargets(startMin: number, cap: number): [number, number, number, number] {
  const w1 = nextWeeklyMin(startMin, cap);
  const w2 = nextWeeklyMin(w1, cap);
  return [startMin, w1, w2, Math.round(w2 * DELOAD_RUN_FACTOR)];
}

/** The long run is at most 30% of the week; with fewer runs that is impossible (it must be the longest), so 1/runs + 5%. */
export function longShareCap(runs: number): number {
  if (runs <= 1) return 1;
  return Math.max(0.3, Math.min(0.6, 1 / runs + 0.05));
}

export function deloadRunKind(kind: RunKind): RunKind {
  return kind === 'tempo' || kind === 'intervals' ? 'easy' : kind;
}

// --- Minutes per run ---------------------------------------------------------------------------------------------

const WEIGHT: Record<RunSlotKind, number> = { easy: 1, quality: 0.9, long: 1.6 };

/** Split the week's minutes over its runs (5-minute steps): long gets the most within its cap, quality fits the 80/20 cap. */
export function allocateRunMinutes(slots: RunSlotKind[], weeklyMin: number, qualityKind: 'tempo' | 'intervals' = 'tempo'): number[] {
  const n = slots.length;
  if (n === 0) return [];
  const totalW = slots.reduce((a, s) => a + WEIGHT[s], 0);
  const longCap = longShareCap(n) * weeklyMin;
  const hardCap = (HARD_SHARE_MAX * weeklyMin) / HARD_FRACTION[qualityKind];
  const raw = slots.map((s) => (weeklyMin * WEIGHT[s]) / totalW);
  const capped = raw.map((m, i) => {
    const s = slots[i]!;
    if (s === 'long') return Math.min(m, longCap, MAX_LONG_RUN_MIN);
    if (s === 'quality') return Math.min(m, hardCap / Math.max(1, slots.filter((x) => x === 'quality').length));
    return m;
  });
  let leftover = weeklyMin - capped.reduce((a, b) => a + b, 0);
  const easyIdx = slots.map((s, i) => (s === 'easy' ? i : -1)).filter((i) => i >= 0);
  if (leftover > 0 && easyIdx.length > 0) easyIdx.forEach((i) => { capped[i] = capped[i]! + leftover / easyIdx.length; });
  // round down to 5 minutes, never below the minimum run, and never above the week's total
  const out = capped.map((m) => Math.max(MIN_RUN_MIN, Math.floor(m / 5) * 5));
  leftover = weeklyMin - out.reduce((a, b) => a + b, 0);
  if (leftover < 0) {
    // minimums pushed us over: trim the biggest runs down to 5-minute steps, but not under the minimum
    for (let guard = 0; guard < 200 && leftover < 0; guard++) {
      let j = 0;
      out.forEach((m, i) => { if (m > out[j]!) j = i; });
      if (out[j]! - 5 < MIN_RUN_MIN) break;
      out[j] = out[j]! - 5; leftover += 5;
    }
  }
  return out;
}

export function hardMinutes(kind: RunKind, minutes: number): number {
  return kind === 'tempo' || kind === 'intervals' ? minutes * HARD_FRACTION[kind] : 0;
}
export function hardShare(runs: { kind: RunKind; minutes: number }[]): number {
  const total = runs.reduce((a, r) => a + r.minutes, 0);
  return total === 0 ? 0 : runs.reduce((a, r) => a + hardMinutes(r.kind, r.minutes), 0) / total;
}

// --- Paces ------------------------------------------------------------------------------------------------------

/** [fast, slow] sec/km per kind, from the athlete's easy pace. Heuristic multipliers, easy pace is the anchor. */
export function paceBand(kind: RunKind, easyPaceSecPerKm: number): [number, number] {
  const f: Record<RunKind, [number, number]> = {
    recovery: [1.12, 1.25], easy: [0.97, 1.1], run_walk: [1.0, 1.2], long: [1.0, 1.12], tempo: [0.84, 0.9], intervals: [0.75, 0.82],
  };
  const [a, b] = f[kind];
  return [Math.round(easyPaceSecPerKm * a), Math.round(easyPaceSecPerKm * b)];
}

// --- Run/walk and intervals ---------------------------------------------------------------------------------------

export interface Cycle { reps: number; workSec: number; restSec: number }

/** Beginners with little continuous running start as run/walk. */
export function useRunWalk(level: Level, continuousMin: number): boolean {
  return level === 'beginner' && continuousMin < 20;
}

/** Run:walk ladder in seconds; cycles repeat to fill the session. The last step is 10 min runs with a short walk. */
export const RUN_WALK_STEPS: [runSec: number, walkSec: number][] = [
  [60, 120], [60, 90], [90, 90], [120, 90], [180, 90], [240, 60], [300, 60], [420, 60], [600, 60],
];

export function runWalkStart(continuousMin: number): number {
  const cont = Math.max(0, continuousMin) * 60;
  let idx = 0;
  RUN_WALK_STEPS.forEach(([run], i) => { if (run <= cont * 0.6) idx = i; });
  return idx;
}

export function runWalkPlan(stepIdx: number, totalMin: number): RunPlan {
  const [run, walk] = RUN_WALK_STEPS[Math.min(RUN_WALK_STEPS.length - 1, Math.max(0, stepIdx))]!;
  const reps = Math.max(2, Math.round((totalMin * 60) / (run + walk)));
  return { kind: 'run_walk', durationSec: reps * (run + walk), zone: 2, intervals: { reps, workSec: run, restSec: walk } };
}

/** Move up one step after a run/walk session finished with feel right or too easy; hold otherwise. */
export function nextRunWalkStep(stepIdx: number, feel?: Feel, completed = true): number {
  if (!completed || feel === 'too_hard' || feel === 'pain') return stepIdx;
  return Math.min(RUN_WALK_STEPS.length - 1, stepIdx + 1);
}

export function intervalTotalSec(c: Cycle): number {
  return c.reps * (c.workSec + c.restSec);
}

export interface IntervalLimits { minReps: number; maxReps: number; workStepSec: number; maxWorkSec: number; restRatio: number }

/** Default limits for running intervals (hard reps of 1-4 minutes). Rope intervals pass their own (see ROPE_LIMITS). */
export const RUN_INTERVAL_LIMITS: IntervalLimits = { minReps: 4, maxReps: 8, workStepSec: 30, maxWorkSec: 240, restRatio: 1 };
export const ROPE_LIMITS: IntervalLimits = { minReps: 6, maxReps: 10, workStepSec: 15, maxWorkSec: 90, restRatio: 0.5 };

/**
 * Time progression for intervals: add a rep until `maxReps`, then lengthen the work bout by one step and take as many reps as keep
 * the total hard time from falling (it rises by a small step, never a jump). The final state is returned unchanged.
 */
export function nextIntervals(cur: Cycle, lim: IntervalLimits): Cycle {
  if (cur.reps < lim.maxReps) return { ...cur, reps: cur.reps + 1 };
  const work = cur.workSec + lim.workStepSec;
  if (work > lim.maxWorkSec) return cur;
  const reps = Math.max(lim.minReps, Math.ceil((cur.reps * cur.workSec) / work));   // hard time never falls
  return { reps, workSec: work, restSec: Math.round((work * lim.restRatio) / 5) * 5 };
}

/** Tempo block length in minutes: +2 per step up to 30; capped so tempo stays inside the 80/20 share. */
export function nextTempoMin(curMin: number, weeklyMin: number): number {
  const shareCap = Math.floor(HARD_SHARE_MAX * weeklyMin);   // hard minutes only
  return Math.min(30, shareCap, curMin + 2);
}

// --- Building a plan ----------------------------------------------------------------------------------------------

export const WARMUP_COOLDOWN_SEC = 15 * 60;

/** Concrete RunPlan for a kind and minutes. Quality sessions include 10 + 5 min of easy running around the work. */
export function buildRunPlan(
  kind: RunKind, minutes: number,
  o: { easyPaceSecPerKm?: number; cycle?: Cycle; runWalkStep?: number } = {},
): RunPlan {
  const pace = o.easyPaceSecPerKm ? { paceSecPerKm: paceBand(kind, o.easyPaceSecPerKm) } : {};
  if (kind === 'run_walk') return { ...runWalkPlan(o.runWalkStep ?? 0, minutes), ...(o.easyPaceSecPerKm ? { paceSecPerKm: paceBand('run_walk', o.easyPaceSecPerKm) } : {}) };
  if (kind === 'intervals') {
    const c = o.cycle ?? fitCycle(minutes, RUN_INTERVAL_LIMITS);
    return { kind, durationSec: WARMUP_COOLDOWN_SEC + intervalTotalSec(c), zone: RUN_ZONE.intervals, intervals: c, ...pace };
  }
  return { kind, durationSec: Math.round(minutes * 60), zone: RUN_ZONE[kind], ...pace };
}

/** Largest default cycle (2 min work) that fits in `minutes` after warm-up and cool-down. */
export function fitCycle(minutes: number, lim: IntervalLimits): Cycle {
  const workSec = Math.min(lim.maxWorkSec, 120);
  const restSec = Math.round((workSec * lim.restRatio) / 5) * 5;
  const room = Math.max(0, minutes * 60 - WARMUP_COOLDOWN_SEC);
  const reps = Math.min(lim.maxReps, Math.max(lim.minReps, Math.floor(room / (workSec + restSec))));
  return { reps, workSec, restSec };
}

// --- Progression and placement -----------------------------------------------------------------------------------

function inZone(r: RunResult): boolean {
  const planned = r.planned;
  if (!planned) return true;
  if (r.durationSec < planned.durationSec * 0.9) return false;
  if (planned.paceSecPerKm && r.avgPaceSecPerKm > 0) {
    const [fast, slow] = planned.paceSecPerKm;
    if (r.avgPaceSecPerKm < fast * 0.9 || r.avgPaceSecPerKm > slow * 1.1) return false;
  }
  return true;
}

export interface RunWeekDecision {
  nextWeeklyMin: number;
  code: 'run_up' | 'run_hold' | 'pain';
  reason: 'all_done_right' | 'missed_run' | 'too_hard' | 'out_of_zone' | 'pain';
}

/**
 * After a week of runs: all planned runs completed in zone with feel right (or too easy / no tap) raises the next
 * loading week by up to 10%; a missed run, a too-hard run or a run out of zone holds it; pain holds it too (4.5 handles the area).
 */
export function progressRunWeek(i: {
  lastLoadingMin: number; plannedRuns: number; results: RunResult[]; cap: number;
}): RunWeekDecision {
  const hold = (reason: RunWeekDecision['reason']): RunWeekDecision => ({ nextWeeklyMin: i.lastLoadingMin, code: 'run_hold', reason });
  if (i.results.some((r) => r.feel === 'pain')) return { nextWeeklyMin: i.lastLoadingMin, code: 'pain', reason: 'pain' };
  if (i.results.length < i.plannedRuns) return hold('missed_run');
  if (i.results.some((r) => r.feel === 'too_hard')) return hold('too_hard');
  if (!i.results.every(inZone)) return hold('out_of_zone');
  const up = nextWeeklyMin(i.lastLoadingMin, i.cap);
  return up > i.lastLoadingMin
    ? { nextWeeklyMin: up, code: 'run_up', reason: 'all_done_right' }
    : hold('all_done_right');
}

/** The best weekday for a quality or long run among free days: not touching a heavy lower-body day. Undefined if none. */
export function findRunDay(freeWeekdays: number[], heavyLowerDays: number[]): number | undefined {
  return [...freeWeekdays].sort((a, b) => a - b).find((d) => runPlacementOk(d, heavyLowerDays));
}

/** If the day is not OK for a hard run the run becomes easy (4.8). */
export function placeRunKind(kind: RunKind, weekday: number, heavyLowerDays: number[]): { kind: RunKind; downgraded: boolean } {
  if ((kind === 'easy' || kind === 'recovery' || kind === 'run_walk') || runPlacementOk(weekday, heavyLowerDays)) {
    return { kind, downgraded: false };
  }
  return { kind: 'easy', downgraded: true };
}

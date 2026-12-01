// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// A small, deterministic stand-in for src/coach/engine.ts, written against docs/COACH.md section 3. It exists so the
// simulator, the athlete models and the property checks can be built and tested without the real engine. It is a
// reference implementation of the doc's rules in miniature, not the product: fewer exercises, one split family,
// simpler run progression. FakeOptions switch on single deliberate faults (mutants) so the tests can prove each
// property really fails when the coach misbehaves.
import type {
  Adaptation, Assessment, Block, BodyArea, CheckIn, CoachState, DayPlan, Explanation, Feel, Goal, Level, MoveState,
  MuscleGroup, Pattern, Performance, PlannedExercise, Program, ReasonCode, Role, RunPlan, SessionPlan, Slot,
  WeekPlan,
} from '../types';
import {
  DAY, MUSCLES, emptyGroups, estimateSessionMinutes, lowerBodyLoadOf, weekIndexOf, weekdayOf, type CoachEngine,
  type CreateProgramInput, type LadderLike, type SimWorld, type TodayPlan,
} from './api';
import { FAKE_LADDERS, FAKE_POOL, fakeMove, type FakeMove } from './fake-pool';
import { hashSeed } from './rng';

export interface FakeOptions {
  /** Mutants: each one breaks exactly one property. */
  unsafeLoadJump?: boolean;
  ignoreBudget?: boolean;
  noReactiveDeload?: boolean;
  dropPull?: boolean;
  badRunPlacement?: boolean;
  runJump?: boolean;
  ignoreEquipment?: boolean;
  ignoreAvoid?: boolean;
  progressOnPain?: boolean;
  badExplanation?: boolean;
  nondeterministic?: boolean;
  stagnant?: boolean;
  mutatesInput?: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Tables from docs/COACH.md 4.1

interface GoalProfile {
  main: [number, number]; acc: [number, number]; rirMain: number; rirAcc: number; restMain: number; restAcc: number;
  start: [number, number]; cap: number;
}
const GOALS: Record<Goal['archetype'], GoalProfile> = {
  strength: { main: [3, 6], acc: [6, 10], rirMain: 2, rirAcc: 2, restMain: 180, restAcc: 90, start: [6, 10], cap: 14 },
  hypertrophy: { main: [6, 10], acc: [10, 15], rirMain: 2, rirAcc: 1, restMain: 120, restAcc: 75, start: [8, 12], cap: 20 },
  general: { main: [8, 12], acc: [10, 15], rirMain: 3, rirAcc: 2, restMain: 90, restAcc: 60, start: [6, 8], cap: 12 },
  endurance: { main: [6, 10], acc: [10, 15], rirMain: 3, rirAcc: 2, restMain: 90, restAcc: 60, start: [4, 6], cap: 8 },
  hybrid: { main: [5, 8], acc: [8, 15], rirMain: 2, rirAcc: 2, restMain: 150, restAcc: 75, start: [6, 10], cap: 14 },
  calisthenics: { main: [6, 12], acc: [6, 12], rirMain: 2, rirAcc: 2, restMain: 150, restAcc: 75, start: [6, 10], cap: 14 },
};
const LADDER_REPS: [number, number] = [6, 12];
const LVL: Record<Level, number> = { beginner: 0, intermediate: 1, advanced: 2 };

function splitDays(arch: Goal['archetype'], n: number): { strength: number; run: number } {
  const hy: Record<number, [number, number]> = { 2: [1, 1], 3: [2, 1], 4: [2, 2], 5: [3, 2], 6: [4, 2] };
  const en: Record<number, [number, number]> = { 2: [1, 1], 3: [1, 2], 4: [1, 3], 5: [2, 3], 6: [2, 4] };
  if (arch === 'hybrid') return { strength: hy[n]![0], run: hy[n]![1] };
  if (arch === 'endurance') return { strength: en[n]![0], run: en[n]![1] };
  if (arch === 'general' && n >= 4) return { strength: n - 1, run: 1 };
  return { strength: n, run: 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Day templates. Order matters: the time fitter cuts from the end, so required patterns come first.

type TemplateId = 'A' | 'B' | 'C' | 'U' | 'L';
interface TSlot { pattern: Pattern; role: Role }
const TEMPLATES: Record<TemplateId, TSlot[]> = {
  A: [
    { pattern: 'squat', role: 'main' }, { pattern: 'h_push', role: 'main' }, { pattern: 'v_pull', role: 'main' },
    { pattern: 'core', role: 'accessory' }, { pattern: 'hinge', role: 'accessory' },
    { pattern: 'h_pull', role: 'accessory' }, { pattern: 'v_push', role: 'accessory' },
  ],
  B: [
    { pattern: 'h_pull', role: 'main' }, { pattern: 'v_push', role: 'main' }, { pattern: 'hinge', role: 'accessory' },
    { pattern: 'core', role: 'accessory' }, { pattern: 'squat', role: 'accessory' },
    { pattern: 'h_push', role: 'accessory' }, { pattern: 'v_pull', role: 'accessory' },
  ],
  C: [
    { pattern: 'h_push', role: 'main' }, { pattern: 'v_pull', role: 'main' }, { pattern: 'squat', role: 'accessory' },
    { pattern: 'hinge', role: 'accessory' }, { pattern: 'h_pull', role: 'accessory' },
    { pattern: 'core', role: 'accessory' }, { pattern: 'v_push', role: 'accessory' },
  ],
  U: [
    { pattern: 'h_push', role: 'main' }, { pattern: 'v_pull', role: 'main' }, { pattern: 'v_push', role: 'accessory' },
    { pattern: 'h_pull', role: 'accessory' }, { pattern: 'core', role: 'accessory' },
  ],
  L: [
    { pattern: 'squat', role: 'main' }, { pattern: 'hinge', role: 'main' }, { pattern: 'core', role: 'accessory' },
  ],
};
function templatesFor(n: number): TemplateId[] {
  return ({ 1: ['A'], 2: ['A', 'B'], 3: ['A', 'B', 'C'], 4: ['U', 'L', 'U', 'L'], 5: ['U', 'L', 'U', 'L', 'B'], 6: ['U', 'L', 'U', 'L', 'U', 'L'] } as Record<number, TemplateId[]>)[n]!;
}

// ---------------------------------------------------------------------------------------------------------------
// Schedule search: which weekday holds which strength template or run, with quality and long runs kept away from
// heavy lower-body days (4.8).

type RunRole = 'easy' | 'quality' | 'long';
interface DaySpec { weekday: number; type: 'strength' | 'run' | 'rest'; template?: TemplateId; dayTemplate?: string; heavy?: boolean; runRole?: RunRole }

function combos(n: number, k: number): number[][] {
  const out: number[][] = [];
  const rec = (start: number, cur: number[]) => {
    if (cur.length === k) { out.push(cur.slice()); return; }
    for (let i = start; i < n; i++) { cur.push(i); rec(i + 1, cur); cur.pop(); }
  };
  rec(0, []);
  return out;
}
function* perms<T>(xs: T[]): Generator<T[]> {
  if (xs.length <= 1) { yield xs.slice(); return; }
  const seen = new Set<string>();
  for (let i = 0; i < xs.length; i++) {
    const k = JSON.stringify(xs[i]);
    if (seen.has(k)) continue;
    seen.add(k);
    const rest = xs.slice(0, i).concat(xs.slice(i + 1));
    for (const p of perms(rest)) yield [xs[i]!, ...p];
  }
}

function buildSchedule(
  strength: { template: TemplateId; heavy: boolean; dayTemplate: string }[], runs: RunRole[], preferred: number[] | undefined,
  beginner: boolean, bad: boolean,
): DaySpec[] {
  const n = strength.length + runs.length;
  const roles: Omit<DaySpec, 'weekday'>[] = [
    ...strength.map((s) => ({ type: 'strength' as const, template: s.template, heavy: s.heavy, dayTemplate: s.dayTemplate })),
    ...runs.map((r) => ({ type: 'run' as const, runRole: r })),
  ];
  const candidates = preferred && preferred.length === n ? [preferred.slice().sort()] : combos(7, n);
  let best: { cost: number; spec: DaySpec[] } | undefined;
  const tryRoles = (rr: Omit<DaySpec, 'weekday'>[]): void => {
    for (const days of candidates) {
      // Spread: penalise runs of consecutive days and uneven gaps.
      let spread = 0, streak = 1, maxStreak = 1;
      for (let i = 1; i < days.length; i++) {
        if (days[i]! - days[i - 1]! === 1) { streak++; maxStreak = Math.max(maxStreak, streak); } else streak = 1;
      }
      spread += (maxStreak > (beginner ? 2 : 3) ? 100 : 0) + (maxStreak - 1) * 3;
      for (const p of perms(rr)) {
        let cost = spread;
        let ok = true;
        const at = new Map(days.map((d, i) => [d, p[i]!]));
        for (const [d, spec] of at) {
          if (spec.type !== 'run' || spec.runRole === 'easy') continue;
          for (const o of [-1, 1]) {
            const nb = at.get((d + o + 7) % 7);
            if (nb?.type === 'strength' && nb.heavy) { if (bad) cost -= 50; else ok = false; }
          }
        }
        if (!ok) continue;
        // Soft: avoid heavy lower on consecutive days, and a long run next to a quality run.
        for (const [d, spec] of at) {
          const nb = at.get((d + 1) % 7);
          if (!nb) continue;
          if (spec.heavy && nb.heavy) cost += 8;
          if (spec.type === 'run' && nb.type === 'run' && spec.runRole !== 'easy' && nb.runRole !== 'easy') cost += 6;
        }
        if (!best || cost < best.cost) {
          best = { cost, spec: days.map((d, i) => ({ weekday: d, ...p[i]! })) };
        }
      }
    }
  };
  tryRoles(roles);
  if (!best) {
    // The week cannot satisfy placement: the quality run becomes an easy run (4.8).
    tryRoles(roles.map((r) => (r.type === 'run' ? { ...r, runRole: 'easy' as RunRole } : r)));
  }
  const spec = best!.spec;
  const full: DaySpec[] = [];
  for (let wd = 0; wd < 7; wd++) full.push(spec.find((s) => s.weekday === wd) ?? { weekday: wd, type: 'rest' });
  return full;
}

// ---------------------------------------------------------------------------------------------------------------
// Ladder position estimates and first prescriptions

function posEstimate(assessment: Assessment, ladder: LadderLike): number {
  for (const b of assessment.benchmarks) {
    const k = ladder.steps.findIndex((s) => s.key === b.moveId);
    if (k < 0) continue;
    if (b.reps !== undefined) return clamp(k + (b.reps - 10) / 6, 0, ladder.steps.length - 1);
    if (b.holdSec !== undefined) return clamp(k + (b.holdSec - 30) / 15, 0, ladder.steps.length - 1);
  }
  return [1, 2, 3.5][LVL[assessment.level]]!;
}
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const roundTo = (x: number, step: number) => Math.round(x / step) * step;

function eligible(m: FakeMove, a: Assessment, o: FakeOptions): boolean {
  const have = new Set<string>([...a.equipment, 'none']);
  if (!o.ignoreEquipment && !m.equipment.every((e) => have.has(e))) return false;
  if (!o.ignoreAvoid && a.limits.some((l) => l.severity === 'avoid' && m.stresses.includes(l.area))) return false;
  if (m.ladder) {
    const lad = FAKE_LADDERS.find((l) => l.id === m.ladder!.id)!;
    const pe = posEstimate(a, lad);
    if (pe < m.ladder.lo - 1.2 || pe - m.ladder.hi > 1.5) return false;
  }
  return true;
}

function preference(m: FakeMove, arch: Goal['archetype']): number {
  const load = m.measure === 'load_reps';
  const barbell = m.equipment.includes('barbell');
  switch (arch) {
    case 'strength': return load ? (barbell ? 3 : 2) : 0.5;
    case 'hypertrophy': return load ? (barbell ? 2 : 2.5) : 0.5;
    case 'general': return load ? 1.5 : 1.5;
    default: return load ? 1 : 2;
  }
}

interface Rx { moveId: string; ladder?: { id: string; stepKey: string }; loadKg?: number | 'calibrate'; reps?: [number, number]; holdSec?: number }

function prescribe(m: FakeMove, a: Assessment, rir: number, reps: [number, number]): Rx {
  if (m.ladder) {
    const lad = FAKE_LADDERS.find((l) => l.id === m.ladder!.id)!;
    const pos = posEstimate(a, lad);
    const rung = clamp(Math.floor(pos), m.ladder.lo, Math.min(m.ladder.hi, lad.steps.length - 1));
    const rx: Rx = { moveId: m.id, ladder: { id: lad.id, stepKey: lad.steps[rung]!.key } };
    if (m.measure === 'hold') rx.holdSec = clamp(Math.floor((30 + 15 * (pos - rung) - 8) / 5) * 5, 15, 60);
    else if (m.measure === 'duration') rx.holdSec = 120;
    else rx.reps = LADDER_REPS;
    return rx;
  }
  const inc = m.incrementKg ?? 2.5;
  const b = a.benchmarks.find((x) => x.moveId === m.id);
  if (b?.loadKg && b.reps) {
    const e = b.loadKg * (1 + b.reps / 30);
    return { moveId: m.id, loadKg: Math.max(inc, roundTo(e / (1 + (reps[1] + rir) / 30), inc)), reps };
  }
  return { moveId: m.id, loadKg: 'calibrate', reps };
}

// ---------------------------------------------------------------------------------------------------------------
// Explanations (4.10): one sentence per reason code, numbers from the params.

const TEXT: Partial<Record<ReasonCode, string>> = {
  top_of_range: 'You hit {reps} reps on {move} twice, so next time it is {to}.',
  ladder_up: 'You hit {reps} reps on {move} twice, so next time it is {to}.',
  load_up: 'You hit the top of {reps} reps on {move}, so it goes up to {kg} kg.',
  too_easy: 'You said {move} felt too easy, so it goes up to {kg} kg.',
  hold_up: 'You held {move} for the full time, so it goes up to {sec} s.',
  missed_twice: 'Two sessions short of {reps} reps on {move}, so it drops to {kg} kg to rebuild.',
  first_miss: 'You fell short on {move}, so it stays the same next time.',
  pain: 'You flagged pain on {move}, so it steps back to an easier option.',
  deload_planned: 'Week {week} is a lighter week, so your body can absorb the work.',
  deload_reactive: 'Your check-ins show you are run down, so a lighter week starts now.',
  readiness_low: 'You rated readiness {n}, so today is lighter with no weight increases.',
  reentry: 'You were away for {days} days, so today is lighter to ease back in.',
  run_up: 'Your runs went well, so next week asks for {min} minutes of running.',
  run_hold: 'Your runs were hard last week, so next week stays at {min} minutes.',
  time_short: 'You have {min} minutes, so today is trimmed to fit.',
  run_placement: 'The {kind} run moved so it does not land next to heavy legs.',
};
export function explain(code: ReasonCode, params: Record<string, string | number>, opts: FakeOptions = {}): Explanation {
  let text = (TEXT[code] ?? 'Nothing to change.').replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ''));
  if (opts.badExplanation) text = `${text} This was decided because of a long list of reasons that we are about to explain at length. Also 999 kg.`;
  return { code, params, text };
}
const nice = (id: string) => id.replace(/-/g, ' ');

// ---------------------------------------------------------------------------------------------------------------
// Move state: progression (4.4) and the fatigue ledger (4.5, 4.7)

type FM = MoveState & { prevLoadKg?: number; lastMeanReps?: number; lastKey?: string; sessionNo?: number; role?: Role; inc?: number; lower?: boolean };
interface Ev { at: number; kind: 'ready' | 'hard' | 'sore' | 'drop'; groups?: MuscleGroup[] }
interface Ext {
  events: Ev[]; triggers: number[]; sessionNo: number; weekNo: number; lastTrainAt?: number;
  runTarget: number[]; runDone: number[];
}
export type FS = CoachState & { ext: Ext };

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function ladderOf(id: string): LadderLike { return FAKE_LADDERS.find((l) => l.id === id)!; }

interface StepCtx { level: Level; arch: Goal['archetype']; opts: FakeOptions; at: number }

/** Apply one finished move to its state and return the adaptations it caused. */
function stepMove(ms: FM, perf: Performance, feel: Feel | undefined, painArea: BodyArea | undefined, ctx: StepCtx): Adaptation[] {
  const out: Adaptation[] = [];
  const m = fakeMove(perf.moveId);
  const p = perf.planned;
  const sets = perf.sets;
  ms.sessionNo = (ms.sessionNo ?? 0) + 1;
  ms.lastFeel = feel;
  const inc = m?.incrementKg ?? 2.5;
  const lower = !!m && m.primary.some((g) => ['quads', 'hamstrings', 'glutes'].includes(g));
  const lad = ms.ladder ? ladderOf(ms.ladder.id) : undefined;
  const rung = lad ? lad.steps.findIndex((s) => s.key === ms.ladder!.stepKey) : -1;
  const slice = m?.ladder;
  const move = nice(perf.moveId);

  // The load actually performed is the new base: a held day (low readiness) or a re-entry session defers the next
  // step instead of letting the state run ahead of what the athlete did.
  if (typeof ms.loadKg === 'number' && typeof p.loadKg === 'number') ms.loadKg = p.loadKg;

  // Pain: stop progressing, step back (4.5). The mutant keeps going.
  if (feel === 'pain') {
    ms.painAt = [...ms.painAt, perf.at];
    ms.hitStreak = 0; ms.missStreak = 0; ms.topStreak = 0;
    if (ctx.opts.progressOnPain) {
      if (typeof ms.loadKg === 'number') ms.loadKg = ms.loadKg + inc;
      else if (lad && rung + 1 < lad.steps.length) ms.ladder = { id: lad.id, stepKey: lad.steps[rung + 1]!.key };
      return out;
    }
    if (lad && slice && rung > slice.lo) {
      const to = lad.steps[rung - 1]!.key;
      out.push({ kind: 'ladder', moveId: perf.moveId, from: ms.ladder!.stepKey, to, scope: 'next_session', explanation: explain('pain', { move, area: painArea ?? 'joint' }, ctx.opts) });
      ms.ladder = { id: lad.id, stepKey: to };
    } else if (typeof ms.loadKg === 'number') {
      const to = Math.max(inc, roundTo(ms.loadKg * 0.9, inc));
      if (to < ms.loadKg) {
        out.push({ kind: 'load', moveId: perf.moveId, fromKg: ms.loadKg, toKg: to, scope: 'next_session', explanation: explain('pain', { move, area: painArea ?? 'joint' }, ctx.opts) });
        ms.prevLoadKg = ms.loadKg; ms.loadKg = to;
      }
    }
    return out;
  }
  if (!sets.length) return out;

  // Calibration: the first logged set sets the load at about 90% of the working weight.
  if (ms.loadKg === 'calibrate') {
    const first = sets[0]!.loadKg ?? inc;
    ms.loadKg = Math.max(inc, roundTo(first * 0.9, inc));
    ms.prevLoadKg = ms.loadKg;
    return out;
  }

  const rpeBad = sets.length ? sets.reduce((a, s) => a + (s.rpe ?? 8), 0) / sets.length > 10 - p.rir + 1 : false;
  let miss = false, top = true;
  if (p.holdSec !== undefined && p.reps === undefined) {
    for (const s of sets) { if ((s.holdSec ?? 0) < p.holdSec - 0.5) { miss = true; top = false; } }
  } else if (p.reps) {
    // The top of the range counts when every set reaches it; with four or more sets, one set one rep short is allowed
    // (the fake's simplification: later sets lose reps even when the load is ready to go up).
    let shortSets = 0;
    for (const s of sets) {
      if ((s.reps ?? 0) < p.reps[0]) miss = true;
      if ((s.reps ?? 0) < p.reps[1]) { if ((s.reps ?? 0) >= p.reps[1] - 1) shortSets++; else top = false; }
    }
    if (shortSets > (sets.length >= 4 ? 1 : 0)) top = false;
    if (rpeBad) miss = true;
  }
  if (sets.length < p.sets) top = false;
  const tooHard = feel === 'too_hard';
  if (tooHard && !miss) { top = false; }
  const meanReps = sets.reduce((a, s) => a + (s.reps ?? s.holdSec ?? 0), 0) / sets.length;
  ms.lastMeanReps = meanReps;

  if (miss || (tooHard && top)) {
    ms.missStreak += 1; ms.hitStreak = 0; ms.topStreak = 0;
    ms.blockMisses = (ms.blockMisses ?? 0) + 1;
    if (ms.blockMisses >= 3 && ms.mode === 'linear') ms.mode = 'double';
    const droppedLast = ms.lastDropAt !== undefined && ms.lastDropAt >= ms.sessionNo - 1;
    if (ms.missStreak >= 2 && !droppedLast) {
      const reps = p.reps ? `${p.reps[0]}` : `${p.holdSec}`;
      if (typeof ms.loadKg === 'number') {
        const to = Math.max(inc, Math.min(ms.loadKg - inc, roundTo(ms.loadKg * 0.925, inc)));
        out.push({ kind: 'load', moveId: perf.moveId, fromKg: ms.loadKg, toKg: to, scope: 'next_session', explanation: explain('missed_twice', { move, reps: Number(reps), kg: to }, ctx.opts) });
        ms.prevLoadKg = ms.loadKg; ms.loadKg = to;
      } else if (lad && slice && rung > slice.lo && p.reps) {
        const to = lad.steps[rung - 1]!.key;
        out.push({ kind: 'ladder', moveId: perf.moveId, from: ms.ladder!.stepKey, to, scope: 'next_session', explanation: explain('missed_twice', { move, reps: Number(reps), kg: 0 }, ctx.opts) });
        ms.ladder = { id: lad.id, stepKey: to };
      } else if (ms.holdSec !== undefined && ms.holdSec > 15) {
        const to = ms.holdSec - 5;
        out.push({ kind: 'hold', moveId: perf.moveId, fromSec: ms.holdSec, toSec: to, scope: 'next_session', explanation: explain('missed_twice', { move, reps: ms.holdSec, kg: to }, ctx.opts) });
        ms.holdSec = to;
      }
      ms.missStreak = 0; ms.lastDropAt = ms.sessionNo;
    } // a first miss repeats the prescription: that is not a change, so no adaptation is emitted
    return out;
  }

  ms.missStreak = 0; ms.hitStreak += 1;
  ms.topStreak = top ? ms.topStreak + 1 : 0;
  if (ctx.opts.stagnant) return out;

  if (typeof ms.loadKg === 'number') {
    const linear = ms.mode === 'linear';
    const easy = feel === 'too_easy';
    if ((linear && !tooHard) || (top && !tooHard) || (easy && !tooHard)) {
      const cap = Math.max(inc, (lower ? 0.075 : 0.05) * ms.loadKg);
      const step = ctx.opts.unsafeLoadJump ? ms.loadKg * 0.25 : Math.min(inc, cap);
      const to = roundTo(ms.loadKg + step, inc / 2);
      if (to > ms.loadKg) {
        out.push({ kind: 'load', moveId: perf.moveId, fromKg: ms.loadKg, toKg: to, scope: 'next_session', explanation: explain(easy && !top ? 'too_easy' : 'load_up', { move, reps: p.reps?.[1] ?? 0, kg: to }, ctx.opts) });
        ms.prevLoadKg = ms.loadKg; ms.loadKg = to; ms.topStreak = 0;
      }
    }
  } else if (lad && slice && p.holdSec !== undefined && p.reps === undefined) {
    if (top && !tooHard && ms.holdSec !== undefined) {
      if (ms.holdSec >= 60 && rung < Math.min(slice.hi, lad.steps.length - 1)) {
        const to = lad.steps[rung + 1]!.key;
        out.push({ kind: 'ladder', moveId: perf.moveId, from: ms.ladder!.stepKey, to, scope: 'next_session', explanation: explain('top_of_range', { move, reps: ms.holdSec, to: nice(to) }, ctx.opts) });
        ms.ladder = { id: lad.id, stepKey: to }; ms.holdSec = 20; ms.topStreak = 0;
      } else if (ms.holdSec < 60) {
        const to = ms.holdSec + 5;
        out.push({ kind: 'hold', moveId: perf.moveId, fromSec: ms.holdSec, toSec: to, scope: 'next_session', explanation: explain('hold_up', { move, sec: to }, ctx.opts) });
        ms.holdSec = to;
      }
    }
  } else if (lad && slice && p.reps) {
    const upNow = (ms.topStreak >= 2 && !tooHard) || (top && feel === 'too_easy');
    if (upNow && rung >= Math.min(slice.hi, lad.steps.length - 1) && p.reps[1] < 20) {
      // Top rung of this move: extend the range (max 20) instead of climbing (4.4).
      const to: [number, number] = [p.reps[0], Math.min(20, p.reps[1] + 2)];
      out.push({ kind: 'reps', moveId: perf.moveId, from: p.reps, to, scope: 'next_session', explanation: explain('top_of_range', { move, reps: p.reps[1], to: `${to[1]} reps` }, ctx.opts) });
      ms.reps = to; ms.topStreak = 0;
    } else if (upNow && rung < Math.min(slice.hi, lad.steps.length - 1)) {
      const to = lad.steps[rung + 1]!.key;
      out.push({ kind: 'ladder', moveId: perf.moveId, from: ms.ladder!.stepKey, to, scope: 'next_session', explanation: explain('top_of_range', { move, reps: p.reps[1], to: nice(to) }, ctx.opts) });
      ms.ladder = { id: lad.id, stepKey: to }; ms.topStreak = 0;
    }
  }
  return out;
}

function freshMove(it: PlannedExercise, level: Level, role: Role): FM {
  const m = fakeMove(it.moveId);
  return {
    moveId: it.moveId, ladder: it.ladder, loadKg: it.loadKg, reps: it.reps ?? [0, 0], holdSec: it.holdSec,
    hitStreak: 0, missStreak: 0, topStreak: 0, painAt: [], blockMisses: 0,
    mode: level === 'beginner' && role === 'main' && m?.measure === 'load_reps' ? 'linear' : 'double',
    role, inc: m?.incrementKg,
  };
}

function eventsFromLogs(checkIns: CheckIn[]): Ev[] {
  const ev: Ev[] = [];
  for (const c of checkIns) {
    if (c.scope === 'before') {
      if (c.readiness !== undefined && c.readiness <= 2) ev.push({ at: c.at, kind: 'ready' });
      if (c.soreness.length) ev.push({ at: c.at, kind: 'sore', groups: c.soreness });
    } else if (c.scope === 'session' && c.feel === 'too_hard') ev.push({ at: c.at, kind: 'hard' });
  }
  return ev;
}

function computeTriggers(events: Ev[]): number[] {
  const evs = events.slice().sort((a, b) => a.at - b.at);
  const triggers: number[] = [];
  for (const e of evs) {
    const last = triggers[triggers.length - 1];
    if (last !== undefined && e.at < last + 14 * DAY) continue;
    const win = evs.filter((x) => x.at <= e.at && x.at > e.at - 7 * DAY && (last === undefined || x.at > last));
    const kinds = new Set<string>();
    if (win.filter((x) => x.kind === 'ready').length >= 2) kinds.add('readiness_low');
    if (win.filter((x) => x.kind === 'hard').length >= 2) kinds.add('session_too_hard');
    if (win.some((x) => x.kind === 'drop')) kinds.add('perf_drop');
    const sore = new Map<MuscleGroup, number>();
    for (const x of win) if (x.kind === 'sore') for (const g of x.groups ?? []) sore.set(g, (sore.get(g) ?? 0) + 1);
    if ([...sore.values()].some((n) => n >= 2)) kinds.add('soreness_repeat');
    if (kinds.size >= 2) triggers.push(e.at);
  }
  return triggers;
}

function signalsOf(events: Ev[]): CoachState['fatigue']['signals'] {
  const out: CoachState['fatigue']['signals'] = [];
  const last = events.reduce((m, e) => Math.max(m, e.at), 0);
  const win = events.filter((e) => e.at > last - 7 * DAY);
  if (win.filter((x) => x.kind === 'ready').length >= 2) out.push({ kind: 'readiness_low', at: last });
  if (win.filter((x) => x.kind === 'hard').length >= 2) out.push({ kind: 'session_too_hard', at: last });
  if (win.some((x) => x.kind === 'drop')) out.push({ kind: 'perf_drop', at: last });
  return out;
}

/** A second pain in the same area within 14 days excludes that area for 14 days (4.5). */
function painExclusions(checkIns: CheckIn[]): { area: BodyArea; until?: number }[] {
  const byArea = new Map<BodyArea, number[]>();
  for (const c of checkIns) if (c.scope === 'exercise' && c.feel === 'pain' && c.painArea) byArea.set(c.painArea, [...(byArea.get(c.painArea) ?? []), c.at]);
  const out: { area: BodyArea; until?: number }[] = [];
  for (const [area, ts] of byArea) {
    ts.sort((x, y) => x - y);
    let until: number | undefined;
    for (let k = 1; k < ts.length; k++) if (ts[k]! - ts[k - 1]! <= 14 * DAY) until = ts[k]! + 14 * DAY;
    if (until !== undefined) out.push({ area, until });
  }
  return out;
}

function dayStart(ts: number): number { return Math.floor(ts / DAY) * DAY; }

// ---------------------------------------------------------------------------------------------------------------
// Time fitting (4.6)

function fit(items: PlannedExercise[], budgetMin: number): PlannedExercise[] {
  const est = (xs: PlannedExercise[]) => estimateSessionMinutes({ id: '', source: 'program', budgetMin, estMin: 0, items: xs });
  let xs = items.map((i) => ({ ...i }));
  const mutate = (): boolean => {
    const cond = xs.findIndex((i) => i.role === 'conditioning');
    if (cond >= 0) { xs.splice(cond, 1); return true; }
    const accBig = xs.slice().reverse().find((i) => i.role === 'accessory' && i.sets > 2);
    if (accBig) { accBig.sets -= 1; return true; }
    // Pair antagonist accessories into supersets: they share rest.
    const acc = xs.filter((i) => i.role === 'accessory' && !i.group);
    if (acc.length >= 2 && est(xs) - budgetMin < 6) {
      const g = `ss${xs.length}`;
      acc[0]!.group = g; acc[1]!.group = g;
      acc[0]!.restSec = Math.round(acc[0]!.restSec * 0.5); acc[1]!.restSec = Math.round(acc[1]!.restSec * 0.5);
      return true;
    }
    const accIdx = xs.map((i, k) => (i.role === 'accessory' ? k : -1)).filter((k) => k >= 0);
    if (accIdx.length) { xs.splice(accIdx[accIdx.length - 1]!, 1); return true; }
    const mainBig = xs.slice().reverse().find((i) => i.role === 'main' && i.sets > 3);
    if (mainBig) { mainBig.sets -= 1; return true; }
    const mainTwo = xs.slice().reverse().find((i) => i.role === 'main' && i.sets > 1);
    if (mainTwo) { mainTwo.sets -= 1; return true; }
    const mains = xs.filter((i) => i.role === 'main');
    if (mains.length > 1) { xs.splice(xs.lastIndexOf(mains[mains.length - 1]!), 1); return true; }
    return false;
  };
  let guard = 0;
  while (est(xs) > budgetMin && guard++ < 60) if (!mutate()) break;
  if (est(xs) > budgetMin && xs.length) { xs = [{ ...xs[0]!, sets: 1, restSec: 30 }]; }
  return xs;
}

// ---------------------------------------------------------------------------------------------------------------
// The engine

let nondeterministicCounter = 0;

export function createFakeEngine(opts: FakeOptions = {}): CoachEngine<FakeMove[]> {
  const mover = (id: string) => fakeMove(id);

  function pick(pattern: Pattern, a: Assessment, arch: Goal['archetype'], seed: number, avoid: Set<string>): FakeMove | undefined {
    const cands = FAKE_POOL.filter((m) => m.pattern === pattern && eligible(m, a, opts) && !avoid.has(m.id));
    if (!cands.length) return undefined;
    const score = (m: FakeMove) => preference(m, arch) + (hashSeed(seed, m.id) % 1000) / 10000;
    return cands.slice().sort((x, y) => score(y) - score(x) || (x.id < y.id ? -1 : 1))[0];
  }

  function buildSlots(a: Assessment, goal: Goal, seed: number, templates: TemplateId[]): Slot[] {
    const slots: Slot[] = [];
    const used = new Map<string, string[]>(); // pattern -> move ids used so far
    const roleOf = new Map<string, Role>(); // a reused move keeps its first role, so it has one progression state
    templates.forEach((t, di) => {
      const todayUsed = new Set<string>();
      TEMPLATES[t].forEach((ts, si) => {
        if (opts.dropPull && (ts.pattern === 'h_pull')) return;
        const prior = used.get(ts.pattern) ?? [];
        let mv = pick(ts.pattern, a, goal.archetype, seed, new Set([...todayUsed]));
        // Prefer a different move for a pattern's second appearance, but reuse the main across days.
        if (ts.role === 'accessory' && prior.length) {
          const alt = pick(ts.pattern, a, goal.archetype, seed, new Set([...todayUsed, prior[0]!]));
          if (alt && ts.pattern !== 'core') mv = alt;
        }
        if (!mv) return;
        todayUsed.add(mv.id);
        used.set(ts.pattern, [...prior, mv.id]);
        const role = roleOf.get(mv.id) ?? ts.role;
        roleOf.set(mv.id, role);
        slots.push({ id: `${t}${di}-${si}`, pattern: ts.pattern, role, moveId: mv.id, dayTemplate: `${t}${di}` });
      });
    });
    return slots;
  }

  function planItem(slot: Slot, a: Assessment, goal: Goal, level: Level, rx?: Rx): PlannedExercise {
    const gp = GOALS[goal.archetype];
    const mv = mover(slot.moveId)!;
    const main = slot.role === 'main' || slot.role === 'skill';
    const reps = main ? gp.main : gp.acc;
    const rir = main ? gp.rirMain : gp.rirAcc;
    const r = rx ?? prescribe(mv, a, rir, reps);
    const item: PlannedExercise = {
      moveId: slot.moveId, role: slot.role, sets: main ? 3 : 2, rir, restSec: main ? gp.restMain : gp.restAcc,
    };
    if (r.ladder) item.ladder = r.ladder;
    if (r.loadKg !== undefined) item.loadKg = r.loadKg;
    if (r.reps) item.reps = r.reps;
    if (r.holdSec !== undefined) item.holdSec = r.holdSec;
    if (mv.measure === 'hold' || mv.measure === 'duration') item.rir = Math.max(item.rir, 2);
    void level;
    return item;
  }

  /**
   * Week-0 items per day template: sets allocated toward the group targets while each day still fits its time budget,
   * then fitted (4.6) and balanced so pull sets stay at least 0.9 x push sets (4.3).
   */
  function designFitted(
    slots: Slot[], a: Assessment, goal: Goal, level: Level, rxFor: (slot: Slot) => Rx | undefined,
    targetSets: Record<MuscleGroup, number> | undefined,
  ): Map<string, PlannedExercise[]> {
    const gp = GOALS[goal.archetype];
    const budget = a.minutesPerSession;
    const days = new Map<string, PlannedExercise[]>();
    for (const dt of new Set(slots.map((x) => x.dayTemplate))) {
      days.set(dt, slots.filter((x) => x.dayTemplate === dt).map((x) => planItem(x, a, goal, level, rxFor(x))));
    }
    const all = () => [...days.values()].flat();
    const dayEst = (items: PlannedExercise[]) => estimateSessionMinutes({ id: '', source: 'program', budgetMin: budget, estMin: 0, items });
    const groupSets = (): Record<MuscleGroup, number> => {
      const g = emptyGroups();
      for (const it of all()) {
        const mv = mover(it.moveId);
        if (!mv) continue;
        for (const p of mv.primary) g[p] += it.sets;
        for (const q of mv.secondary) g[q] += it.sets / 2;
      }
      return g;
    };
    const start = gp.start[level === 'beginner' ? 0 : 1];
    const goalT: Partial<Record<MuscleGroup, number>> = {
      chest: start, back: start, quads: start, hamstrings: start * 0.6, glutes: start * 0.6, delts: start * 0.6,
    };
    for (const e of goal.emphasis ?? []) goalT[e] = (goalT[e] ?? start) + 2;
    const target = targetSets ?? (goalT as Record<MuscleGroup, number>);
    for (let guard = 0; guard < 80; guard++) {
      const g = groupSets();
      const order = (Object.keys(target) as MuscleGroup[]).map((k) => ({ k, d: (target[k] ?? 0) - g[k] })).filter((x) => x.d >= 0.5).sort((x, y) => y.d - x.d);
      let grew = false;
      for (const { k } of order) {
        const cands: [string, PlannedExercise][] = [];
        for (const [dt, items] of days) for (const it of items) if (it.sets < 5 && mover(it.moveId)?.primary.includes(k)) cands.push([dt, it]);
        cands.sort((x, y) => (x[1].role === 'main' ? -1 : 1) - (y[1].role === 'main' ? -1 : 1));
        const pick1 = cands.find(([dt, it]) => { it.sets += 1; const ok = dayEst(days.get(dt)!) <= budget; it.sets -= 1; return ok; });
        if (pick1) { pick1[1].sets += 1; grew = true; break; }
      }
      if (!grew) break;
    }
    // Shared groups (back, glutes) collect sets from several moves: trim any group that ends up well above its start value.
    const limit = start * 1.2;
    for (let guard = 0; guard < 30; guard++) {
      const g = groupSets();
      const over = MUSCLES.filter((k) => g[k] > limit + 0.5 && (target[k] ?? 0) > 0).sort((x, y) => g[y] - g[x])[0];
      if (!over) break;
      const cands = all().filter((it) => mover(it.moveId)?.primary.includes(over) && it.sets > (it.role === 'main' ? 2 : 1));
      cands.sort((x, y) => (x.role === 'main' ? 1 : 0) - (y.role === 'main' ? 1 : 0) || y.sets - x.sets);
      if (!cands.length) break;
      cands[0]!.sets -= 1;
    }
    const fitted = new Map<string, PlannedExercise[]>();
    for (const [dt, items] of days) fitted.set(dt, fit(items, budget));
    balancePull([...fitted.values()].flat());
    return fitted;
  }

  /** Pull sets at least 0.9 x push sets across the week: trim push sets (never below 1) until they are. */
  function balancePull(items: PlannedExercise[]): void {
    const sumPat = (pats: Pattern[]) => items.filter((it) => pats.includes(mover(it.moveId)!.pattern)).reduce((n, it) => n + it.sets, 0);
    for (let guard = 0; guard < 20 && sumPat(['h_pull', 'v_pull']) < 0.9 * sumPat(['h_push', 'v_push']) - 1e-9; guard++) {
      const pushItems = items.filter((it) => ['h_push', 'v_push'].includes(mover(it.moveId)!.pattern) && it.sets > 1);
      if (pushItems.length) { pushItems[pushItems.length - 1]!.sets -= 1; continue; }
      const pullItems = items.filter((it) => ['h_pull', 'v_pull'].includes(mover(it.moveId)!.pattern) && it.sets < 3);
      if (!pullItems.length) break;
      pullItems[0]!.sets += 1;
    }
  }

  /** Weeks 2-3 of a block add one set per principal group per week, up to the archetype's cap and the time budget. */
  function growWeek(days: Map<string, PlannedExercise[]>, steps: number, goal: Goal, budget: number): void {
    const cap = GOALS[goal.archetype].cap;
    const principal: MuscleGroup[] = ['chest', 'back', 'quads', 'hamstrings', 'glutes', 'delts'];
    const gs = (): Record<MuscleGroup, number> => {
      const g = emptyGroups();
      for (const it of [...days.values()].flat()) {
        const mv = mover(it.moveId);
        if (!mv) continue;
        for (const p of mv.primary) g[p] += it.sets;
        for (const q of mv.secondary) g[q] += it.sets / 2;
      }
      return g;
    };
    for (let k = 0; k < steps; k++) {
      for (const grp of principal) {
        if (gs()[grp] + 1 > cap) continue;
        const cands: [string, PlannedExercise][] = [];
        for (const [dt, items] of days) for (const it of items) if (it.sets < 5 && mover(it.moveId)?.primary.includes(grp)) cands.push([dt, it]);
        cands.sort((x, y) => (x[1].role === 'main' ? -1 : 1) - (y[1].role === 'main' ? -1 : 1));
        const ok = cands.find(([dt, it]) => {
          it.sets += 1;
          const fits = estimateSessionMinutes({ id: '', source: 'program', budgetMin: budget, estMin: 0, items: days.get(dt)! }) <= budget;
          it.sets -= 1;
          return fits;
        });
        if (ok) ok[1].sets += 1;
      }
    }
  }

  function weekKind(w: number): 'loading' | 'deload' { return w === 3 ? 'deload' : 'loading'; }

  function applyDeload(items: PlannedExercise[], level: Level): PlannedExercise[] {
    const f = level === 'beginner' ? 0.75 : 0.6;
    return items.map((it) => ({ ...it, sets: Math.max(1, Math.round(it.sets * f)), rir: it.rir + 2 }));
  }

  function buildBlock(
    index: number, slots: Slot[], schedule: DaySpec[], fitted: Map<string, PlannedExercise[]>, a: Assessment, goal: Goal,
    level: Level, ctxId: string, runWeekMin: (w: number) => number,
  ): Block {
    const budget = a.minutesPerSession;
    const weeks: WeekPlan[] = [];
    const weeklyTargets = emptyGroups();
    for (let w = 0; w < 4; w++) {
      const deloadItems = new Map<string, PlannedExercise[]>();
      for (const [dt, its] of fitted) deloadItems.set(dt, weekKind(w) === 'deload' ? applyDeload(its, level) : its.map((i) => ({ ...i })));
      if (weekKind(w) === 'deload') balancePull([...deloadItems.values()].flat());
      else if (w > 0) { growWeek(deloadItems, w, goal, budget); balancePull([...deloadItems.values()].flat()); }
      const days: DayPlan[] = schedule.map((d) => {
        if (d.type === 'rest') return { weekday: d.weekday, type: 'rest', lowerBodyLoad: 'none' } as DayPlan;
        if (d.type === 'run') {
          return { weekday: d.weekday, type: 'run', lowerBodyLoad: 'none', run: runPlanFor(d.runRole!, runWeekMin(w), a, schedule.filter((x) => x.type === 'run').map((x) => x.runRole!), w, goal) } as DayPlan;
        }
        const items = deloadItems.get(d.dayTemplate!)!;
        const session: SessionPlan = {
          id: `${ctxId}:b${index}w${w}d${d.weekday}:${d.dayTemplate}`, source: 'program', budgetMin: budget, estMin: 0, items,
        };
        session.estMin = Math.round(estimateSessionMinutes(session) * 10) / 10;
        const load = lowerBodyLoadOf(session, (id) => mover(id));
        return {
          weekday: d.weekday, type: 'strength', lowerBodyLoad: weekKind(w) === 'deload' && load === 'heavy' ? 'light' : load, session,
        } as DayPlan;
      });
      weeks.push({ index: w as 0 | 1 | 2 | 3, kind: weekKind(w), days });
    }
    for (const it of weeks[0]!.days.flatMap((d) => d.session?.items ?? [])) {
      const mv = mover(it.moveId)!;
      for (const p of mv.primary) weeklyTargets[p] += it.sets;
      for (const q of mv.secondary) weeklyTargets[q] += it.sets / 2;
    }
    for (const g of MUSCLES) weeklyTargets[g] = Math.floor(weeklyTargets[g]);
    return { index, levelAtStart: level, slots, weeklySetTargets: weeklyTargets, weeks };
  }

  /** Heavy or not, judged the way the simulator judges it: from the fitted full-load session. */
  function heavyOf(items: PlannedExercise[]): boolean {
    return lowerBodyLoadOf({ id: '', source: 'program', budgetMin: 0, estMin: 0, items }, (id) => mover(id)) === 'heavy';
  }

  function runPlanFor(role: RunRole, weekMin: number, a: Assessment, roles: RunRole[], week: number, goal: Goal): RunPlan {
    void goal;
    // Shares of the week's minutes: long at most 30%, quality about a third or less, easy runs take the rest.
    const n = roles.length;
    const share = role === 'long' ? 0.3 : role === 'quality' ? (n <= 2 ? 0.35 : 0.3) : n === 1 ? 1 : n === 2 ? 0.65 : n === 3 ? 0.35 : 0.25;
    const minutes = Math.max(10, Math.round(weekMin * share));
    const walk = (a.run?.continuousMin ?? 20) < 12;
    if (role === 'easy') return walk ? { kind: 'run_walk', durationSec: minutes * 60, zone: 1 } : { kind: 'easy', durationSec: minutes * 60, zone: 2 };
    if (role === 'long') return { kind: 'long', durationSec: minutes * 60, zone: 2 };
    if ((a.run?.continuousMin ?? 20) < 15) return { kind: 'easy', durationSec: minutes * 60, zone: 2 };
    if (week % 2 === 0) return { kind: 'tempo', durationSec: minutes * 60, zone: 3 };
    const reps = Math.max(3, Math.round((minutes * 60 * 0.5) / 120));
    return { kind: 'intervals', durationSec: minutes * 60, zone: 4, intervals: { reps, workSec: 120, restSec: 90 } };
  }

  /** Replace moves that stress an excluded area with a pool move of the same pattern that does not, else drop them. */
  function swapOut(items: PlannedExercise[], excluded: BodyArea[], a: Assessment, goal: Goal, st: FS): PlannedExercise[] {
    const out: PlannedExercise[] = [];
    for (const it of items) {
      const mv = mover(it.moveId);
      if (!mv || !mv.stresses.some((x) => excluded.includes(x))) { out.push(it); continue; }
      const taken = new Set([...items, ...out].map((x) => x.moveId));
      const alt = FAKE_POOL.filter((m) => m.pattern === mv.pattern && !taken.has(m.id) && eligible(m, a, opts) && !m.stresses.some((x) => excluded.includes(x)))
        .sort((x, y) => preference(y, goal.archetype) - preference(x, goal.archetype) || (x.id < y.id ? -1 : 1))[0];
      if (!alt) continue;
      const gp = GOALS[goal.archetype];
      const reps = it.role === 'main' ? gp.main : gp.acc;
      const rx = prescribe(alt, a, it.rir, reps);
      const ms = st.moves[alt.id];
      const next: PlannedExercise = { moveId: alt.id, role: it.role, sets: it.sets, rir: it.rir, restSec: it.restSec };
      const lad = ms?.ladder ?? rx.ladder; if (lad) next.ladder = lad;
      const ld = ms?.loadKg ?? rx.loadKg; if (ld !== undefined) next.loadKg = ld;
      if (rx.reps) next.reps = rx.reps;
      const hs = ms?.holdSec ?? rx.holdSec; if (hs !== undefined) next.holdSec = hs;
      out.push(next);
    }
    return out;
  }

  // -- createProgram -------------------------------------------------------------------------------------------

  const engine: CoachEngine<FakeMove[]> = {
    createProgram(i: CreateProgramInput<FakeMove[]>): Program {
      if (opts.nondeterministic) nondeterministicCounter++;
      const { goal, assessment: a } = i;
      const split = splitDays(goal.archetype, a.daysPerWeek);
      const tmpl = templatesFor(split.strength);
      const slots = buildSlots(a, goal, i.seed, tmpl);
      const rxFor = (sl: Slot): Rx | undefined => { const mv = mover(sl.moveId)!; const main = sl.role === 'main'; const gp = GOALS[goal.archetype]; return prescribe(mv, a, main ? gp.rirMain : gp.rirAcc, main ? gp.main : gp.acc); };
      const fitted = designFitted(slots, a, goal, a.level, rxFor, undefined);
      // Placement is judged on the heaviest loading week, after the in-block set growth.
      const peak = new Map<string, PlannedExercise[]>();
      for (const [dt, its] of fitted) peak.set(dt, its.map((x) => ({ ...x })));
      growWeek(peak, 2, goal, a.minutesPerSession);
      const strength = tmpl.map((t, k) => ({ template: t, dayTemplate: `${t}${k}`, heavy: heavyOf(peak.get(`${t}${k}`) ?? []) }));
      const rr: RunRole[] = split.run === 0 ? [] : split.run === 1 ? ['easy'] : split.run === 2 ? ['easy', 'quality']
        : split.run === 3 ? ['easy', 'quality', 'long'] : ['easy', 'easy', 'quality', 'long'];
      const schedule = buildSchedule(strength, rr, a.preferredDays, a.level === 'beginner', !!opts.badRunPlacement);
      const id = `fake-${i.seed}${opts.nondeterministic ? `-${nondeterministicCounter}` : ''}`;
      const runBase = a.run?.weeklyMin ?? (goal.archetype === 'endurance' ? 90 : 45);
      const block = buildBlock(0, slots, schedule, fitted, a, goal, a.level, id,
        (w) => (w === 3 ? runBase * 0.7 : runBase * (1 + 0.08 * w)));
      return { id, goal, assessment: a, engineVersion: 'fake-1', seed: i.seed, startedAt: Date.UTC(2026, 10, 9), blocks: [block] };
    },

    // -- deriveState -------------------------------------------------------------------------------------------

    deriveState(program, history, runs, checkIns): CoachState {
      const level = program.assessment.level;
      const moves: Record<string, FM> = {};
      const design = program.blocks.flatMap((b) => b.weeks.flatMap((w) => w.days)).flatMap((d) => d.session?.items ?? []);
      for (const it of design) if (!moves[it.moveId]) moves[it.moveId] = freshMove(it, level, it.role);
      const bySession = new Map<string, Performance[]>();
      for (const p of history.slice().sort((x, y) => x.at - y.at)) {
        const l = bySession.get(p.sessionId) ?? [];
        l.push(p); bySession.set(p.sessionId, l);
      }
      const ex = new Map<string, CheckIn>();
      for (const c of checkIns) if (c.scope === 'exercise' && c.sessionId && c.moveId) ex.set(`${c.sessionId}|${c.moveId}`, c);
      const events = eventsFromLogs(checkIns);
      let sessionNo = 0;
      const ctx0 = { level, arch: program.goal.archetype, opts, at: 0 };
      for (const perfs of bySession.values()) {
        sessionNo++;
        let dropped = 0;
        for (const p of perfs) {
          const ms = moves[p.moveId] ?? (moves[p.moveId] = freshMove(p.planned, level, p.planned.role));
          const prevMean = ms.lastMeanReps, prevKey = ms.lastKey;
          const c = ex.get(`${p.sessionId}|${p.moveId}`);
          stepMove(ms, p, c?.feel, c?.painArea, { ...ctx0, at: p.at });
          const key = `${typeof p.planned.loadKg === 'number' ? p.planned.loadKg : ''}|${p.planned.ladder?.stepKey ?? ''}`;
          if (prevMean !== undefined && prevKey === key && ms.lastMeanReps !== undefined && ms.lastMeanReps < prevMean * 0.95 && p.planned.reps) dropped++;
          ms.lastKey = key;
        }
        if (dropped >= 2) events.push({ at: perfs[0]!.at, kind: 'drop' });
      }
      const triggers = computeTriggers(events);
      const startedAt = program.startedAt;
      const weeklyDone = new Map<number, number>();
      let lastWeek = 0;
      for (const r of runs) {
        const w = weekIndexOf(startedAt, r.at);
        weeklyDone.set(w, (weeklyDone.get(w) ?? 0) + r.durationSec / 60);
        lastWeek = Math.max(lastWeek, w);
      }
      for (const p of history) lastWeek = Math.max(lastWeek, weekIndexOf(startedAt, p.at));
      for (const c of checkIns) lastWeek = Math.max(lastWeek, weekIndexOf(startedAt, c.at));
      const baseMin = program.assessment.run?.weeklyMin ?? (program.goal.archetype === 'endurance' ? 90 : 45);
      const runTarget: number[] = [];
      const runDone: number[] = [];
      let base = baseMin;
      let lastLoadingTarget = base;
      const hardRunWeek = new Set<number>();
      for (const r of runs) if (r.feel === 'too_hard') hardRunWeek.add(weekIndexOf(startedAt, r.at));
      for (let w = 0; w <= lastWeek + 2; w++) {
        const deload = w % 4 === 3;
        if (w > 0) {
          const pw = w - 1;
          if (pw % 4 !== 3) {
            const done = weeklyDone.get(pw) ?? 0;
            const ok = done >= 0.8 * lastLoadingTarget && !hardRunWeek.has(pw);
            if (ok) base = opts.runJump ? base * 1.35 : Math.min(base * 1.08, base + 15);
          }
        }
        let t = deload ? base * 0.7 : base;
        // Volume grows at most 10% a week over what was actually run recently (4.8).
        const recent = Math.max(0, ...runDone.slice(Math.max(0, w - 4), w));
        if (!opts.runJump && recent > 0) t = Math.min(t, recent * 1.1);
        runTarget.push(Math.round(t));
        runDone.push(Math.round(weeklyDone.get(w) ?? 0));
        if (!deload) lastLoadingTarget = t;
      }
      const lastTrain = history.length ? Math.max(...history.map((h) => h.at)) : undefined;
      const trig = opts.noReactiveDeload ? [] : triggers;
      const target = emptyGroups();
      const done = emptyGroups();
      const blk = program.blocks[program.blocks.length - 1]!;
      for (const g of MUSCLES) target[g] = blk.weeklySetTargets[g];
      const weeklySets = Object.fromEntries(MUSCLES.map((g) => [g, { target: target[g], done: done[g] }])) as CoachState['weeklySets'];
      const lvl = Object.fromEntries((['squat', 'hinge', 'lunge', 'h_push', 'v_push', 'h_pull', 'v_pull', 'core', 'carry', 'jump', 'conditioning', 'mobility'] as Pattern[])
        .map((p) => [p, level])) as Record<Pattern, Level>;
      const state: FS = {
        moves, weeklySets,
        fatigue: { signals: signalsOf(events), reactiveDeloadAt: trig.length ? dayStart(trig[trig.length - 1]!) + DAY : undefined },
        run: { weeklyMinTarget: runTarget[Math.min(lastWeek + 1, runTarget.length - 1)] ?? baseMin, lastWeekMin: runDone[lastWeek] ?? 0 },
        exclusions: painExclusions(checkIns), level: lvl,
        ext: { events, triggers: trig, sessionNo, weekNo: lastWeek, lastTrainAt: lastTrain, runTarget, runDone },
      };
      return state;
    },

    // -- planToday ---------------------------------------------------------------------------------------------

    planToday(program, state, before, now = program.startedAt): TodayPlan {
      if (opts.mutatesInput) (program as { id: string }).id = `${program.id}!`;
      const st = state as FS;
      const weekNo = Math.max(0, weekIndexOf(program.startedAt, now));
      const wd = weekdayOf(now);
      const block = program.blocks[Math.min(Math.floor(weekNo / 4), program.blocks.length - 1)]!;
      const w = weekNo % 4;
      const day = block.weeks[w]!.days[wd]!;
      const level = program.assessment.level;
      const reactiveAt = st.fatigue.reactiveDeloadAt;
      const reactive = reactiveAt !== undefined && now >= reactiveAt && now < reactiveAt + 7 * DAY;
      const deload = block.weeks[w]!.kind === 'deload' || reactive;
      const budget = Math.min(program.assessment.minutesPerSession, before?.timeAvailableMin ?? Infinity);
      const ready = before?.readiness;
      if (day.type === 'rest') return { rest: explain('deload_planned', { week: weekNo + 1 }, opts) };
      if (ready === 1) return { kind: 'recovery', durationSec: 1200, zone: 1 };

      if (day.type === 'run') {
        const rp = day.run!;
        const target = st.ext.runTarget[Math.min(weekNo, st.ext.runTarget.length - 1)] ?? program.assessment.run?.weeklyMin ?? 45;
        const role: RunRole = rp.kind === 'long' ? 'long' : rp.kind === 'tempo' || rp.kind === 'intervals' ? 'quality' : 'easy';
        const roles = block.weeks[w]!.days.filter((x) => x.type === 'run').map((x): RunRole => (x.run!.kind === 'long' ? 'long' : x.run!.kind === 'tempo' || x.run!.kind === 'intervals' ? 'quality' : 'easy'));
        const planned = runPlanFor(role, target, program.assessment, roles, weekNo, program.goal);
        // Readiness 2 shortens the run; a reactive deload week is 30% lighter.
        const f = (reactive && block.weeks[w]!.kind !== 'deload' ? 0.7 : 1) * (ready === 2 ? 0.8 : 1);
        return { ...planned, durationSec: Math.max(600, Math.round((planned.durationSec * f) / 60) * 60), intervals: planned.intervals };
      }

      // Strength day.
      let items: PlannedExercise[] = day.session!.items.map((it) => refresh(it, st.moves[it.moveId]));
      const excluded = st.exclusions.filter((e) => e.until === undefined || now < e.until).map((e) => e.area);
      if (excluded.length) items = swapOut(items, excluded, program.assessment, program.goal, st);
      if (deload && block.weeks[w]!.kind !== 'deload') items = applyDeload(items, level);
      const away = st.ext.lastTrainAt !== undefined && now - st.ext.lastTrainAt > 7 * DAY;
      if (away) items = items.map((it) => ({ ...it, sets: Math.max(1, it.sets - 1), loadKg: typeof it.loadKg === 'number' ? Math.max(0, roundTo(it.loadKg * 0.9, mover(it.moveId)?.incrementKg ?? 2.5)) : it.loadKg }));
      if (ready === 2) {
        items = items.map((it) => {
          const ms = st.moves[it.moveId] as FM | undefined;
          const keep = typeof ms?.prevLoadKg === 'number' && typeof it.loadKg === 'number' ? Math.min(it.loadKg, ms.prevLoadKg) : it.loadKg;
          return { ...it, sets: Math.max(1, it.sets - 1), rir: it.rir + 1, loadKg: keep };
        });
      }
      if (before?.soreness.length) {
        items = items.map((it) => {
          const mv = mover(it.moveId);
          return mv && mv.primary.some((g) => before.soreness.includes(g)) && it.sets > 1 ? { ...it, sets: Math.max(1, Math.round((it.sets * 2) / 3)) } : it;
        });
      }
      if (!opts.ignoreBudget) items = fit(items, budget);
      const session: SessionPlan = { id: `${program.id}:d${Math.floor((now - program.startedAt) / DAY)}`, source: 'program', budgetMin: budget, estMin: 0, items };
      session.estMin = Math.round(estimateSessionMinutes(session) * 10) / 10;
      return session;
    },

    // -- generateSession ---------------------------------------------------------------------------------------

    generateSession(goal, a, state, before): SessionPlan {
      const st = state as FS;
      const budget = Math.min(a.minutesPerSession, before?.timeAvailableMin ?? Infinity);
      const order: Pattern[] = ['squat', 'h_push', 'v_pull', 'hinge', 'core', 'h_pull', 'v_push'];
      const gp = GOALS[goal.archetype];
      const items: PlannedExercise[] = [];
      for (const [k, pat] of order.entries()) {
        const mv = pick(pat, a, goal.archetype, 7, new Set());
        if (!mv) continue;
        const ms = st.moves[mv.id];
        const role: Role = (ms as FM | undefined)?.role ?? (k < 3 ? 'main' : 'accessory');
        const reps = role === 'main' ? gp.main : gp.acc;
        const rir = role === 'main' ? gp.rirMain : gp.rirAcc;
        const rx = prescribe(mv, a, rir, reps);
        const it: PlannedExercise = { moveId: mv.id, role, sets: role === 'main' ? 3 : 2, rir, restSec: role === 'main' ? gp.restMain : gp.restAcc };
        if (ms?.ladder) it.ladder = ms.ladder; else if (rx.ladder) it.ladder = rx.ladder;
        if (ms?.loadKg !== undefined) it.loadKg = ms.loadKg; else if (rx.loadKg !== undefined) it.loadKg = rx.loadKg;
        if (rx.reps) it.reps = rx.reps;
        if (rx.holdSec !== undefined) it.holdSec = ms?.holdSec ?? rx.holdSec;
        items.push(it);
      }
      const fitted = opts.ignoreBudget ? items : fit(items, budget);
      const plan: SessionPlan = { id: `gen-${hashSeed(items.length, goal.archetype)}-${st.ext.sessionNo}`, source: 'generated', budgetMin: budget, estMin: 0, items: fitted };
      plan.estMin = Math.round(estimateSessionMinutes(plan) * 10) / 10;
      return plan;
    },

    // -- adapt -------------------------------------------------------------------------------------------------

    adaptAfterSession(program, state, perf, checkIns): Adaptation[] {
      const st = state as FS;
      const level = program.assessment.level;
      const moves = clone(st.moves) as Record<string, FM>;
      const out: Adaptation[] = [];
      const ex = new Map<string, CheckIn>();
      for (const c of checkIns) if (c.scope === 'exercise' && c.moveId) ex.set(c.moveId, c);
      let dropped = 0;
      const at = perf[0]?.at ?? checkIns[0]?.at ?? 0;
      for (const p of perf) {
        const ms = moves[p.moveId] ?? freshMove(p.planned, level, p.planned.role);
        const prevMean = ms.lastMeanReps, prevKey = ms.lastKey;
        const c = ex.get(p.moveId);
        out.push(...stepMove(ms, p, c?.feel, c?.painArea, { level, arch: program.goal.archetype, opts, at: p.at }));
        const key = `${typeof p.planned.loadKg === 'number' ? p.planned.loadKg : ''}|${p.planned.ladder?.stepKey ?? ''}`;
        if (prevMean !== undefined && prevKey === key && ms.lastMeanReps !== undefined && ms.lastMeanReps < prevMean * 0.95 && p.planned.reps) dropped++;
      }
      const newEv: Ev[] = [];
      for (const c of checkIns) if (c.scope === 'session' && c.feel === 'too_hard') newEv.push({ at: c.at, kind: 'hard' });
      if (dropped >= 2) newEv.push({ at, kind: 'drop' });
      const before = computeTriggers(st.ext.events).length;
      const after = computeTriggers([...st.ext.events, ...newEv]).length;
      if (!opts.noReactiveDeload && after > before) {
        out.push({ kind: 'deload', range: 'week', scope: 'next_week', explanation: explain('deload_reactive', {}, opts) });
      }
      return out;
    },

    adaptWeek(program, state): Adaptation[] {
      const st = state as FS;
      const out: Adaptation[] = [];
      const w = st.ext.weekNo;
      if ((w + 1) % 4 === 3) out.push({ kind: 'deload', range: 'week', scope: 'next_week', explanation: explain('deload_planned', { week: w + 2 }, opts) });
      const cur = st.ext.runTarget[w] ?? 0, next = st.ext.runTarget[w + 1] ?? 0;
      if (program.goal.archetype !== 'strength' && cur > 0 && next > 0 && next !== cur && (w + 1) % 4 !== 3) {
        out.push({
          kind: 'run', field: 'durationSec', from: cur * 60, to: next * 60, scope: 'next_week',
          explanation: explain(next > cur ? 'run_up' : 'run_hold', { min: next }, opts),
        });
      }
      return out;
    },

    nextBlock(program, state): Block {
      const st = state as FS;
      const prev = program.blocks[program.blocks.length - 1]!;
      const goal = program.goal, a = program.assessment;
      const schedule: DaySpec[] = prev.weeks[0]!.days.map((d): DaySpec => {
        if (d.type === 'strength') {
          const dt = d.session!.id.split(':').pop()!;
          return { weekday: d.weekday, type: 'strength', template: dt.replace(/\d+$/, '') as TemplateId, dayTemplate: dt, heavy: false };
        }
        if (d.type === 'run') {
          const role: RunRole = d.run!.kind === 'long' ? 'long' : d.run!.kind === 'tempo' || d.run!.kind === 'intervals' ? 'quality' : 'easy';
          return { weekday: d.weekday, type: 'run', runRole: role };
        }
        return { weekday: d.weekday, type: 'rest' };
      });
      const rx = (s: Slot): Rx | undefined => {
        const ms = st.moves[s.moveId] as FM | undefined;
        if (!ms) return undefined;
        return { moveId: s.moveId, ladder: ms.ladder, loadKg: ms.loadKg, reps: ms.reps[1] ? ms.reps : undefined, holdSec: ms.holdSec };
      };
      const lvl = a.level;
      const nextRun = (w: number) => (st.ext.runTarget[Math.min(st.ext.weekNo + 1 + w, st.ext.runTarget.length - 1)] ?? a.run?.weeklyMin ?? 45);
      const targets = prev.weeklySetTargets;
      const fitted = designFitted(prev.slots, a, goal, lvl, rx, targets);
      return buildBlock(prev.index + 1, prev.slots, schedule, fitted, a, goal, lvl, program.id, (w) => nextRun(w));
    },

    estimateMinutes: (plan) => estimateSessionMinutes(plan),
  };
  return engine;
}

/** Overlay today's move state on a designed item: the load, rung, hold and reps the logs say. */
function refresh(it: PlannedExercise, ms: MoveState | undefined): PlannedExercise {
  if (!ms) return { ...it };
  const out: PlannedExercise = { ...it };
  if (ms.ladder) out.ladder = ms.ladder;
  if (ms.loadKg !== undefined) out.loadKg = ms.loadKg;
  if (ms.holdSec !== undefined && it.holdSec !== undefined) out.holdSec = ms.holdSec;
  if (it.reps && ms.reps[1] > 0 && it.ladder) out.reps = ms.reps;
  return out;
}

export function fakeWorld(opts: FakeOptions = {}, name = 'fake'): SimWorld<FakeMove[]> {
  return {
    name: opts && Object.keys(opts).length ? `${name}(${Object.keys(opts).join(',')})` : name,
    engine: createFakeEngine(opts),
    pool: FAKE_POOL,
    ladders: FAKE_LADDERS,
    moves: (id) => fakeMove(id),
    allMoves: () => FAKE_POOL,
  };
}


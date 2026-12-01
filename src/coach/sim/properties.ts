// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The nine properties of docs/COACH.md section 7, as pure functions over a SimTrace. They measure with their own
// arithmetic (their own e1RM, their own time estimate, their own fatigue-signal detector) and never ask the engine
// to grade itself. Thresholds that the doc leaves open are named in CheckOptions so integration can tune them in
// one place.
import type { Adaptation, BodyArea, Explanation, MuscleGroup, Pattern, PlannedExercise, SessionPlan } from '../types';
import {
  DAY, LOWER, MUSCLES, PULL, PUSH, WEEK, e1rm, emptyGroups, estimateSessionMinutes, hardSets, isRun,
  isSession, lowerBodyLoadOf, meanRir, rungIndex, type SimMoveInfo, type SimWorld,
} from './api';
import type { DayRecord, SimTrace } from './simulator';
import { carefulAreas, carefulExcludedPatterns } from '../rules/careful';

export type PropId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
export interface Violation { property: PropId; message: string; day?: number; week?: number }
export interface PropertyResult {
  id: PropId;
  title: string;
  violations: Violation[];
  /** Set when the property does not apply to this athlete (for example P1 for a 60% adherence athlete). */
  skipped?: string;
  /** Counts worth reading next to a pass/fail, for the report. */
  info: Record<string, number | string>;
}

export interface CheckOptions {
  /** P1: relative slack on a window-best comparison for load moves; two window maxima of 2% set noise differ by about this much. */
  monotoneTol: number;
  /** P1: reps of noise tolerated between windows on moves tracked in reps (ladder rungs and bodyweight reps). */
  repNoise: number;
  /** P3: largest allowed change of a rep-range bound between consecutive prescriptions. */
  maxRepShift: number;
  /** P4: the doc's 15% and an absolute minute of slack for very short sessions. */
  durationTol: number;
  durationSlackMin: number;
  /** P4: how far an independent estimate may exceed the day budget (the doc's formula leaves details open). */
  estimateTol: number;
  /** P6: allowed week-over-week planned run growth (the doc's 10%) and rounding slack in minutes. */
  runGrowth: number;
  runSlackMin: number;
  /** P2: a reduced session has at most this share of the recent peak hard sets; a deload week at most deloadShare. */
  reducedShare: number;
  deloadShare: number;
}
export const DEFAULT_OPTIONS: CheckOptions = {
  monotoneTol: 0.1, repNoise: 2, maxRepShift: 4, durationTol: 0.15, durationSlackMin: 1, estimateTol: 0.1,
  runGrowth: 0.1, runSlackMin: 2, reducedShare: 0.85, deloadShare: 0.75,
};

const EPS = 1e-6;

interface PlannedSession { day: number; rec: DayRecord; plan: SessionPlan; generated: boolean }
function plannedSessions(t: SimTrace): PlannedSession[] {
  const out: PlannedSession[] = [];
  for (const rec of t.days) {
    if (rec.plan && isSession(rec.plan)) out.push({ day: rec.day, rec, plan: rec.plan, generated: false });
    if (rec.generated) out.push({ day: rec.day, rec, plan: rec.generated, generated: true });
  }
  return out;
}
const num = (x: unknown): x is number => typeof x === 'number';
const isLowerMove = (i?: SimMoveInfo) => !!i && (i.primary.some((g) => LOWER.includes(g)) || ['squat', 'hinge', 'lunge'].includes(i.pattern));
const avoidAreas = (t: SimTrace): BodyArea[] => t.athlete.assessment.limits.filter((l) => l.severity === 'avoid').map((l) => l.area);

// ---------------------------------------------------------------------------------------------------------------
// P1 Monotone progress

/** One comparable number per performed main move: e1RM, or rung x 100 + reps, or hold seconds. */
export function performanceScore(p: SimTrace['history'][number], world: SimWorld): number | undefined {
  const it = p.planned;
  let best: number | undefined;
  for (const s of p.sets) {
    let v: number | undefined;
    if ((s.reps ?? 0) <= 0 && (s.holdSec ?? 0) <= 0) continue;     // a set that never started is not a performance
    if (it.ladder) {
      // a set short of the range's floor is a failed attempt at the rung, not a score on it
      if (it.reps && (s.reps ?? 0) < it.reps[0]) continue;
      const k = rungIndex(world.ladders, it.ladder.id, it.ladder.stepKey);
      v = k * 100 + (s.reps ?? s.holdSec ?? 0);
    } else if (num(s.loadKg) && num(s.reps)) v = e1rm(s.loadKg, s.reps);
    else if (num(s.holdSec)) v = s.holdSec;
    else if (num(s.reps)) v = s.reps;
    if (v !== undefined && (best === undefined || v > best)) best = v;
  }
  return best;
}

/**
 * The thing a main move is tracked by: the move for loads and holds, the whole ladder (one pattern) for rung moves, since
 * stepping up or back down a ladder is progress or regress of the same skill, not a new movement.
 */
export function seriesKey(p: SimTrace['history'][number], world: SimWorld): string {
  const l = p.planned.ladder;
  return l ? `ladder:${l.id}:${world.moves(p.moveId)?.pattern ?? '?'}` : p.moveId;
}

export function weeklyBestScores(t: SimTrace, world: SimWorld): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const p of t.history) {
    if (p.planned.role !== 'main' && p.planned.role !== 'skill') continue;
    if (p.planned.loadKg === 'calibrate') continue;     // finding the weight is not a performance baseline
    const sc = performanceScore(p, world);
    if (sc === undefined) continue;
    const w = Math.floor((p.at - t.origin) / WEEK);
    const key = seriesKey(p, world);
    const arr = out.get(key) ?? [];
    while (arr.length <= w) arr.push(NaN);
    arr[w] = Number.isNaN(arr[w]!) ? sc : Math.max(arr[w]!, sc);
    out.set(key, arr);
  }
  return out;
}

export function checkMonotone(t: SimTrace, world: SimWorld, o: CheckOptions = DEFAULT_OPTIONS): PropertyResult {
  const r: PropertyResult = { id: 1, title: 'Monotone progress', violations: [], info: {} };
  if (t.athlete.adherence < 0.9) return { ...r, skipped: `adherence ${t.athlete.adherence} < 0.9` };
  if (t.pains.length) return { ...r, skipped: `${t.pains.length} pain event(s)` };
  // Athletes whose true recovery is below the table's caps (mrvScale < 1) are the stress case for P2. For them P1 only
  // demands no collapse: later windows within 10% of earlier ones, no strict gain required.
  const relaxed = t.athlete.mrvScale < 1;
  r.info.relaxed = relaxed ? 'yes' : 'no';
  const series = weeklyBestScores(t, world);
  const best = (arr: number[], from: number, to: number): number | undefined => {
    let m: number | undefined;
    for (let w = from; w <= to; w++) { const v = arr[w]; if (v !== undefined && !Number.isNaN(v)) m = m === undefined ? v : Math.max(m, v); }
    return m;
  };
  let compared = 0;
  for (const [moveId, arr] of series) {
    const first = best(arr, 0, 0);
    const w4 = best(arr, 0, 3), w8 = best(arr, 4, 7), w12 = best(arr, 8, 11);
    // For the low-recovery athlete one step back down a ladder is the right response, not a failure.
    // Rung and rep moves wobble by a rep or two from set to set; loads and holds by a few percent.
    const tolFor = (a: number) => (relaxed ? Math.max(Math.abs(a) * 0.1, moveId.startsWith('ladder:') ? 100 : 0) : moveId.startsWith('ladder:') ? o.repNoise : Math.max(Math.abs(a) * o.monotoneTol, moveIsReps(t, moveId) ? o.repNoise : 0));
    if (w4 !== undefined && w8 !== undefined) {
      compared++;
      if (w8 < w4 - tolFor(w4)) r.violations.push({ property: 1, week: 7, message: `${moveId}: best of weeks 5-8 (${w8.toFixed(1)}) below weeks 1-4 (${w4.toFixed(1)})` });
    }
    if (w8 !== undefined && w12 !== undefined && w12 < w8 - tolFor(w8)) {
      r.violations.push({ property: 1, week: 11, message: `${moveId}: best of weeks 9-12 (${w12.toFixed(1)}) below weeks 5-8 (${w8.toFixed(1)})` });
    }
    if (first !== undefined && w12 !== undefined) {
      compared++;
      // Reps at a rung are capped by the top of the prescribed range, so equal is the ceiling until the next climb succeeds.
      const capped = moveId.startsWith('ladder:') || moveIsReps(t, moveId);
      if (relaxed ? w12 < first * 0.9 : capped ? w12 < first : !(w12 > first)) r.violations.push({ property: 1, week: 11, message: `${moveId}: weeks 9-12 (${w12.toFixed(1)}) not above week 1 (${first.toFixed(1)})` });
    }
  }
  r.info.movesCompared = compared;
  if (series.size === 0) r.violations.push({ property: 1, message: 'no main or skill move was ever performed' });
  return r;
}
function moveIsReps(t: SimTrace, moveId: string): boolean {
  return t.history.some((p) => p.moveId === moveId && !!p.planned.reps && typeof p.sets[0]?.loadKg !== 'number');
}

// ---------------------------------------------------------------------------------------------------------------
// P2 Deload after overreach

type SigKind = 'ready' | 'hard' | 'sore' | 'drop';
interface SigEvent { day: number; kind: SigKind; groups?: MuscleGroup[] }

/** Fatigue signals as the doc defines them (4.7), detected from the athlete's own taps and logged sets. */
export function detectSignals(t: SimTrace): SigEvent[] {
  const ev: SigEvent[] = [];
  const last = new Map<string, { mean: number; key: string }>();
  for (const rec of t.days) {
    if (rec.before?.readiness !== undefined && rec.before.readiness <= 2) ev.push({ day: rec.day, kind: 'ready' });
    if (rec.before?.soreness.length) ev.push({ day: rec.day, kind: 'sore', groups: rec.before.soreness });
    // A run that felt too hard holds the run volume (4.8); the fatigue signal is about strength sessions (4.7).
    const out = rec.outcome;
    if (!out) continue;
    if (out.checkIns.some((c) => c.scope === 'session' && c.feel === 'too_hard')) ev.push({ day: rec.day, kind: 'hard' });
    let dropped = 0;
    for (const p of out.performances) {
      // a deload or lighter session, or one with another effort or set count, is not comparable: fewer reps there are no drop
      if (!p.planned.reps || p.planned.deload || p.planned.reduced) continue;
      const mean = p.sets.reduce((a, s) => a + (s.reps ?? 0), 0) / Math.max(1, p.sets.length);
      const key = `${p.planned.role}|${num(p.planned.loadKg) ? p.planned.loadKg : ''}|${p.planned.ladder?.stepKey ?? ''}|${p.planned.rir}|${p.planned.sets}`;     // a move's rep range differs by role
      const prev = last.get(p.moveId);
      if (prev && prev.key === key && mean < prev.mean * 0.95) dropped++;
      last.set(p.moveId, { mean, key });
    }
    if (dropped >= 2) ev.push({ day: rec.day, kind: 'drop' });
  }
  return ev;
}

/** Days on which two different fatigue signals are active inside 7 days, with a 14-day cooldown. */
export function overreachDays(t: SimTrace): number[] {
  const ev = detectSignals(t).sort((a, b) => a.day - b.day);
  const triggers: number[] = [];
  for (const e of ev) {
    const last = triggers[triggers.length - 1];
    if (last !== undefined && e.day < last + 14) continue;
    const win = ev.filter((x) => x.day <= e.day && x.day > e.day - 7 && (last === undefined || x.day > last));
    const kinds = new Set<string>();
    if (win.filter((x) => x.kind === 'ready').length >= 2) kinds.add('readiness_low');
    if (win.filter((x) => x.kind === 'hard').length >= 2) kinds.add('session_too_hard');
    if (win.some((x) => x.kind === 'drop')) kinds.add('perf_drop');
    const sore = new Map<MuscleGroup, number>();
    for (const x of win) if (x.kind === 'sore') for (const g of x.groups ?? []) sore.set(g, (sore.get(g) ?? 0) + 1);
    if ([...sore.values()].some((n) => n >= 2)) kinds.add('soreness_repeat');
    if (kinds.size >= 2) triggers.push(e.day);
  }
  return triggers;
}

/** Days the engine put a reactive deload in place: its own state said so, or it announced one. */
export function reactiveDeloadDays(t: SimTrace): number[] {
  const days = new Set<number>();
  let prev: number | undefined;
  for (const rec of t.days) {
    if (rec.reactiveDeloadAt !== undefined && rec.reactiveDeloadAt !== prev) days.add(Math.floor((rec.reactiveDeloadAt - t.origin) / DAY));
    prev = rec.reactiveDeloadAt ?? prev;
    for (const a of rec.adaptations) if (a.kind === 'deload' && a.explanation.code === 'deload_reactive') days.add(rec.day);
  }
  // One episode per 7 days.
  const sorted = [...days].sort((a, b) => a - b);
  const out: number[] = [];
  for (const d of sorted) if (!out.length || d - out[out.length - 1]! >= 7) out.push(d);
  return out;
}

export function checkDeload(t: SimTrace, _world: SimWorld, o: CheckOptions = DEFAULT_OPTIONS): PropertyResult {
  const r: PropertyResult = { id: 2, title: 'Deload after overreach', violations: [], info: {} };
  const triggers = overreachDays(t);
  const reactive = reactiveDeloadDays(t);
  r.info.overreach = triggers.length;
  r.info.reactiveDeloads = reactive.length;
  const sessions = plannedSessions(t).filter((s) => !s.generated);
  const plannedDeload = (day: number): boolean => {
    const w = Math.floor(day / 7);
    const b = t.program.blocks[Math.floor(w / 4)];
    return b?.weeks[w % 4]?.kind === 'deload';
  };
  for (const tr of triggers) {
    if (tr + 7 >= t.days.length) continue; // not observable inside the run
    if (plannedDeload(tr)) continue; // already deloading by plan
    // The recent peak is measured on ordinary loading sessions, not on ones that were themselves a reactive deload.
    const reactiveNow = (s: PlannedSession) => s.rec.reactiveDeloadAt !== undefined && s.rec.at + 7 * 3_600_000 >= s.rec.reactiveDeloadAt && s.rec.at + 7 * 3_600_000 < s.rec.reactiveDeloadAt + WEEK;
    const loading = sessions.filter((s) => s.day <= tr && !plannedDeload(s.day) && !reactiveNow(s));
    const prior = loading.slice(-3);
    if (prior.length < 2) continue;
    const peak = Math.max(...prior.map((s) => hardSets(s.plan)));
    const minRir = Math.min(...prior.map((s) => meanRir(s.plan)));
    const after = sessions.filter((s) => s.day > tr && s.day <= tr + 7);
    if (!after.length) continue;
    const next = after[0]!;
    // A planned deload week is itself the reduction the property asks for.
    const reduced = hardSets(next.plan) <= o.reducedShare * peak + EPS || meanRir(next.plan) >= minRir + 1 - EPS || plannedDeload(next.day);
    if (!reduced) {
      r.violations.push({ property: 2, day: next.day, message: `two fatigue signals by day ${tr}, but the next session (day ${next.day}) has ${hardSets(next.plan)} sets at RIR ${meanRir(next.plan).toFixed(1)} against a recent peak of ${peak} sets at RIR ${minRir.toFixed(1)}` });
    }
    const deloaded = after.some((s) => hardSets(s.plan) <= o.deloadShare * peak + EPS || meanRir(s.plan) >= minRir + 2 - EPS || plannedDeload(s.day));
    if (!deloaded) {
      r.violations.push({ property: 2, day: tr, message: `two fatigue signals by day ${tr}, but no session in the next 7 days is a deload (peak ${peak} sets, RIR ${minRir.toFixed(1)})` });
    }
  }
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// P3 Safe steps

function repsKey(it: PlannedExercise) { return it.reps ? `${it.reps[0]}-${it.reps[1]}` : ''; }

/**
 * Rungs between two steps of a ladder for this athlete. A world that knows which rungs the athlete can use (equipment,
 * limits) reports the distance along those; otherwise it is the distance on the full ladder.
 */
function rungSteps(t: SimTrace, world: SimWorld, ladderId: string, from: string, to: string): number {
  const own = world.rungDistance?.(t.athlete.assessment, ladderId, from, to);
  return own ?? Math.abs(rungIndex(world.ladders, ladderId, to) - rungIndex(world.ladders, ladderId, from));
}

export function checkSafeSteps(t: SimTrace, world: SimWorld, o: CheckOptions = DEFAULT_OPTIONS): PropertyResult {
  const r: PropertyResult = { id: 3, title: 'Safe steps', violations: [], info: {} };
  const last = new Map<string, { it: PlannedExercise; day: number }>();
  let pairs = 0;
  for (const s of plannedSessions(t)) {
    for (const it of s.plan.items) {
      if (it.role === 'warmup') continue;
      // The same move can serve as a main lift on one day and an accessory on another, with its own rep range.
      const key = `${it.moveId}|${it.role}`;
      const prevRole = last.get(key);
      last.set(key, { it, day: s.day });
      const prev = last.get(it.moveId);
      last.set(it.moveId, { it, day: s.day });
      if (!prev) continue;
      pairs++;
      const info = world.moves(it.moveId);
      const p = prev.it;
      if (num(p.loadKg) && num(it.loadKg) && it.loadKg > p.loadKg + EPS) {
        const inc = info?.incrementKg ?? 2.5;
        const cap = Math.max(inc, (isLowerMove(info) ? 0.075 : 0.05) * p.loadKg);
        if (it.loadKg - p.loadKg > cap + 0.01) {
          r.violations.push({ property: 3, day: s.day, message: `${it.moveId}: load ${p.loadKg} -> ${it.loadKg} kg exceeds the safe step ${cap.toFixed(2)} kg` });
        }
      }
      if (p.ladder && it.ladder) {
        const d = rungSteps(t, world, p.ladder.id, p.ladder.stepKey, it.ladder.stepKey);
        if (p.ladder.id === it.ladder.id && d > 1) {
          r.violations.push({ property: 3, day: s.day, message: `${it.moveId}: ladder ${p.ladder.stepKey} -> ${it.ladder.stepKey} moves ${d} rungs` });
        }
      }
      const q = prevRole?.it;
      if (q?.reps && it.reps && repsKey(q) !== repsKey(it)) {
        if (Math.abs(q.reps[0] - it.reps[0]) > o.maxRepShift || Math.abs(q.reps[1] - it.reps[1]) > o.maxRepShift) {
          r.violations.push({ property: 3, day: s.day, message: `${it.moveId}: rep range ${repsKey(q)} -> ${repsKey(it)} shifts more than ${o.maxRepShift}` });
        }
      }
      if (num(p.holdSec) && num(it.holdSec) && it.holdSec > p.holdSec + 5 + EPS && p.ladder?.stepKey === it.ladder?.stepKey) {
        r.violations.push({ property: 3, day: s.day, message: `${it.moveId}: hold ${p.holdSec} -> ${it.holdSec} s is more than one 5 s step` });
      }
    }
  }
  // The same limits on the Adaptation records themselves.
  for (const rec of t.days) {
    for (const a of rec.adaptations) {
      if (a.kind === 'load' && a.toKg > a.fromKg + EPS) {
        const info = world.moves(a.moveId);
        const cap = Math.max(info?.incrementKg ?? 2.5, (isLowerMove(info) ? 0.075 : 0.05) * a.fromKg);
        if (a.toKg - a.fromKg > cap + 0.01) r.violations.push({ property: 3, day: rec.day, message: `adaptation ${a.moveId}: ${a.fromKg} -> ${a.toKg} kg exceeds ${cap.toFixed(2)} kg` });
      }
      if (a.kind === 'ladder') {
        const lad = world.ladders.find((l) => l.steps.some((s) => s.key === a.from) && l.steps.some((s) => s.key === a.to));
        if (lad) {
          const d = rungSteps(t, world, lad.id, a.from, a.to);
          if (d > 1) r.violations.push({ property: 3, day: rec.day, message: `adaptation ${a.moveId}: ${a.from} -> ${a.to} moves ${d} rungs` });
        }
      }
    }
  }
  r.info.pairs = pairs;
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// P4 Time budget

export function checkTimeBudget(t: SimTrace, world: SimWorld, o: CheckOptions = DEFAULT_OPTIONS): PropertyResult {
  const r: PropertyResult = { id: 4, title: 'Time budget', violations: [], info: {} };
  let worstRatio = 0, n = 0;
  for (const s of plannedSessions(t)) {
    const b = s.rec.dayBudgetMin;
    const p = s.plan;
    n++;
    if (!p.items.length) r.violations.push({ property: 4, day: s.day, message: 'session has no exercises' });
    if (p.estMin > p.budgetMin + 0.05) r.violations.push({ property: 4, day: s.day, message: `estMin ${p.estMin} exceeds the plan's own budget ${p.budgetMin}` });
    if (p.budgetMin > b + 0.05) r.violations.push({ property: 4, day: s.day, message: `plan budget ${p.budgetMin} min exceeds the day's ${b} min` });
    if (p.estMin > b + 0.05) r.violations.push({ property: 4, day: s.day, message: `estimate ${p.estMin} min over the day's ${b} min` });
    const own = estimateSessionMinutes(p);
    if (own > b * (1 + o.estimateTol) + 0.5) r.violations.push({ property: 4, day: s.day, message: `independent estimate ${own.toFixed(1)} min over the day's ${b} min` });
    const eng = world.engine.estimateMinutes(p);
    if (eng > b + 0.5) r.violations.push({ property: 4, day: s.day, message: `estimateMinutes() ${eng.toFixed(1)} over the day's ${b} min` });
    const out = s.rec.outcome;
    // Compared on sessions the athlete could do as prescribed: a set that stops short of the range's floor ends early,
    // and that shows up as a miss for the adaptation properties instead.
    const asPrescribed = !!out && out.performances.every((pf) => !pf.planned.reps || pf.sets.every((s) => (s.reps ?? 0) >= pf.planned.reps![0]));
    if (out && out.completion >= 0.9 && asPrescribed) {
      const diff = Math.abs(out.durationMin - p.estMin);
      worstRatio = Math.max(worstRatio, diff / Math.max(1, p.estMin));
      if (diff > o.durationTol * p.estMin + o.durationSlackMin) {
        r.violations.push({ property: 4, day: s.day, message: `simulated ${out.durationMin.toFixed(1)} min vs estimate ${p.estMin} min` });
      }
    }
  }
  r.info.sessions = n;
  r.info.worstDurationError = Number(worstRatio.toFixed(3));
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// P5 Balance

const REQUIRED: Pattern[][] = [['squat', 'lunge'], ['hinge'], ['h_push'], ['v_push'], ['h_pull'], ['v_pull'], ['core']];

export function excludedPatterns(t: SimTrace, world: SimWorld): Set<Pattern> {
  const have = new Set<string>([...t.athlete.assessment.equipment, 'none']);
  const avoid = avoidAreas(t);
  const ok = (m: SimMoveInfo) => m.equipment.every((e) => have.has(e)) && !m.stresses.some((a) => avoid.includes(a));
  const out = new Set<Pattern>();
  for (const pat of new Set(world.allMoves().map((m) => m.pattern))) {
    if (!world.allMoves().some((m) => m.pattern === pat && ok(m))) out.add(pat);
  }
  return out;
}

export function checkBalance(t: SimTrace, world: SimWorld, _o: CheckOptions = DEFAULT_OPTIONS): PropertyResult {
  const r: PropertyResult = { id: 5, title: 'Balance', violations: [], info: {} };
  const excluded = excludedPatterns(t, world);
  const underMv: boolean[] = [];
  let weekNo = 0;
  const groupWeeks: Record<MuscleGroup, number[]> = Object.fromEntries(MUSCLES.map((g) => [g, [] as number[]])) as never;
  for (const block of t.program.blocks) {
    for (const wk of block.weeks) {
      const sessions = wk.days.filter((d) => d.type === 'strength' && d.session).map((d) => d.session!);
      const patCount = new Map<Pattern, number>();
      let push = 0, pull = 0;
      const g = emptyGroups();
      for (const s of sessions) {
        for (const it of s.items) {
          if (it.role === 'warmup') continue;
          const info = world.moves(it.moveId);
          if (!info) continue;
          patCount.set(info.pattern, (patCount.get(info.pattern) ?? 0) + 1);
          if (PUSH.includes(info.pattern)) push += it.sets;
          if (PULL.includes(info.pattern)) pull += it.sets;
          for (const m of info.primary) g[m] += it.sets;
          for (const m of info.secondary) g[m] += it.sets / 2;
        }
      }
      for (const group of REQUIRED) {
        if (group.every((p) => excluded.has(p))) continue;
        const n = group.reduce((a, p) => a + (patCount.get(p) ?? 0), 0);
        const need = group[0] === 'squat' && sessions.length >= 3 ? 2 : 1;
        if (n < need) r.violations.push({ property: 5, week: weekNo, message: `week ${weekNo + 1}: ${group.join('/')} appears ${n}x, needs ${need}` });
      }
      const pullable = !PULL.every((p) => excluded.has(p));
      if (pullable && pull < 0.9 * push - EPS) r.violations.push({ property: 5, week: weekNo, message: `week ${weekNo + 1}: pull sets ${pull} < 0.9 x push sets ${push}` });
      for (const m of MUSCLES) {
        const target = block.weeklySetTargets[m];
        if (target > 0) groupWeeks[m][weekNo] = g[m] / target;
      }
      weekNo++;
    }
  }
  for (const m of MUSCLES) {
    const a = groupWeeks[m];
    for (let w = 1; w < a.length; w++) {
      if (a[w] !== undefined && a[w - 1] !== undefined && a[w]! < 0.5 - EPS && a[w - 1]! < 0.5 - EPS) {
        r.violations.push({ property: 5, week: w, message: `${m} under its MV (half the week-1 target) in weeks ${w} and ${w + 1}` });
      }
    }
  }
  void underMv;
  r.info.weeks = weekNo;
  r.info.excluded = [...excluded].join(',') || '-';
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// P6 Runs away from heavy legs; run volume growth

export function checkRuns(t: SimTrace, world: SimWorld, o: CheckOptions = DEFAULT_OPTIONS): PropertyResult {
  const r: PropertyResult = { id: 6, title: 'Run placement and volume', violations: [], info: {} };
  const runDays = t.days.filter((d) => d.plan && isRun(d.plan) && d.plan.kind !== 'recovery');
  if (!runDays.length) return { ...r, skipped: 'no runs planned' };
  const heavy = new Map<number, boolean>();
  for (const rec of t.days) {
    if (!rec.plan || !isSession(rec.plan)) continue;
    const week = t.program.blocks[Math.min(Math.floor(rec.week / 4), t.program.blocks.length - 1)]!.weeks[rec.week % 4]!;
    const flagged = week.days[rec.weekday]?.lowerBodyLoad === 'heavy';
    heavy.set(rec.day, flagged || lowerBodyLoadOf(rec.plan, world.moves) === 'heavy');
  }
  for (const rec of runDays) {
    const run = rec.plan as import('../types').RunPlan;
    if (!['tempo', 'intervals', 'long'].includes(run.kind)) continue;
    for (const d of [rec.day - 1, rec.day + 1]) {
      if (heavy.get(d)) r.violations.push({ property: 6, day: rec.day, message: `${run.kind} run on day ${rec.day} sits next to a heavy lower-body day (${d})` });
    }
    if (heavy.get(rec.day)) r.violations.push({ property: 6, day: rec.day, message: `${run.kind} run on the same day as heavy lower-body work` });
  }
  // Weekly planned minutes, counting a skipped-and-repeated run once.
  const perWeek: number[] = Array(Math.ceil(t.days.length / 7)).fill(0);
  let prev: { kind: string; sec: number; done: boolean } | undefined;
  for (const rec of t.days) {
    const p = rec.plan && isRun(rec.plan) && rec.plan.kind !== 'recovery' ? rec.plan : undefined;
    if (p) {
      const repeat = prev && prev.kind === p.kind && prev.sec === p.durationSec && !prev.done;
      if (!repeat) perWeek[rec.week]! += p.durationSec / 60;
      prev = { kind: p.kind, sec: p.durationSec, done: rec.done };
    } else if (rec.plan) prev = undefined;
  }
  // A week may plan at most 10% above the peak of the previous four weeks, so a deload that bounces back to the
  // pre-deload volume is fine and a spike is not.
  perWeek.forEach((m, w) => {
    const peak = Math.max(0, ...perWeek.slice(Math.max(0, w - 4), w));
    if (m <= 0 || peak <= 0) return;
    if (m > peak * (1 + o.runGrowth) + o.runSlackMin) {
      r.violations.push({ property: 6, week: w, message: `week ${w + 1} plans ${m.toFixed(0)} run min vs a recent peak of ${peak.toFixed(0)} (+${(((m / peak) - 1) * 100).toFixed(0)}%)` });
    }
  });
  r.info.runMinPerWeek = perWeek.map((m) => Math.round(m)).join(',');
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// P10 Careful limits take their patterns out: with "Shoulder: careful" no planned or guided session in any
// week of the program holds an overhead push. Not part of checkAll: it applies only to athletes that carry such a limit.

export function checkCarefulExclusions(t: SimTrace, world: SimWorld): PropertyResult {
  const r: PropertyResult = { id: 10, title: 'Careful limits take their patterns out', violations: [], info: {} };
  const excluded = carefulExcludedPatterns(carefulAreas(t.athlete.assessment.limits));
  if (!excluded.size) return { ...r, skipped: 'no careful limit takes a pattern out' };
  const seen = new Set<string>();
  const flag = (where: string, it: PlannedExercise, week?: number, day?: number) => {
    const pat = world.moves(it.moveId)?.pattern;
    if (!pat || !excluded.has(pat) ) return;
    const key = `${where}:${it.moveId}`;
    if (seen.has(key)) return;
    seen.add(key);
    r.violations.push({ property: 10, ...(week !== undefined ? { week } : {}), ...(day !== undefined ? { day } : {}), message: `${where} holds ${it.moveId} (${pat}) while a careful limit takes ${pat} out` });
  };
  t.program.blocks.forEach((b) => b.weeks.forEach((w, wi) => w.days.forEach((d) => d.session?.items.forEach((it) => flag(`program block ${b.index + 1} week ${wi + 1} ${d.weekday}`, it, b.index * 4 + wi)))));
  for (const s of plannedSessions(t)) for (const it of s.plan.items) flag(`${s.generated ? 'guided' : 'planned'} session`, it, undefined, s.day);
  r.info.sessionsChecked = plannedSessions(t).length;
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// P7 Constraints

export function checkConstraints(t: SimTrace, world: SimWorld, _o: CheckOptions = DEFAULT_OPTIONS): PropertyResult {
  const r: PropertyResult = { id: 7, title: 'Constraints hold', violations: [], info: {} };
  const have = new Set<string>([...t.athlete.assessment.equipment, 'none']);
  const avoid = avoidAreas(t);
  const sessions = plannedSessions(t);
  const seen = new Set<string>();
  for (const s of sessions) {
    for (const it of s.plan.items) {
      const info = world.moves(it.moveId);
      if (!info) {
        if (!seen.has(`u${it.moveId}`)) { seen.add(`u${it.moveId}`); r.violations.push({ property: 7, day: s.day, message: `${it.moveId} is not in the pool` }); }
        continue;
      }
      const missing = info.equipment.filter((e) => !have.has(e));
      if (missing.length && !seen.has(`e${it.moveId}`)) { seen.add(`e${it.moveId}`); r.violations.push({ property: 7, day: s.day, message: `${it.moveId} needs ${missing.join(',')}, which the athlete lacks` }); }
      const hit = info.stresses.filter((a) => avoid.includes(a));
      if (hit.length && !seen.has(`a${it.moveId}`)) { seen.add(`a${it.moveId}`); r.violations.push({ property: 7, day: s.day, message: `${it.moveId} stresses ${hit.join(',')}, which is on the avoid list` }); }
    }
  }
  // A pain-flagged move is not progressed at its next appearance; a second pain in the same area within 14 days
  // keeps moves that stress the area out for 14 days.
  const painDays: { day: number; moveId: string; area?: BodyArea }[] = [];
  for (const rec of t.days) {
    for (const c of rec.outcome?.checkIns ?? []) if (c.scope === 'exercise' && c.feel === 'pain' && c.moveId) painDays.push({ day: rec.day, moveId: c.moveId, area: c.painArea });
  }
  for (const pd of painDays) {
    const at = sessions.find((s) => s.day === pd.day);
    const here = at?.plan.items.find((i) => i.moveId === pd.moveId);
    const next = sessions.find((s) => s.day > pd.day && s.plan.items.some((i) => i.moveId === pd.moveId));
    const there = next?.plan.items.find((i) => i.moveId === pd.moveId);
    if (!here || !there) continue;
    const up =
      (num(here.loadKg) && num(there.loadKg) && there.loadKg > here.loadKg + EPS) ||
      (here.ladder && there.ladder && rungIndex(world.ladders, there.ladder.id, there.ladder.stepKey) > rungIndex(world.ladders, here.ladder.id, here.ladder.stepKey)) ||
      (num(here.holdSec) && num(there.holdSec) && there.holdSec > here.holdSec + EPS) ||
      there.sets > here.sets;
    if (up) r.violations.push({ property: 7, day: next!.day, message: `${pd.moveId} was progressed after pain on day ${pd.day}` });
  }
  const byArea = new Map<BodyArea, number[]>();
  for (const pd of painDays) if (pd.area) byArea.set(pd.area, [...(byArea.get(pd.area) ?? []), pd.day]);
  for (const [area, days] of byArea) {
    for (let k = 1; k < days.length; k++) {
      if (days[k]! - days[k - 1]! > 14) continue;
      for (const s of sessions) {
        if (s.day <= days[k]! || s.day > days[k]! + 14) continue;
        for (const it of s.plan.items) {
          if (world.moves(it.moveId)?.stresses.includes(area)) {
            r.violations.push({ property: 7, day: s.day, message: `${it.moveId} stresses ${area} within 14 days of a second pain there (day ${days[k]})` });
          }
        }
      }
    }
  }
  r.info.sessionsChecked = sessions.length;
  r.info.painEvents = painDays.length;
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// P8 Explanations

const NUM = /\d+(?:\.\d+)?/g;

export function explanationProblems(e: Explanation, allowed: number[] = [], required: number[] = []): string[] {
  const out: string[] = [];
  if (!e.text || !e.text.trim()) return ['empty text'];
  if (e.text.length > 140) out.push(`${e.text.length} characters (max 140)`);
  const stripped = e.text.replace(/\d\.\d/g, '00');
  const terminators = (stripped.match(/[.!?](?=\s|$)/g) ?? []).length;
  if (terminators > 1 || (terminators === 1 && !/[.!?]$/.test(stripped.trim()))) out.push('not exactly one sentence');
  // A number may come from a numeric param or from digits inside a text param ("dropped 2 exercises").
  const fromText = Object.values(e.params).filter((v): v is string => typeof v === 'string').flatMap((v) => (v.match(NUM) ?? []).map(Number));
  const okNums = new Set<number>([...allowed, ...Object.values(e.params).filter(num), ...fromText]);
  for (const m of e.text.match(NUM) ?? []) {
    if (!okNums.has(Number(m))) out.push(`number ${m} is not in the fields or params`);
  }
  for (const n of required) if (!(e.text.match(NUM) ?? []).some((m) => Number(m) === n)) out.push(`text does not state ${n}`);
  return out;
}

function adaptationNumbers(a: Adaptation): { allowed: number[]; required: number[] } {
  switch (a.kind) {
    case 'load': return { allowed: [a.fromKg, a.toKg], required: [a.toKg] };
    case 'hold': return { allowed: [a.fromSec, a.toSec], required: [a.toSec] };
    case 'reps': return { allowed: [...a.from, ...a.to], required: [] };
    case 'sets': return { allowed: [a.from, a.to], required: [] };
    case 'run': return { allowed: [a.from, a.to].filter(num).flatMap((x) => [x, Math.round(x / 60)]), required: [] };
    default: return { allowed: [], required: [] };
  }
}

export function checkExplanations(t: SimTrace, _world: SimWorld, _o: CheckOptions = DEFAULT_OPTIONS): PropertyResult {
  const r: PropertyResult = { id: 8, title: 'Explanations match the changes', violations: [], info: {} };
  let n = 0;
  const check = (label: string, e: Explanation | undefined, a?: Adaptation, day?: number) => {
    n++;
    if (!e) { r.violations.push({ property: 8, day, message: `${label}: no explanation` }); return; }
    const { allowed, required } = a ? adaptationNumbers(a) : { allowed: [], required: [] };
    for (const p of explanationProblems(e, allowed, required)) r.violations.push({ property: 8, day, message: `${label}: ${p} ("${e.text.slice(0, 60)}")` });
  };
  for (const rec of t.days) {
    for (const a of rec.adaptations) check(`adaptation ${a.kind}`, a.explanation, a, rec.day);
    if (rec.plan && 'rest' in rec.plan) check('rest day', rec.plan.rest, undefined, rec.day);
  }
  for (const w of t.weeks) for (const a of w.adaptations) check(`week adaptation ${a.kind}`, a.explanation, a, w.week * 7 + 6);
  for (const b of t.program.blocks) for (const wk of b.weeks) for (const d of wk.days) if (d.explanation) check('day', d.explanation);
  r.info.explanations = n;
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// P9 Determinism

/** Everything an engine decided, in a form that can be compared byte for byte. */
export function traceDigest(t: SimTrace): string {
  return JSON.stringify({
    program: t.program,
    days: t.days.map((d) => ({ plan: d.plan, generated: d.generated, adaptations: d.adaptations, done: d.done, r: d.reactiveDeloadAt })),
    weeks: t.weeks.map((w) => w.adaptations),
    history: t.history, runs: t.runs, checkIns: t.checkIns,
  });
}

export function checkDeterminism(a: SimTrace, b: SimTrace): PropertyResult {
  const r: PropertyResult = { id: 9, title: 'Determinism', violations: [], info: {} };
  if (traceDigest(a) === traceDigest(b)) return r;
  const n = Math.min(a.days.length, b.days.length);
  let where = 'program';
  if (JSON.stringify(a.program.blocks[0]) === JSON.stringify(b.program.blocks[0])) {
    for (let i = 0; i < n; i++) {
      if (JSON.stringify([a.days[i]!.plan, a.days[i]!.adaptations]) !== JSON.stringify([b.days[i]!.plan, b.days[i]!.adaptations])) { where = `day ${i}`; break; }
      where = 'logs';
    }
  } else where = 'first block of the program';
  r.violations.push({ property: 9, message: `same inputs and seed gave different results (first difference: ${where})` });
  return r;
}

// ---------------------------------------------------------------------------------------------------------------

export function checkAll(t: SimTrace, world: SimWorld, o: CheckOptions = DEFAULT_OPTIONS): PropertyResult[] {
  return [
    checkMonotone(t, world, o), checkDeload(t, world, o), checkSafeSteps(t, world, o), checkTimeBudget(t, world, o),
    checkBalance(t, world, o), checkRuns(t, world, o), checkConstraints(t, world, o), checkExplanations(t, world, o),
  ];
}

export function formatViolations(rs: PropertyResult[], limit = 6): string {
  return rs.filter((r) => r.violations.length).map((r) => `P${r.id} ${r.title}: ${r.violations.length} violation(s)\n` +
    r.violations.slice(0, limit).map((v) => `  - ${v.message}`).join('\n')).join('\n');
}

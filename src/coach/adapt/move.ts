// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Per-move adaptation: what one finished move (sets logged against a plan, plus the user's tap) changes next time.
// docs/COACH.md 4.4 (progression) and 4.5 (check-in effects, exercise level). Pure; the same inputs give the same output.
//
// `prev` is the move's state from history BEFORE this session. reduceMove returns the state after it, so deriveState
// can fold sessions with the same function and never disagree with the adaptations that were shown to the user.
import type {
  Adaptation, BodyArea, Explanation, Feel, Level, MoveState, Pattern, Performance, PlannedExercise,
} from '../types';
import { fallbackInfo, type AdaptEnv, type MoveInfo } from './env';
import { explain } from './explain';

export const DAY_MS = 86_400_000;
export const PAIN_WINDOW_DAYS = 14;
export const REP_CEILING = 20;
export const HOLD_STEP_SEC = 5;
export const REGRESS_PCT = 0.075;              // 5-10% drop after two misses; 7.5% rounded to the smallest increment
export const LINEAR_STALL_MISSES = 3;
export const PERF_DROP_PCT = 0.05;
export const PROMOTE_MIN_REPS = 6;            // a bodyweight rung is climbed from at least this many reps; below it the rep range grows first

export interface MoveCtx {
  env: AdaptEnv;
  now: number;
  levelOf(pattern: Pattern): Level;
  /** A `careful` limit touches this move: load steps are halved. */
  careful(info: MoveInfo): boolean;
  /** False for moves that stress an `avoid` limit or a currently excluded area. */
  allowed(info: MoveInfo): boolean;
  painHistory: { area: BodyArea; at: number }[];
}

export interface PainFlag { moveId: string; area: BodyArea; at: number; repeat: boolean }

export interface MoveEvaluation {
  next: MoveState;
  adaptations: Adaptation[];
  /** First miss: nothing changes, but the user is told so. */
  hold?: Explanation;
  flag?: PainFlag;
  /** The score fell 5%+ against the best of the last two sessions. */
  perfDrop: boolean;
}

const roundTo = (x: number, step: number) => Math.round(Math.round(x / step) * step * 1000) / 1000;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** A planned or reactive deload, or a reduced session: fewer reps there say nothing about progress. */
export function isDeloadPerf(perf: Pick<Performance, 'sessionId' | 'planned'>): boolean {
  if (perf.planned.deload) return true;
  const m = /-w(\d+)-d\d+$/.exec(perf.sessionId);           // program session ids end -w<week from the start>-d<weekday>; every 4th week is the deload
  return !!m && Number(m[1]) % 4 === 3;
}

export function infoOf(env: AdaptEnv, p: PlannedExercise): MoveInfo {
  return env.move(p.moveId) ?? fallbackInfo(p.moveId, p);
}

function displayName(env: AdaptEnv, info: MoveInfo, ladder?: { id: string; stepKey: string }): string {
  return (ladder && env.stepName(ladder.id, ladder.stepKey)) || info.name;
}

/** The next load after a step: one smallest increment, never above max(increment, 5% upper / 7.5% lower of the load). */
export function nextLoadKg(base: number, info: MoveInfo, o: { linear: boolean; careful: boolean }): number {
  const inc = info.incrementKg;
  const cap = Math.max(inc, base * (info.region === 'lower' ? 0.075 : 0.05));
  // beginners' lower-body mains may take two increments, but only whole increments that stay inside the cap
  let step = o.linear && info.region === 'lower' ? Math.max(inc, Math.floor(Math.min(2 * inc, cap) / inc) * inc) : inc;
  if (o.careful) step = Math.max(0.25, roundTo(step / 2, 0.25));
  return r2(base + step);
}

/** The load after a two-miss regression: about 7.5% off, at least one increment, never below zero. */
export function regressedLoadKg(base: number, info: MoveInfo): number {
  const drop = Math.max(info.incrementKg, roundTo(base * REGRESS_PCT, info.incrementKg));
  return r2(Math.max(0, base - drop));
}

/** Estimated 1RM for loaded moves (Epley), reps for bodyweight, seconds for holds. */
export function scoreOf(p: PlannedExercise, sets: Performance['sets']): number {
  let best = 0;
  for (const s of sets) {
    const v = p.holdSec ? (s.holdSec ?? 0)
      : (s.loadKg ?? 0) > 0 ? (s.loadKg ?? 0) * (1 + (s.reps ?? 0) / 30)
      : (s.reps ?? 0);
    if (v > best) best = v;
  }
  return Math.round(best * 100) / 100;
}

function blankState(p: PlannedExercise, info: MoveInfo): MoveState {
  return {
    moveId: p.moveId, ladder: p.ladder ?? info.ladder, loadKg: p.loadKg, reps: p.reps ?? [0, 0], holdSec: p.holdSec,
    hitStreak: 0, missStreak: 0, topStreak: 0, painAt: [], blockMisses: 0, easyStreak: 0, painAreas: [], scores: [],
  };
}

export function evaluateMove(
  perf: Performance, feel: Feel | undefined, painArea: BodyArea | undefined, prev: MoveState | undefined, ctx: MoveCtx,
): MoveEvaluation {
  const p = perf.planned;
  const env = ctx.env;
  const info = infoOf(env, p);
  const st: MoveState = { ...(prev ?? blankState(p, info)), painAt: [...(prev?.painAt ?? [])], painAreas: [...(prev?.painAreas ?? [])] };
  const sets = perf.sets;
  const out: MoveEvaluation = { next: st, adaptations: [], perfDrop: false };
  if (sets.length === 0 && feel !== 'pain') return out;

  const ladder = st.ladder ?? p.ladder ?? info.ladder;
  const name = displayName(env, info, ladder);
  const isHold = !!p.holdSec;
  const lo = p.reps?.[0] ?? 0;
  const hi = p.reps?.[1] ?? 0;
  const planned = typeof p.loadKg === 'number' ? p.loadKg : undefined;
  const loads = sets.map((s) => s.loadKg).filter((x): x is number => typeof x === 'number');
  const used = loads.length ? Math.max(...loads) : planned;
  const base = used ?? 0;

  // ---- pain: stop, swap, flag. Never progress a painful move. ------------------------------------------------------
  if (feel === 'pain') {
    const area = painArea ?? info.stresses[0];
    st.lastFeel = 'pain';
    st.topStreak = 0; st.hitStreak = 0; st.easyStreak = 0; st.scores = [];
    if (!area) {
      out.adaptations.push({ scope: 'next_session', kind: 'drop', moveId: p.moveId, explanation: explain('pain_drop', { name, area: 'body' }) });
      return out;
    }
    st.painAt.push(ctx.now); st.painAreas!.push(area);
    const repeat = ctx.painHistory.some((h) => h.area === area && ctx.now - h.at < PAIN_WINDOW_DAYS * DAY_MS && h.at < ctx.now);
    out.flag = { moveId: p.moveId, area, at: ctx.now, repeat };
    out.adaptations.push(replaceMove(ctx, p.moveId, name, area, repeat, 'next_session'));
    return out;
  }

  // ---- calibration: the first logged set sets the working weight (about 90% of the estimate) ------------------------
  if (p.loadKg === 'calibrate' || st.loadKg === 'calibrate') {
    const best = sets.filter((s) => (s.loadKg ?? 0) > 0 && (s.reps ?? 0) > 0)
      .sort((a, b) => (b.loadKg! * (1 + b.reps! / 30)) - (a.loadKg! * (1 + a.reps! / 30)))[0];
    if (best) {
      const e1rm = best.loadKg! * (1 + best.reps! / 30);
      const working = e1rm / (1 + ((hi || best.reps!) + p.rir) / 30);
      // Reaching the top of the range on the first sets means the weight was light, never a reason to start lower than it.
      const floor = hi > 0 && best.reps! >= hi ? best.loadKg! : 0;
      const to = Math.max(info.incrementKg, floor, roundTo(working * 0.9, info.incrementKg));
      st.loadKg = to; st.lastLoadKg = best.loadKg; st.lastFeel = feel; st.scores = [];
      out.adaptations.push({ scope: 'next_session', kind: 'load', moveId: p.moveId, fromKg: best.loadKg!, toKg: to,
        explanation: explain('calibrate', { name, to, from: best.loadKg!, reps: best.reps! }) });
    }
    return out;
  }

  // ---- a deload session: nothing is judged, nothing progresses --------------------------------------------------------
  if (isDeloadPerf(perf)) {
    const sess = sets.map((x) => x.loadKg).filter((x): x is number => typeof x === 'number');
    if (sess.length) st.lastLoadKg = Math.max(...sess);
    st.lastFeel = feel;
    return out;
  }
  const reduced = !!p.reduced;

  // ---- classify the session for this move --------------------------------------------------------------------------
  const rpes = sets.map((s) => s.rpe).filter((x): x is number => typeof x === 'number');
  const avgRpe = rpes.length ? rpes.reduce((a, b) => a + b, 0) / rpes.length : undefined;
  const targetRpe = 10 - p.rir;
  const belowMin = (s: Performance['sets'][number]) => isHold ? (s.holdSec ?? 0) < 0.8 * p.holdSec! : (s.reps ?? 0) < lo;
  const atTop = (s: Performance['sets'][number]) => isHold ? (s.holdSec ?? 0) >= p.holdSec! : (s.reps ?? 0) >= hi;
  const repsMissed = sets.some(belowMin);
  const rpeMissed = avgRpe !== undefined && avgRpe > targetRpe + 1;
  // a miss on a lighter session (fatigue, soreness, low readiness) is the reason it was lighter, not a failed target
  if (reduced && (repsMissed || rpeMissed)) return out;
  const miss = repsMissed || rpeMissed;
  const tooHard = feel === 'too_hard';
  const tooEasy = feel === 'too_easy';
  const top = !miss && sets.length >= p.sets && sets.every(atTop) && (avgRpe === undefined || avgRpe <= targetRpe);

  // streaks and the performance score
  const score = scoreOf(p, sets);
  const recent = (st.scores ?? []).slice(-2);
  out.perfDrop = recent.length > 0 && score > 0 && score <= Math.max(...recent) * (1 - PERF_DROP_PCT);
  st.scores = [...(st.scores ?? []), score].slice(-3);
  st.missStreak = miss ? st.missStreak + 1 : 0;
  st.hitStreak = miss ? 0 : st.hitStreak + 1;
  st.topStreak = top && !tooHard ? st.topStreak + 1 : 0;
  st.easyStreak = tooEasy && !miss ? (st.easyStreak ?? 0) + 1 : 0;
  st.blockMisses = (st.blockMisses ?? 0) + (miss ? 1 : 0);
  st.lastFeel = feel;
  st.lastLoadKg = used;
  if (st.blockMisses >= LINEAR_STALL_MISSES) st.mode = 'double';
  const careful = ctx.careful(info);
  const painBlocked = st.painAt.some((t) => ctx.now - t < PAIN_WINDOW_DAYS * DAY_MS && t < ctx.now);

  // ---- misses: first one holds, the second regresses ---------------------------------------------------------------
  if (miss) {
    if (st.missStreak < 2) {
      out.hold = explain('first_miss', isHold ? { name, lo: p.holdSec! } : used !== undefined && used > 0 ? { name, lo, load: used } : { name, lo });
      return out;
    }
    const reset = () => { st.missStreak = 0; st.topStreak = 0; st.easyStreak = 0; st.scores = []; };
    if (isHold) {
      const to = Math.max(HOLD_STEP_SEC, roundTo(p.holdSec! * 0.8, HOLD_STEP_SEC));
      if (to < p.holdSec!) {
        out.adaptations.push({ scope: 'next_session', kind: 'hold', moveId: p.moveId, fromSec: p.holdSec!, toSec: to,
          explanation: explain('missed_twice', { name, unit: 's', from: p.holdSec!, to }) });
        st.holdSec = to; reset();
      }
      return out;
    }
    if (planned !== undefined && (info.measure === 'load' || planned > 0)) {
      const to = regressedLoadKg(base, info);
      if (to < base) {
        out.adaptations.push({ scope: 'next_session', kind: 'load', moveId: p.moveId, fromKg: base, toKg: to,
          explanation: explain('missed_twice', { name, unit: 'kg', lo, from: base, to }) });
        st.loadKg = to; reset();
      }
      return out;
    }
    const easier = ladder ? env.ladderStep(ladder.id, ladder.stepKey, -1) : undefined;
    if (ladder && easier) {
      const toName = env.stepName(ladder.id, easier) ?? easier;
      out.adaptations.push({ scope: 'next_session', kind: 'ladder', moveId: p.moveId, from: ladder.stepKey, to: easier,
        explanation: explain('missed_twice', { name, unit: 'rung', lo, to: toName }) });
      st.ladder = { id: ladder.id, stepKey: easier }; reset();
    } else if (lo > 1) {
      const to: [number, number] = [Math.max(1, lo - 2), Math.max(2, hi - 2)];
      out.adaptations.push({ scope: 'next_session', kind: 'reps', moveId: p.moveId, from: [lo, hi], to,
        explanation: explain('missed_twice', { name, unit: 'reps', lo, toMin: to[0], toMax: to[1] }) });
      st.reps = to; reset();
    }
    return out;
  }

  // ---- progression -------------------------------------------------------------------------------------------------
  if (tooHard || painBlocked) return out;     // no progression on a too-hard day or a move with a recent pain flag

  const levelBeginner = ctx.levelOf(info.pattern) === 'beginner';
  const linear = p.role === 'main' && levelBeginner && (st.mode ?? 'linear') === 'linear' && (st.blockMisses ?? 0) < LINEAR_STALL_MISSES;

  if (isHold) {
    if (!top) return out;
    const target = info.holdTargetSec ?? 60;
    const to = p.holdSec! + HOLD_STEP_SEC;
    if (to > target) {
      const next = ladder ? env.ladderStep(ladder.id, ladder.stepKey, 1) : undefined;
      if (ladder && next) {
        const toName = env.stepName(ladder.id, next) ?? next;
        out.adaptations.push({ scope: 'next_session', kind: 'ladder', moveId: p.moveId, from: ladder.stepKey, to: next,
          explanation: explain('ladder_up', { name, via: 'top', sets: p.sets, reps: `${p.holdSec} s`, to: toName }) });
        st.ladder = { id: ladder.id, stepKey: next }; st.holdSec = info.startHoldSec ?? 10;
        st.topStreak = 0; st.easyStreak = 0; st.scores = [];
      }
      return out;
    }
    out.adaptations.push({ scope: 'next_session', kind: 'hold', moveId: p.moveId, fromSec: p.holdSec!, toSec: to,
      explanation: explain('hold_up', { name, from: p.holdSec!, to }) });
    st.holdSec = to;
    return out;
  }

  const byLoad = planned !== undefined && (info.measure === 'load' || planned > 0);
  if (byLoad) {
    const ok = top || (tooEasy) || (linear && !repsMissed);
    if (!ok) return out;
    const to = nextLoadKg(base, info, { linear, careful });
    const code = top ? 'top_of_range' : tooEasy ? 'too_easy' : 'load_up';
    out.adaptations.push({ scope: 'next_session', kind: 'load', moveId: p.moveId, fromKg: base, toKg: to,
      explanation: explain(code, { name, unit: 'kg', sets: p.sets, reps: hi, from: base, to }) });
    st.loadKg = to; st.topStreak = 0; st.easyStreak = 0;
    return out;
  }

  // bodyweight reps: two top sessions or two too-easy sessions move one rung; one too-easy nudges the range floor.
  if (!p.reps) return out;
  // The top of a low range (a max of 6 less 3 in reserve is 3 reps) says little: grow the range before moving to a harder rung.
  const lowTop = st.topStreak >= 2 && (st.easyStreak ?? 0) < 2 && hi < PROMOTE_MIN_REPS && hi < REP_CEILING;
  if (lowTop) {
    const to: [number, number] = [Math.min(lo + 1, hi), hi + 1];
    out.adaptations.push({ scope: 'next_session', kind: 'reps', moveId: p.moveId, from: [lo, hi], to,
      explanation: explain('range_up', { name, fromMin: lo, fromMax: hi, toMin: to[0], toMax: to[1] }) });
    st.reps = to; st.topStreak = 0; st.easyStreak = 0; st.scores = [];
    return out;
  }
  const promote = st.topStreak >= 2 || (st.easyStreak ?? 0) >= 2;
  if (promote) {
    const via = st.topStreak >= 2 ? 'top' : 'easy';
    const next = ladder ? env.ladderStep(ladder.id, ladder.stepKey, 1) : undefined;
    if (ladder && next) {
      const toName = env.stepName(ladder.id, next) ?? next;
      out.adaptations.push({ scope: 'next_session', kind: 'ladder', moveId: p.moveId, from: ladder.stepKey, to: next,
        explanation: explain('ladder_up', { name, via, sets: p.sets, reps: hi, to: toName }) });
      st.ladder = { id: ladder.id, stepKey: next };
    } else if (info.canAddLoad) {
      const to = r2(base + 2.5);
      out.adaptations.push({ scope: 'next_session', kind: 'load', moveId: p.moveId, fromKg: base, toKg: to,
        explanation: explain(via === 'top' ? 'top_of_range' : 'too_easy', { name, unit: 'kg', sets: p.sets, reps: hi, from: base, to }) });
      st.loadKg = to;
    } else if (hi < REP_CEILING) {
      const to: [number, number] = [Math.min(lo + 2, REP_CEILING - 1), Math.min(hi + 2, REP_CEILING)];
      out.adaptations.push({ scope: 'next_session', kind: 'reps', moveId: p.moveId, from: [lo, hi], to,
        explanation: explain('too_easy', { name, unit: 'reps', fromMin: lo, fromMax: hi, toMin: to[0], toMax: to[1] }) });
      st.reps = to;
    } else return out;
    st.topStreak = 0; st.easyStreak = 0; st.scores = [];
    return out;
  }
  if (tooEasy && (lo + 1 < hi || hi < REP_CEILING)) {
    // one step now: the floor comes up, and a range with no room left moves up by a rep
    const to: [number, number] = lo + 1 < hi ? [lo + 1, hi] : [lo + 1, hi + 1];
    out.adaptations.push({ scope: 'next_session', kind: 'reps', moveId: p.moveId, from: [lo, hi], to,
      explanation: explain('too_easy', { name, unit: 'reps', fromMin: lo, fromMax: hi, toMin: to[0], toMax: to[1] }) });
    st.reps = to;
  }
  return out;
}

/** The move that takes over when `moveId` hurts `area`: an easier rung or another pool move, else drop. */
export function replaceMove(
  ctx: MoveCtx, moveId: string, name: string, area: BodyArea, repeat: boolean, scope: Adaptation['scope'],
): Adaptation {
  const alt = ctx.env.alternatives(moveId, area).find((id) => {
    const i = ctx.env.move(id);
    return !i || ctx.allowed(i);
  });
  const code = repeat ? 'pain_repeat' : alt ? 'pain' : 'pain_drop';
  if (alt) {
    const toName = ctx.env.move(alt)?.name ?? alt;
    return { scope, kind: 'swap', from: moveId, to: alt, explanation: explain(code, { name, area, to: toName, days: PAIN_WINDOW_DAYS, weeks: 2 }) };
  }
  return { scope, kind: 'drop', moveId, explanation: explain(code, { name, area, days: PAIN_WINDOW_DAYS, weeks: 2 }) };
}

/** Fold one finished move into its state (the state half of evaluateMove), for deriveState. */
export function reduceMove(
  perf: Performance, feel: Feel | undefined, painArea: BodyArea | undefined, prev: MoveState | undefined, ctx: MoveCtx,
): MoveState {
  return evaluateMove(perf, feel, painArea, prev, ctx).next;
}

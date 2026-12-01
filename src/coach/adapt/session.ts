// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Adaptation after a finished session: per-move progression, pain swaps, session-level feel, reactive deload.
import { LADDERS } from '../../data/catalog/ladders';
import type {
  Adaptation, BodyArea, CheckIn, CoachState, FatigueSignal, Level, MoveState, Pattern, Performance, Program,
} from '../types';
import { makeEnv, type AdaptEnv, type MoveInfo } from './env';
import { explain } from './explain';
import { assessFatigue, fatigueEventsFrom, mergeSignals, triggerLabel, type FatigueAssessment } from './fatigue';
import { DAY_MS, PAIN_WINDOW_DAYS, evaluateMove, infoOf, replaceMove, type MoveCtx, type PainFlag } from './move';

export interface AdaptOpts {
  /** Move knowledge (from the pool). Without it every move is treated as an upper-body, 2.5 kg step move. */
  env?: AdaptEnv;
  /** Epoch ms. Defaults to the latest timestamp among the inputs so results never depend on the clock. */
  now?: number;
}

let defaultEnv: AdaptEnv | undefined;
export const envOf = (o?: AdaptOpts): AdaptEnv => o?.env ?? (defaultEnv ??= makeEnv([], LADDERS));

export interface MoveHold { moveId: string; explanation: import('../types').Explanation }

export interface SessionEvaluation {
  adaptations: Adaptation[];
  /** Misses that only repeat the target (first miss): not changes, but the user still gets a sentence. */
  holds: MoveHold[];
  /** Updated state for the moves in this session. Merge over state.moves. */
  moves: Record<string, MoveState>;
  flags: PainFlag[];
  /** Areas to keep out of the plan, from a second pain flag in the same area within 14 days. */
  exclusions: { area: BodyArea; until: number }[];
  /** New fatigue events from this session; append to state.fatigue.signals. */
  fatigueEvents: FatigueSignal[];
  fatigue: FatigueAssessment;
}

export function currentBlock(program: Program) {
  return program.blocks[program.blocks.length - 1];
}

export function makeCtx(program: Program, state: CoachState, env: AdaptEnv, now: number): MoveCtx {
  const block = currentBlock(program);
  const limits = program.assessment.limits;
  const excluded = (state.exclusions ?? []).filter((e) => e.until === undefined || e.until > now).map((e) => e.area);
  const painHistory: { area: BodyArea; at: number }[] = [];
  for (const m of Object.values(state.moves ?? {})) {
    m.painAt.forEach((at, i) => { const area = m.painAreas?.[i]; if (area) painHistory.push({ area, at }); });
  }
  return {
    env, now,
    levelOf: (pattern: Pattern): Level => state.level?.[pattern] ?? block?.levelAtStart ?? program.assessment.level,
    careful: (info: MoveInfo) => limits.some((l) => l.severity === 'careful' && info.stresses.includes(l.area)),
    allowed: (info: MoveInfo) =>
      !limits.some((l) => l.severity === 'avoid' && info.stresses.includes(l.area)) && !info.stresses.some((a) => excluded.includes(a)),
    painHistory,
  };
}

const latest = <T extends { at: number }>(xs: T[]): T | undefined => xs.reduce<T | undefined>((a, x) => (!a || x.at >= a.at ? x : a), undefined);

function inputsNow(perf: Performance[], checkIns: CheckIn[], o?: AdaptOpts): number {
  return o?.now ?? Math.max(0, ...perf.map((p) => p.at), ...checkIns.map((c) => c.at));
}

export function evaluateSession(
  program: Program, state: CoachState, perf: Performance[], checkIns: CheckIn[], opts: AdaptOpts = {},
): SessionEvaluation {
  const env = envOf(opts);
  const now = inputsNow(perf, checkIns, opts);
  const ctx = makeCtx(program, state, env, now);
  const sessionId = perf[0]?.sessionId;
  const mine = checkIns.filter((c) => !c.sessionId || !sessionId || c.sessionId === sessionId);
  const sessionCheck = latest(mine.filter((c) => c.scope === 'session'));

  const res: SessionEvaluation = {
    adaptations: [], holds: [], moves: {}, flags: [], exclusions: [], fatigueEvents: [],
    fatigue: { triggers: [], level: 0, alreadyDeloading: false },
  };
  let drops = 0;
  const painedMoves = new Set<string>();

  for (const p of perf) {
    const ex = latest(mine.filter((c) => c.scope === 'exercise' && c.moveId === p.moveId));
    let feel = ex?.feel;
    let area = ex?.painArea;
    // a session-level pain tap names an area: it applies to the moves that load that area
    if (!feel && sessionCheck?.feel === 'pain' && sessionCheck.painArea && infoOf(env, p.planned).stresses.includes(sessionCheck.painArea)) {
      feel = 'pain'; area = sessionCheck.painArea;
    }
    const ev = evaluateMove(p, feel, area, state.moves?.[p.moveId], { ...ctx, now: ex?.at ?? p.at ?? now });
    res.moves[p.moveId] = ev.next;
    res.adaptations.push(...ev.adaptations);
    if (ev.hold) res.holds.push({ moveId: p.moveId, explanation: ev.hold });
    if (ev.perfDrop) drops++;
    if (ev.flag) {
      res.flags.push(ev.flag);
      painedMoves.add(p.moveId);
    }
  }

  // a second pain flag in one area inside 14 days: keep that area out for two weeks and swap every slot that loads it
  for (const f of res.flags.filter((x) => x.repeat)) {
    if (res.exclusions.some((e) => e.area === f.area)) continue;
    res.exclusions.push({ area: f.area, until: f.at + PAIN_WINDOW_DAYS * DAY_MS });
    const swapped = new Set(res.adaptations.flatMap((a) => (a.kind === 'swap' ? [a.from] : a.kind === 'drop' ? [a.moveId] : [])));
    for (const slot of currentBlock(program)?.slots ?? []) {
      const info = env.move(slot.moveId);
      if (!info || !info.stresses.includes(f.area) || swapped.has(slot.moveId)) continue;
      swapped.add(slot.moveId);
      res.adaptations.push(replaceMove(ctx, slot.moveId, info.name, f.area, true, 'next_week'));
    }
  }

  // session-level feel: too hard takes a set off the two most tiring items next time
  if (sessionCheck?.feel === 'too_hard') {
    const rank = perf
      .filter((p) => (p.planned.role === 'main' || p.planned.role === 'accessory') && p.planned.sets > 1 && !painedMoves.has(p.moveId))
      .map((p) => ({ p, info: infoOf(env, p.planned) }))
      .sort((a, b) => b.info.fatigueCost - a.info.fatigueCost
        || (a.p.planned.role === 'main' ? 0 : 1) - (b.p.planned.role === 'main' ? 0 : 1)
        || b.p.planned.sets - a.p.planned.sets || a.p.moveId.localeCompare(b.p.moveId))
      .slice(0, 2);
    for (const { p, info } of rank) {
      res.adaptations.push({ scope: 'next_session', kind: 'sets', target: p.moveId, from: p.planned.sets, to: p.planned.sets - 1,
        explanation: explain('session_too_hard', { name: info.name, from: p.planned.sets, to: p.planned.sets - 1 }) });
    }
  }

  // fatigue: raw events from the taps, plus a performance drop when two or more moves fell 5%+
  res.fatigueEvents = fatigueEventsFrom(mine);
  if (drops >= 2) res.fatigueEvents.push({ kind: 'perf_drop', at: now });
  const all = mergeSignals(state.fatigue?.signals ?? [], res.fatigueEvents);
  res.fatigue = assessFatigue(all, now, state.fatigue?.reactiveDeloadAt);
  if (!res.fatigue.alreadyDeloading) {
    const labels = res.fatigue.triggers.map(triggerLabel);
    if (res.fatigue.level === 1) {
      res.adaptations.push({ scope: 'next_session', kind: 'deload', range: 'session', explanation: explain('deload_session', { signal: labels[0]! }) });
    } else if (res.fatigue.level === 2) {
      res.adaptations.push({ scope: 'next_week', kind: 'deload', range: 'week', explanation: explain('deload_reactive', { signals: labels.join(' and ') }) });
    }
  }
  return res;
}

/** docs/COACH.md `adaptAfterSession`. `state` must be derived from history BEFORE `perf`; opts.env supplies move facts. */
export function adaptAfterSession(
  program: Program, state: CoachState, perf: Performance[], checkIns: CheckIn[], opts: AdaptOpts = {},
): Adaptation[] {
  return evaluateSession(program, state, perf, checkIns, opts).adaptations;
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Deloads, overreach detection and check-in effects. docs/COACH.md sections 4.5 and 4.7.
import type { BodyArea, CheckIn, FatigueSignal, Level, MuscleGroup } from '../types';
import { DELOAD_RIR_ADD, DELOAD_SET_FACTOR } from './goals';

const DAY = 86_400_000;
export const SIGNAL_WINDOW_MS = 7 * DAY;
export const PERF_DROP_PCT = 0.05;
export const PAIN_REPEAT_WINDOW_MS = 14 * DAY;
export const PAIN_EXCLUSION_MS = 14 * DAY;

// --- Planned deload -------------------------------------------------------------------------------------------

export function weekKind(weekIndex: number): 'loading' | 'deload' {
  return weekIndex % 4 === 3 ? 'deload' : 'loading';
}

/** Deload week: sets x0.6 (beginners x0.75), RIR +2, loads held. */
export function deloadPrescription(sets: number, rir: number, level: Level): { sets: number; rir: number; holdLoads: true } {
  return { sets: Math.max(1, Math.round(sets * DELOAD_SET_FACTOR[level])), rir: Math.min(5, rir + DELOAD_RIR_ADD), holdLoads: true };
}

// --- Reactive deload ---------------------------------------------------------------------------------------------

export interface ScoreEntry { moveId: string; at: number; score: number }

/** Same-load comparison: a score (e1RM, rung x 100 + reps, hold seconds) down 5% or more counts as a drop. */
export function scoreDropped(prev: number, cur: number): boolean {
  return prev > 0 && cur <= prev * (1 - PERF_DROP_PCT) + 1e-9;
}

/**
 * Signals in the rolling 7 days (each kind counts once):
 * readiness <= 2 twice; two session check-ins "too hard"; a performance drop on 2+ moves (latest vs previous session);
 * the same muscle group sore at two session starts.
 */
export function detectSignals(i: { now: number; checkIns: CheckIn[]; scores?: ScoreEntry[] }): FatigueSignal[] {
  const from = i.now - SIGNAL_WINDOW_MS;
  const inWindow = i.checkIns.filter((c) => c.at > from && c.at <= i.now);
  const out: FatigueSignal[] = [];

  const low = inWindow.filter((c) => c.scope === 'before' && c.readiness !== undefined && c.readiness <= 2);
  if (low.length >= 2) out.push({ kind: 'readiness_low', at: low[low.length - 1]!.at });

  const hard = inWindow.filter((c) => c.scope === 'session' && c.feel === 'too_hard');
  if (hard.length >= 2) out.push({ kind: 'session_too_hard', at: hard[hard.length - 1]!.at });

  const byMove = new Map<string, ScoreEntry[]>();
  for (const s of (i.scores ?? []).filter((x) => x.at <= i.now).sort((a, b) => a.at - b.at)) {
    byMove.set(s.moveId, [...(byMove.get(s.moveId) ?? []), s]);
  }
  const dropped: number[] = [];
  byMove.forEach((list) => {
    if (list.length < 2) return;
    const cur = list[list.length - 1]!, prev = list[list.length - 2]!;
    if (cur.at > from && scoreDropped(prev.score, cur.score)) dropped.push(cur.at);
  });
  if (dropped.length >= 2) out.push({ kind: 'perf_drop', at: Math.max(...dropped) });

  const sore = new Map<MuscleGroup, number[]>();
  for (const c of inWindow.filter((x) => x.scope === 'before')) {
    for (const g of new Set(c.soreness)) sore.set(g, [...(sore.get(g) ?? []), c.at]);
  }
  const repeats = [...sore.values()].filter((ats) => ats.length >= 2).map((ats) => Math.max(...ats));
  if (repeats.length > 0) out.push({ kind: 'soreness_repeat', at: Math.max(...repeats) });

  return out;
}

export type FatigueAction =
  | { action: 'none' }
  | { action: 'reduce_next' }                       // one signal: next session as if readiness were 2
  | { action: 'deload_now'; weeks: number };        // two or more: deload within 7 days, loading weeks restart after it

export function fatigueAction(signals: FatigueSignal[]): FatigueAction {
  const kinds = new Set(signals.map((s) => s.kind));
  if (kinds.size >= 2) return { action: 'deload_now', weeks: 1 };
  if (kinds.size === 1) return { action: 'reduce_next' };
  return { action: 'none' };
}

/** Week kinds after a reactive deload is pulled forward: the deload week, then the loading weeks start again. */
export function weekKindsAfterReactive(): ('loading' | 'deload')[] {
  return ['deload', 'loading', 'loading', 'loading'];
}

/** Ignore a second reactive deload right after one: at least 14 days between them. */
export function reactiveDeloadAllowed(lastReactiveAt: number | undefined, now: number): boolean {
  return lastReactiveAt === undefined || now - lastReactiveAt >= 14 * DAY;
}

// --- Session-level effects of check-ins (4.5) ------------------------------------------------------------------

export interface SessionAdjust {
  setsPerItemDelta: number;      // added to every working item (min 1 set each)
  rirAdd: number;
  allowLoadIncrease: boolean;
  recovery?: boolean;            // offer 20 min mobility + easy zone 2 instead
}

export const NO_ADJUST: SessionAdjust = { setsPerItemDelta: 0, rirAdd: 0, allowLoadIncrease: true };

export function readinessAdjust(readiness?: number): SessionAdjust {
  if (readiness === undefined || readiness >= 3) return NO_ADJUST;
  if (readiness <= 1) return { setsPerItemDelta: -1, rirAdd: 1, allowLoadIncrease: false, recovery: true };
  return { setsPerItemDelta: -1, rirAdd: 1, allowLoadIncrease: false };
}

/** Combine adjustments: deltas add (floored at -1 per item, RIR +2 max) and increases stay blocked if any blocks them. */
export function combineAdjust(...xs: SessionAdjust[]): SessionAdjust {
  return xs.reduce<SessionAdjust>((a, b) => ({
    setsPerItemDelta: Math.max(-1, a.setsPerItemDelta + b.setsPerItemDelta),
    rirAdd: Math.min(2, a.rirAdd + b.rirAdd),
    allowLoadIncrease: a.allowLoadIncrease && b.allowLoadIncrease,
    recovery: a.recovery || b.recovery || undefined,
  }), NO_ADJUST);
}

export function adjustForAction(a: FatigueAction): SessionAdjust {
  return a.action === 'none' ? NO_ADJUST : readinessAdjust(2);
}

/** Sore group that the plan hits heavily: its sets drop by a third (rounded), never below 1. */
export function soreSets(sets: number): number {
  return Math.max(1, Math.round((sets * 2) / 3));
}

/** Session "too hard": take one set from the two highest-fatigue items (never below 1 set). Ties keep plan order. */
export function easeAfterTooHardSession(items: { id: string; fatigueCost: number; sets: number }[]): Record<string, number> {
  const ranked = items.map((it, idx) => ({ it, idx })).sort((a, b) => b.it.fatigueCost - a.it.fatigueCost || a.idx - b.idx);
  const out: Record<string, number> = {};
  for (const it of items) out[it.id] = it.sets;
  for (const { it } of ranked.slice(0, 2)) out[it.id] = Math.max(1, it.sets - 1);
  return out;
}

// --- Weekly volume adaptation -----------------------------------------------------------------------------------

export interface WeekFeelCounts { sessionTooHard: number; sessionTooEasy: number }
export interface SetChange { group: MuscleGroup; from: number; to: number; reason: 'under_mv' | 'too_easy' }

/**
 * End-of-week set targets. Two "too hard" sessions hold everything; two "too easy" sessions add one set to groups below
 * the cap that were also under target; a group under MV for two weeks gets a set regardless (unless held).
 */
export function adjustWeeklySets(i: {
  targets: Record<MuscleGroup, number>; done: Record<MuscleGroup, number[]>;   // done: last weeks, oldest first
  mv: Record<MuscleGroup, number>; caps: Record<MuscleGroup, number>; feels: WeekFeelCounts;
}): SetChange[] {
  const hold = i.feels.sessionTooHard >= 2;
  const out: SetChange[] = [];
  (Object.keys(i.targets) as MuscleGroup[]).forEach((g) => {
    const cur = i.targets[g];
    const weeks = i.done[g] ?? [];
    const underMv = weeks.length >= 2 && weeks.slice(-2).every((d) => d < i.mv[g]);
    if (hold) return;
    if (underMv && cur < i.caps[g]) { out.push({ group: g, from: cur, to: cur + 1, reason: 'under_mv' }); return; }
    const last = weeks[weeks.length - 1];
    if (i.feels.sessionTooEasy >= 2 && cur < i.caps[g] && last !== undefined && last < cur) {
      out.push({ group: g, from: cur, to: cur + 1, reason: 'too_easy' });
    }
  });
  return out;
}

// --- Pain, re-entry, time ---------------------------------------------------------------------------------------

export interface PainEvent { area: BodyArea; at: number }

/** A second pain in the same area within 14 days excludes the area for 2 weeks and suggests seeing a professional. */
export function painAreaDecision(history: PainEvent[], area: BodyArea, now: number):
  { exclude: false } | { exclude: true; until: number; seeProfessional: true } {
  const recent = history.filter((p) => p.area === area && p.at < now && now - p.at <= PAIN_REPEAT_WINDOW_MS);
  return recent.length >= 1 ? { exclude: true, until: now + PAIN_EXCLUSION_MS, seeProfessional: true } : { exclude: false };
}

export type Reentry =
  | { kind: 'none' }
  | { kind: 'reentry_week'; loadFactor: number; setsDelta: number }
  | { kind: 'reassess' };

/** Over 7 days off: a re-entry week (loads -10%, sets -1). Over 21 days: short re-assessment and a new block. */
export function reentryFor(daysOff: number): Reentry {
  if (daysOff > 21) return { kind: 'reassess' };
  if (daysOff > 7) return { kind: 'reentry_week', loadFactor: 0.9, setsDelta: -1 };
  return { kind: 'none' };
}

/** If the last 3 sessions all fit a shorter time than planned, replan with the longest of them. */
export function replanBudget(plannedMin: number, lastAvailable: (number | undefined)[]): number | undefined {
  const last3 = lastAvailable.slice(-3);
  if (last3.length < 3 || last3.some((m) => m === undefined || m >= plannedMin)) return undefined;
  return Math.max(...(last3 as number[]));
}

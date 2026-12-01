// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Fatigue signals and the reactive deload trigger (docs/COACH.md 4.7). Pure.
import type { CheckIn, FatigueSignal, MuscleGroup } from '../types';
import { DAY_MS } from './move';

export const FATIGUE_WINDOW_DAYS = 7;

export type FatigueTrigger = 'readiness_low' | 'session_too_hard' | 'perf_drop' | 'soreness_repeat';

export interface FatigueAssessment {
  /** Distinct triggers met in the rolling 7 days. */
  triggers: FatigueTrigger[];
  /** 0 none, 1 reduce the next session, 2 pull the deload forward to the coming week. */
  level: 0 | 1 | 2;
  /** A reactive deload was already scheduled or ran inside the window, so no new one is raised. */
  alreadyDeloading: boolean;
}

const LABEL: Record<FatigueTrigger, string> = {
  readiness_low: 'low readiness', session_too_hard: 'hard sessions', perf_drop: 'a drop in performance', soreness_repeat: 'lingering soreness',
};
export const triggerLabel = (t: FatigueTrigger): string => LABEL[t];

/**
 * Triggers: readiness <= 2 twice, two too_hard sessions, performance down on 2+ moves (one perf_drop event is already
 * that), or the same group sore at two session starts (one soreness_repeat event). Level = number of distinct triggers.
 */
export function assessFatigue(signals: FatigueSignal[], now: number, reactiveDeloadAt?: number): FatigueAssessment {
  const inWindow = signals.filter((s) => now - s.at < FATIGUE_WINDOW_DAYS * DAY_MS && s.at <= now);
  const count = (k: FatigueTrigger) => inWindow.filter((s) => s.kind === k).length;
  const triggers: FatigueTrigger[] = [];
  if (count('readiness_low') >= 2) triggers.push('readiness_low');
  if (count('session_too_hard') >= 2) triggers.push('session_too_hard');
  if (count('perf_drop') >= 1) triggers.push('perf_drop');
  if (count('soreness_repeat') >= 1) triggers.push('soreness_repeat');
  const alreadyDeloading = reactiveDeloadAt !== undefined && reactiveDeloadAt > now - FATIGUE_WINDOW_DAYS * DAY_MS;
  return { triggers, level: Math.min(2, triggers.length) as 0 | 1 | 2, alreadyDeloading };
}

/**
 * Raw events from check-ins: a low-readiness before check-in, a too_hard session, and a group that is sore at two
 * different session starts among the check-ins given (pass the week's). Performance drops come from evaluateMove.
 */
export function fatigueEventsFrom(checkIns: CheckIn[]): FatigueSignal[] {
  const out: FatigueSignal[] = [];
  const soreAt = new Map<MuscleGroup, Set<number>>();
  for (const c of checkIns) {
    if (c.scope === 'before' && c.readiness !== undefined && c.readiness <= 2) out.push({ kind: 'readiness_low', at: c.at });
    if (c.scope === 'session' && c.feel === 'too_hard') out.push({ kind: 'session_too_hard', at: c.at });
    if (c.scope === 'before') for (const g of c.soreness) {
      if (!soreAt.has(g)) soreAt.set(g, new Set());
      soreAt.get(g)!.add(c.at);
    }
  }
  for (const times of soreAt.values()) {
    if (times.size >= 2) { out.push({ kind: 'soreness_repeat', at: Math.max(...times) }); break; }
  }
  return out;
}

/** Drop events already present in state so a signal is never counted twice (same kind and time). */
export function mergeSignals(existing: FatigueSignal[], fresh: FatigueSignal[]): FatigueSignal[] {
  const seen = new Set(existing.map((s) => `${s.kind}@${s.at}`));
  return [...existing, ...fresh.filter((s) => !seen.has(`${s.kind}@${s.at}`))];
}

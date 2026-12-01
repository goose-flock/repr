// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import type { CheckIn, MuscleGroup } from '../types';
import {
  adjustForAction, adjustWeeklySets, combineAdjust, deloadPrescription, detectSignals, easeAfterTooHardSession,
  fatigueAction, painAreaDecision, readinessAdjust, reactiveDeloadAllowed, reentryFor, replanBudget, scoreDropped,
  soreSets, weekKind, weekKindsAfterReactive, NO_ADJUST,
} from './fatigue';

const DAY = 86_400_000;
const NOW = 100 * DAY;
const ci = (daysAgo: number, o: Partial<CheckIn>): CheckIn => ({
  at: NOW - daysAgo * DAY, scope: 'before', soreness: [], source: 'tap', ...o,
});

describe('planned deload', () => {
  it('week 4 of every block', () => {
    expect([0, 1, 2, 3, 4, 7].map(weekKind)).toEqual(['loading', 'loading', 'loading', 'deload', 'loading', 'deload']);
  });
  it('sets x0.6 (x0.75 beginners), RIR +2, loads held', () => {
    expect(deloadPrescription(10, 2, 'intermediate')).toEqual({ sets: 6, rir: 4, holdLoads: true });
    expect(deloadPrescription(4, 2, 'beginner').sets).toBe(3);
    expect(deloadPrescription(1, 2, 'advanced').sets).toBe(1);
    expect(deloadPrescription(3, 4, 'advanced').rir).toBe(5);
  });
});

describe('reactive signals', () => {
  it('no check-ins, no signals', () => {
    expect(detectSignals({ now: NOW, checkIns: [] })).toEqual([]);
  });
  it('readiness <= 2 twice in 7 days', () => {
    const one = detectSignals({ now: NOW, checkIns: [ci(1, { readiness: 2 })] });
    expect(one).toEqual([]);
    const two = detectSignals({ now: NOW, checkIns: [ci(1, { readiness: 2 }), ci(3, { readiness: 1 })] });
    expect(two.map((s) => s.kind)).toEqual(['readiness_low']);
    const old = detectSignals({ now: NOW, checkIns: [ci(1, { readiness: 2 }), ci(9, { readiness: 1 })] });
    expect(old).toEqual([]);
    expect(detectSignals({ now: NOW, checkIns: [ci(1, { readiness: 3 }), ci(2, { readiness: 3 })] })).toEqual([]);
  });
  it('two too_hard sessions', () => {
    const c = [ci(1, { scope: 'session', feel: 'too_hard' }), ci(4, { scope: 'session', feel: 'too_hard' })];
    expect(detectSignals({ now: NOW, checkIns: c }).map((s) => s.kind)).toEqual(['session_too_hard']);
    expect(detectSignals({ now: NOW, checkIns: [c[0]!, ci(4, { scope: 'exercise', feel: 'too_hard' })] })).toEqual([]);
  });
  it('same group sore at two session starts', () => {
    const g: MuscleGroup[] = ['quads'];
    const s = detectSignals({ now: NOW, checkIns: [ci(1, { soreness: g }), ci(3, { soreness: ['quads', 'chest'] })] });
    expect(s.map((x) => x.kind)).toEqual(['soreness_repeat']);
    expect(detectSignals({ now: NOW, checkIns: [ci(1, { soreness: ['quads'] }), ci(3, { soreness: ['chest'] })] })).toEqual([]);
  });
  it('performance drop on 2+ moves', () => {
    const scores = [
      { moveId: 'a', at: NOW - 5 * DAY, score: 100 }, { moveId: 'a', at: NOW - 1 * DAY, score: 94 },
      { moveId: 'b', at: NOW - 5 * DAY, score: 50 }, { moveId: 'b', at: NOW - 1 * DAY, score: 47 },
    ];
    expect(detectSignals({ now: NOW, checkIns: [], scores }).map((s) => s.kind)).toEqual(['perf_drop']);
    expect(detectSignals({ now: NOW, checkIns: [], scores: scores.slice(0, 2) })).toEqual([]);                 // only one move
    const small = [scores[0]!, { ...scores[1]!, score: 97 }, scores[2]!, { ...scores[3]!, score: 48.5 }];
    expect(detectSignals({ now: NOW, checkIns: [], scores: small })).toEqual([]);                           // 3% drops are noise
  });
  it('scoreDropped needs 5% or more', () => {
    expect(scoreDropped(100, 95)).toBe(true);
    expect(scoreDropped(100, 96)).toBe(false);
    expect(scoreDropped(0, 0)).toBe(false);
  });

  it('one signal reduces the next session, two pull the deload forward', () => {
    const one = detectSignals({ now: NOW, checkIns: [ci(1, { readiness: 2 }), ci(2, { readiness: 2 })] });
    expect(fatigueAction(one)).toEqual({ action: 'reduce_next' });
    const two = detectSignals({
      now: NOW, checkIns: [ci(1, { readiness: 2 }), ci(2, { readiness: 2 }), ci(1, { scope: 'session', feel: 'too_hard' }), ci(3, { scope: 'session', feel: 'too_hard' })],
    });
    expect(two).toHaveLength(2);
    expect(fatigueAction(two)).toEqual({ action: 'deload_now', weeks: 1 });
    expect(fatigueAction([])).toEqual({ action: 'none' });
    expect(adjustForAction({ action: 'reduce_next' })).toEqual(readinessAdjust(2));
    expect(adjustForAction({ action: 'none' })).toEqual(NO_ADJUST);
  });
  it('weeks restart loading after the deload; back-to-back reactive deloads are throttled', () => {
    expect(weekKindsAfterReactive()).toEqual(['deload', 'loading', 'loading', 'loading']);
    expect(reactiveDeloadAllowed(undefined, NOW)).toBe(true);
    expect(reactiveDeloadAllowed(NOW - 5 * DAY, NOW)).toBe(false);
    expect(reactiveDeloadAllowed(NOW - 15 * DAY, NOW)).toBe(true);
  });
});

describe('check-in effects', () => {
  it('readiness table', () => {
    expect(readinessAdjust(5)).toEqual(NO_ADJUST);
    expect(readinessAdjust(3)).toEqual(NO_ADJUST);
    expect(readinessAdjust(undefined)).toEqual(NO_ADJUST);
    expect(readinessAdjust(2)).toEqual({ setsPerItemDelta: -1, rirAdd: 1, allowLoadIncrease: false });
    expect(readinessAdjust(1).recovery).toBe(true);
  });
  it('combining adjustments stays bounded', () => {
    const c = combineAdjust(readinessAdjust(2), readinessAdjust(2), readinessAdjust(1));
    expect(c.setsPerItemDelta).toBe(-1);
    expect(c.rirAdd).toBe(2);
    expect(c.allowLoadIncrease).toBe(false);
    expect(combineAdjust()).toEqual(NO_ADJUST);
  });
  it('soreness takes a third off, never under 1', () => {
    expect([1, 2, 3, 4, 5, 6].map(soreSets)).toEqual([1, 1, 2, 3, 3, 4]);
  });
  it('too-hard session: -1 set on the two highest-fatigue items', () => {
    const items = [
      { id: 'squat', fatigueCost: 3, sets: 4 }, { id: 'row', fatigueCost: 2, sets: 3 }, { id: 'dip', fatigueCost: 3, sets: 3 }, { id: 'curl', fatigueCost: 1, sets: 3 },
    ];
    expect(easeAfterTooHardSession(items)).toEqual({ squat: 3, row: 3, dip: 2, curl: 3 });
    expect(easeAfterTooHardSession([{ id: 'x', fatigueCost: 3, sets: 1 }])).toEqual({ x: 1 });
  });
});

describe('weekly volume adjustment', () => {
  const g = (v: number) => ({ chest: v, back: v, delts: v, biceps: v, triceps: v, quads: v, hamstrings: v, glutes: v, calves: v, abs: v });
  const hist = (o: Partial<Record<MuscleGroup, number[]>> = {}): Record<MuscleGroup, number[]> => {
    const out = {} as Record<MuscleGroup, number[]>;
    (Object.keys(g(0)) as MuscleGroup[]).forEach((k) => { out[k] = o[k] ?? [10, 10]; });
    return out;
  };
  const base = { targets: g(10), mv: g(5), caps: g(14), done: hist({ back: [4, 3] }) };
  it('two too_hard sessions hold everything', () => {
    expect(adjustWeeklySets({ ...base, feels: { sessionTooHard: 2, sessionTooEasy: 0 } })).toEqual([]);
  });
  it('under MV two weeks: +1', () => {
    const r = adjustWeeklySets({ ...base, feels: { sessionTooHard: 0, sessionTooEasy: 0 } });
    expect(r).toContainEqual({ group: 'back', from: 10, to: 11, reason: 'under_mv' });
    expect(r.filter((x) => x.group === 'chest')).toEqual([]);
  });
  it('two too_easy sessions: +1 only for under-target groups below the cap', () => {
    const done = hist({ back: [4, 3], chest: [10, 12], delts: [8, 9] });
    const r = adjustWeeklySets({ ...base, done, caps: { ...g(14), delts: 9 }, feels: { sessionTooHard: 0, sessionTooEasy: 2 } });
    expect(r.find((x) => x.group === 'chest')).toBeUndefined();
    expect(r.find((x) => x.group === 'delts')).toBeUndefined();            // at its cap of 9? target is 10 > cap, no growth
    const r2 = adjustWeeklySets({ ...base, done: hist({ back: [4, 3], chest: [10, 12], delts: [8, 8] }), feels: { sessionTooHard: 0, sessionTooEasy: 2 } });
    expect(r2.find((x) => x.group === 'delts')).toEqual({ group: 'delts', from: 10, to: 11, reason: 'too_easy' });
  });
  it('never exceeds the cap', () => {
    const r = adjustWeeklySets({ ...base, targets: g(14), feels: { sessionTooHard: 0, sessionTooEasy: 5 } });
    expect(r).toEqual([]);
  });
});

describe('pain, re-entry, time', () => {
  it('second pain in the same area within 14 days excludes it for 2 weeks', () => {
    const hist = [{ area: 'shoulder' as const, at: NOW - 6 * DAY }];
    expect(painAreaDecision(hist, 'shoulder', NOW)).toEqual({ exclude: true, until: NOW + 14 * DAY, seeProfessional: true });
    expect(painAreaDecision(hist, 'knee', NOW)).toEqual({ exclude: false });
    expect(painAreaDecision([{ area: 'shoulder', at: NOW - 20 * DAY }], 'shoulder', NOW)).toEqual({ exclude: false });
    expect(painAreaDecision([], 'shoulder', NOW)).toEqual({ exclude: false });
  });
  it('re-entry after layoffs', () => {
    expect(reentryFor(3)).toEqual({ kind: 'none' });
    expect(reentryFor(7)).toEqual({ kind: 'none' });
    expect(reentryFor(8)).toEqual({ kind: 'reentry_week', loadFactor: 0.9, setsDelta: -1 });
    expect(reentryFor(21).kind).toBe('reentry_week');
    expect(reentryFor(22)).toEqual({ kind: 'reassess' });
  });
  it('replans the budget after 3 short sessions in a row', () => {
    expect(replanBudget(45, [30, 35, 30])).toBe(35);
    expect(replanBudget(45, [30, 45, 30])).toBeUndefined();
    expect(replanBudget(45, [30, undefined, 30])).toBeUndefined();
    expect(replanBudget(45, [30, 30])).toBeUndefined();
    expect(replanBudget(45, [60, 30, 35, 30])).toBe(35);
  });
});

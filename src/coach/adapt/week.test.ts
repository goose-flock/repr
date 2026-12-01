// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import { adaptAfterSession, adaptWeek, evaluateSession } from './index';
import { groupLandmarks, MUSCLE_GROUPS } from '../rules/goals';
import { DAY, ENV, T0, beforeCheck, exerciseCheck, expectGoodExplanations, perf, planned, program, sessionCheck, state } from './testkit';
import type { CoachState, MuscleGroup, RunResult } from '../types';

const opts = { env: ENV, now: T0 + 6 * DAY };
const tooEasySessions = (n: number) => Array.from({ length: n }, (_, i) => sessionCheck({ feel: 'too_easy' }, T0 + i * DAY, `s${i}`));
const setTargets = (list: ReturnType<typeof adaptWeek>) => list.filter((a) => a.kind === 'sets') as Extract<(typeof list)[number], { kind: 'sets' }>[];

describe('weekly set targets', () => {
  it('two too-easy sessions add a set to every group that did its sets and has room under the cap', () => {
    const out = adaptWeek(program(), state(), { ...opts, checkIns: tooEasySessions(2) });
    expectGoodExplanations(out);
    const sets = setTargets(out);
    expect(sets.map((a) => a.target)).toEqual(MUSCLE_GROUPS.filter((g) => g !== 'calves'));   // calves are already above their cap of 7
    for (const a of sets) expect(a).toMatchObject({ from: 8, to: 9, scope: 'next_week' });
    expect(sets[0]!.explanation.code).toBe('sets_up');
  });

  it('one too-easy session is not enough; a too-easy exercise lifts only its own groups', () => {
    expect(setTargets(adaptWeek(program(), state(), { ...opts, checkIns: tooEasySessions(1) }))).toEqual([]);
    const out = adaptWeek(program(), state(), { ...opts, checkIns: [exerciseCheck('ring-pull-up', { feel: 'too_easy' }, T0 + DAY)] });
    expect(setTargets(out).map((a) => a.target)).toEqual(['back']);
  });

  it('groups that did not finish their sets, or sit at the cap, stay put', () => {
    const cap = groupLandmarks('hybrid', 'intermediate', 'chest').cap;
    const ws = Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, { target: 8, done: 8 }])) as CoachState['weeklySets'];
    ws.chest = { target: cap, done: cap };
    ws.back = { target: 8, done: 5 };
    const out = setTargets(adaptWeek(program(), state({ weeklySets: ws }), { ...opts, checkIns: tooEasySessions(2) }));
    expect(out.map((a) => a.target)).not.toContain('chest');
    expect(out.map((a) => a.target)).not.toContain('back');
    for (const a of out) expect(a.to).toBeLessThanOrEqual(groupLandmarks('hybrid', 'intermediate', a.target as MuscleGroup).cap);
  });

  it('two too-hard sessions hold every target, even next to a too-easy tap', () => {
    const checks = [sessionCheck({ feel: 'too_hard' }, T0, 'a'), sessionCheck({ feel: 'too_hard' }, T0 + DAY, 'b'), exerciseCheck('ring-pull-up', { feel: 'too_easy' }, T0 + 2 * DAY)];
    expect(setTargets(adaptWeek(program(), state(), { ...opts, checkIns: checks }))).toEqual([]);
  });

  it('a group under maintenance volume for two weeks gets a set added', () => {
    const ws = Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, { target: 8, done: 8 }])) as CoachState['weeklySets'];
    ws.calves = { target: 4, done: 1 };
    const out = adaptWeek(program(), state({ weeklySets: ws, weeklyDoneHistory: { calves: [1, 1] } }), opts);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'sets', target: 'calves', from: 4, to: 5 });
    expect(out[0]!.explanation.code).toBe('under_mv');
    expectGoodExplanations(out);
    expect(adaptWeek(program(), state({ weeklySets: ws, weeklyDoneHistory: { calves: [1, 3] } }), opts)).toEqual([]);
  });
});

describe('reactive deload', () => {
  const sig = (kind: 'readiness_low' | 'session_too_hard' | 'perf_drop' | 'soreness_repeat', dt: number) => ({ kind, at: T0 + dt });
  const squat = planned('back-squat', { reps: [5, 8], loadKg: 80 });
  const fine = () => perf(squat, [6, 6, 6].map((reps) => ({ reps, loadKg: 80 })), T0 + 2 * DAY);

  it('one signal pair reduces the next session', () => {
    const st = state({ fatigue: { signals: [sig('readiness_low', 0)] } });
    const out = adaptAfterSession(program(), st, [fine()], [beforeCheck({ readiness: 2 }, T0 + 2 * DAY)], { env: ENV });
    const deloads = out.filter((a) => a.kind === 'deload');
    expect(deloads).toHaveLength(1);
    expect(deloads[0]).toMatchObject({ range: 'session', scope: 'next_session' });
    expect(deloads[0]!.explanation.text).toBe('Low readiness, so the next session is lighter: one set less per move and no weight jumps.');
  });

  it('a single low-readiness tap alone does not trigger anything after the session', () => {
    const out = adaptAfterSession(program(), state(), [fine()], [beforeCheck({ readiness: 2 }, T0 + 2 * DAY)], { env: ENV });
    expect(out.filter((a) => a.kind === 'deload')).toEqual([]);
  });

  it('two different signals in 7 days pull a deload week forward', () => {
    const st = state({ fatigue: { signals: [sig('readiness_low', 0), sig('session_too_hard', 0)] } });
    const checks = [beforeCheck({ readiness: 2 }, T0 + 2 * DAY), sessionCheck({ feel: 'too_hard' }, T0 + 2 * DAY)];
    const ev = evaluateSession(program(), st, [fine()], checks, { env: ENV });
    const deloads = ev.adaptations.filter((a) => a.kind === 'deload');
    expect(deloads).toHaveLength(1);
    expect(deloads[0]).toMatchObject({ range: 'week', scope: 'next_week' });
    expect(deloads[0]!.explanation.text).toBe('Two fatigue signals this week (low readiness and hard sessions), so next week is a deload.');
    expect(ev.fatigue.level).toBe(2);
  });

  it('does not raise a second deload while one is already scheduled', () => {
    const st = state({ fatigue: { signals: [sig('readiness_low', 0), sig('session_too_hard', 0)], reactiveDeloadAt: T0 + DAY } });
    const checks = [beforeCheck({ readiness: 2 }, T0 + 2 * DAY), sessionCheck({ feel: 'too_hard' }, T0 + 2 * DAY)];
    expect(evaluateSession(program(), st, [fine()], checks, { env: ENV }).adaptations.filter((a) => a.kind === 'deload')).toEqual([]);
  });

  it('signals older than 7 days do not count', () => {
    const st = state({ fatigue: { signals: [sig('readiness_low', -10 * DAY), sig('session_too_hard', -9 * DAY)] } });
    const checks = [beforeCheck({ readiness: 2 }, T0 + 2 * DAY), sessionCheck({ feel: 'too_hard' }, T0 + 2 * DAY)];
    expect(evaluateSession(program(), st, [fine()], checks, { env: ENV }).fatigue.level).toBe(0);
  });

  it('performance down 5%+ on two moves counts as a signal', () => {
    const mk = (id: string, load: number) => planned(id, { reps: [5, 8], loadKg: load });
    const prev = { scores: [160, 160] };
    const st = state({ moves: { 'back-squat': prev, 'bench-press': prev } });
    const perfs = [perf(mk('back-squat', 100), [{ reps: 3, loadKg: 100 }, { reps: 3, loadKg: 100 }, { reps: 3, loadKg: 100 }], T0), perf(mk('bench-press', 100), [{ reps: 3, loadKg: 100 }, { reps: 3, loadKg: 100 }, { reps: 3, loadKg: 100 }], T0)];
    const ev = evaluateSession(program(), st, perfs, [], { env: ENV, now: T0 });
    expect(ev.fatigueEvents.map((e) => e.kind)).toEqual(['perf_drop']);
    expect(ev.fatigue.level).toBe(1);
  });

  it('adaptWeek raises the same week deload from the week\'s check-ins, once', () => {
    const checks = [beforeCheck({ readiness: 1 }, T0), beforeCheck({ readiness: 2 }, T0 + DAY), sessionCheck({ feel: 'too_hard' }, T0 + 2 * DAY, 'a'), sessionCheck({ feel: 'too_hard' }, T0 + 3 * DAY, 'b')];
    const out = adaptWeek(program(), state(), { ...opts, checkIns: checks });
    expect(out.filter((a) => a.kind === 'deload')).toHaveLength(1);
    expect(setTargets(out)).toEqual([]);                                     // no growth in a deload week
    const again = adaptWeek(program(), state({ fatigue: { signals: [], reactiveDeloadAt: T0 + 4 * DAY } }), { ...opts, checkIns: checks });
    expect(again.filter((a) => a.kind === 'deload')).toEqual([]);
  });
});

describe('excluded areas and runs', () => {
  it('an active exclusion swaps every slot that loads the area; an expired one does nothing', () => {
    const active = adaptWeek(program(), state({ exclusions: [{ area: 'shoulder', until: T0 + 10 * DAY }] }), opts);
    expectGoodExplanations(active);
    const from = active.map((a) => (a.kind === 'swap' ? a.from : a.kind === 'drop' ? a.moveId : ''));
    expect(from.sort()).toEqual(['hspu', 'ring-dip', 'ring-pull-up']);
    expect(adaptWeek(program(), state({ exclusions: [{ area: 'shoulder', until: T0 }] }), opts)).toEqual([]);
  });

  const run = (feel: RunResult['feel'], at: number): RunResult => ({ at, distanceM: 5000, durationSec: 1800, avgPaceSecPerKm: 360, feel });
  const runState = (last: number) => state({ run: { weeklyMinTarget: 60, lastWeekMin: last } });

  it('a clean running week raises next week\'s run time by about 10%', () => {
    const out = adaptWeek(program(), runState(60), { ...opts, runs: [run('right', T0 + DAY), run('too_easy', T0 + 3 * DAY)] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'run', field: 'durationSec', from: 3600, to: 3960, scope: 'next_week' });
    expectGoodExplanations(out);
  });

  it('a too-hard run, a missed week or no runs hold the target', () => {
    expect(adaptWeek(program(), runState(60), { ...opts, runs: [run('right', T0 + DAY), run('too_hard', T0 + 3 * DAY)] })).toEqual([]);
    expect(adaptWeek(program(), runState(30), { ...opts, runs: [run('right', T0 + DAY)] })).toEqual([]);
    expect(adaptWeek(program(), runState(60), opts)).toEqual([]);
  });
});

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import { adaptAfterSession, evaluateSession } from './index';
import type { Adaptation } from '../types';
import { ENV, expectGoodExplanations, exerciseCheck, perf, planned, program, sessionCheck, state, DAY, T0 } from './testkit';

const opts = { env: ENV };
const run = (p: ReturnType<typeof planned>, sets: Parameters<typeof perf>[1], checks = [] as ReturnType<typeof exerciseCheck>[], st = state(), prog = program()) => {
  const ev = evaluateSession(prog, st, [perf(p, sets)], checks, { ...opts, now: T0 });
  expectGoodExplanations(ev.adaptations);
  return ev;
};

describe('too-easy streak promotes', () => {
  const pullUps = planned('ring-pull-up', { sets: 3, reps: [8, 12] });

  it('one too-easy session nudges the range, two promote one rung', () => {
    const first = run(pullUps, [9, 9, 8], [exerciseCheck('ring-pull-up', { feel: 'too_easy' })]);
    expect(first.adaptations).toHaveLength(1);
    expect(first.adaptations[0]).toMatchObject({ kind: 'reps', from: [8, 12], to: [9, 12], scope: 'next_session' });
    expect(first.moves['ring-pull-up']!.easyStreak).toBe(1);

    const st = state({ moves: { 'ring-pull-up': first.moves['ring-pull-up']! } });
    const second = run(planned('ring-pull-up', { reps: [9, 12] }), [10, 9, 9], [exerciseCheck('ring-pull-up', { feel: 'too_easy' })], st);
    expect(second.adaptations).toHaveLength(1);
    expect(second.adaptations[0]).toMatchObject({ kind: 'ladder', moveId: 'ring-pull-up', from: 'pull-up', to: 'chest-to-bar-pull-up' });
    expect(second.adaptations[0]!.explanation.code).toBe('ladder_up');
    expect(second.adaptations[0]!.explanation.text).toBe('You called pull-up too easy twice, so next time it\'s chest-to-bar pull-up.');
    expect(second.moves['ring-pull-up']!.ladder).toEqual({ id: 'pull-to-muscle-up', stepKey: 'chest-to-bar-pull-up' });
    expect(second.moves['ring-pull-up']!.easyStreak).toBe(0);
  });

  it('a too-easy tap in between breaks the streak', () => {
    const st = state({ moves: { 'ring-pull-up': { easyStreak: 1 } } });
    const r = run(pullUps, [10, 9, 9], [exerciseCheck('ring-pull-up', { feel: 'right' })], st);
    expect(r.adaptations).toEqual([]);
    expect(r.moves['ring-pull-up']!.easyStreak).toBe(0);
  });

  it('top of the range twice with feel right moves a rung; once does not', () => {
    const once = run(pullUps, [12, 12, 12], [exerciseCheck('ring-pull-up', { feel: 'right' })]);
    expect(once.adaptations).toEqual([]);
    expect(once.moves['ring-pull-up']!.topStreak).toBe(1);
    const twice = run(pullUps, [12, 12, 12], [exerciseCheck('ring-pull-up', { feel: 'right' })], state({ moves: { 'ring-pull-up': once.moves['ring-pull-up']! } }));
    expect(twice.adaptations[0]).toMatchObject({ kind: 'ladder', to: 'chest-to-bar-pull-up' });
    expect(twice.adaptations[0]!.explanation.text).toBe('You hit 3 x 12 on pull-up twice, so next time it\'s chest-to-bar pull-up.');
  });

  it('top of the range on a too-hard day does not count', () => {
    const r = run(pullUps, [12, 12, 12], [exerciseCheck('ring-pull-up', { feel: 'too_hard' })], state({ moves: { 'ring-pull-up': { topStreak: 1 } } }));
    expect(r.adaptations).toEqual([]);
    expect(r.moves['ring-pull-up']!.topStreak).toBe(0);
  });

  it('at the top rung of a ladder with a belt, load is added; without, the range extends to the ceiling', () => {
    const st = state({ moves: { 'ring-pull-up': { topStreak: 1, ladder: { id: 'pull-to-muscle-up', stepKey: 'muscle-up' } } } });
    const r = run(planned('ring-pull-up', { loadKg: 0 }), [12, 12, 12], [exerciseCheck('ring-pull-up', { feel: 'right' })], st);
    expect(r.adaptations[0]).toMatchObject({ kind: 'load', fromKg: 0, toKg: 2.5 });
    const noBelt = state({ moves: { 'ring-dip': { topStreak: 1, ladder: { id: 'dip', stepKey: 'weighted-dip' } } } });
    const r2 = run(planned('ring-dip'), [12, 12, 12], [exerciseCheck('ring-dip', { feel: 'right' })], noBelt);
    expect(r2.adaptations[0]).toMatchObject({ kind: 'reps', from: [8, 12], to: [10, 14] });
  });

  it('a loaded move on too_easy takes one step now, inside the safe step', () => {
    const squat = planned('back-squat', { reps: [5, 8], loadKg: 100 });
    const r = run(squat, [6, 6, 6], [exerciseCheck('back-squat', { feel: 'too_easy' })]);
    expect(r.adaptations).toHaveLength(1);
    expect(r.adaptations[0]).toMatchObject({ kind: 'load', fromKg: 100, toKg: 102.5 });
    expect(r.adaptations[0]!.explanation.code).toBe('too_easy');
  });

  it('a loaded move at the top of the range at target RIR goes up one step and resets', () => {
    const squat = planned('back-squat', { reps: [5, 8], loadKg: 100 });
    const r = run(squat, [{ reps: 8, loadKg: 100, rpe: 8 }, { reps: 8, loadKg: 100, rpe: 8 }, { reps: 8, loadKg: 100, rpe: 8 }], [exerciseCheck('back-squat', { feel: 'right' })]);
    expect(r.adaptations[0]).toMatchObject({ kind: 'load', fromKg: 100, toKg: 102.5 });
    expect(r.adaptations[0]!.explanation.text).toBe('You hit 3 x 8 on back squat at 100 kg, so next time it\'s 102.5 kg.');
  });

  it('too hard at the top of the range: no progression', () => {
    const squat = planned('back-squat', { reps: [5, 8], loadKg: 100 });
    const r = run(squat, [8, 8, 8].map((reps) => ({ reps, loadKg: 100, rpe: 8 })), [exerciseCheck('back-squat', { feel: 'too_hard' })]);
    expect(r.adaptations).toEqual([]);
  });

  it('the load step never exceeds max(increment, 5% upper / 7.5% lower), whatever the load', () => {
    for (const [id, region] of [['bench-press', 0.05], ['back-squat', 0.075], ['lateral-raise', 0.05]] as const) {
      for (let load = 2; load <= 300; load += 3.5) {
        const r = run(planned(id, { reps: [5, 8], loadKg: load }), [8, 8, 8].map((reps) => ({ reps, loadKg: load, rpe: 8 })), [exerciseCheck(id, { feel: 'right' })]);
        const a = r.adaptations[0] as Extract<Adaptation, { kind: 'load' }>;
        const inc = ENV.move(id)!.incrementKg;
        expect(a.toKg - a.fromKg).toBeLessThanOrEqual(Math.max(inc, load * region) + 1e-9);
        expect(a.toKg).toBeGreaterThan(a.fromKg);
      }
    }
  });

  it('a beginner main lift goes up every session the target is hit, until it stalls three times', () => {
    const st = state({ level: { squat: 'beginner' } });
    const squat = planned('back-squat', { reps: [5, 8], loadKg: 100 });
    const r = run(squat, [6, 6, 6], [exerciseCheck('back-squat', { feel: 'right' })], st, program({ level: 'beginner' }));
    expect(r.adaptations[0]).toMatchObject({ kind: 'load', fromKg: 100, toKg: 105 });      // two increments, inside the 7.5% cap
    const light = run(planned('back-squat', { reps: [5, 8], loadKg: 40 }), [6, 6, 6], [exerciseCheck('back-squat', { feel: 'right' })], st, program({ level: 'beginner' }));
    expect(light.adaptations[0]).toMatchObject({ kind: 'load', fromKg: 40, toKg: 42.5 });  // cap is one increment at 40 kg
    const stalled = state({ level: { squat: 'beginner' }, moves: { 'back-squat': { blockMisses: 3, mode: 'double' } } });
    const r2 = run(squat, [6, 6, 6], [exerciseCheck('back-squat', { feel: 'right' })], stalled, program({ level: 'beginner' }));
    expect(r2.adaptations).toEqual([]);
  });

  it('holds go up 5 s a session, then move up a rung at the starting hold', () => {
    const plank = planned('plank', { reps: undefined, holdSec: 40, role: 'accessory' });
    const r = run(plank, [{ holdSec: 40 }, { holdSec: 40 }, { holdSec: 40 }], [exerciseCheck('plank', { feel: 'right' })]);
    expect(r.adaptations[0]).toMatchObject({ kind: 'hold', fromSec: 40, toSec: 45 });
    const top = run(planned('plank', { reps: undefined, holdSec: 60 }), [{ holdSec: 60 }, { holdSec: 60 }, { holdSec: 60 }], [exerciseCheck('plank', { feel: 'right' })]);
    expect(top.adaptations[0]).toMatchObject({ kind: 'ladder', from: 'plank', to: 'side-plank' });
    expect(top.moves.plank!.holdSec).toBe(20);
  });

  it('the first logged sets of an unknown load set the starting weight at about 90% of the estimate', () => {
    const r = run(planned('bench-press', { reps: [8, 10], loadKg: 'calibrate' }), [{ reps: 9, loadKg: 40 }, { reps: 9, loadKg: 40 }, { reps: 8, loadKg: 40 }]);
    expect(r.adaptations).toHaveLength(1);
    expect(r.adaptations[0]).toMatchObject({ kind: 'load', fromKg: 40, toKg: 32.5 });
    expect(r.moves['bench-press']!.loadKg).toBe(32.5);
  });

  it('never calibrates below a weight that already reached the top of the range', () => {
    const r = run(planned('bench-press', { reps: [5, 8], loadKg: 'calibrate', rir: 2 }), [{ reps: 12, loadKg: 40 }]);
    expect(r.adaptations[0]).toMatchObject({ kind: 'load', fromKg: 40, toKg: 40 });
    expect(r.moves['bench-press']!.loadKg).toBe(40);
    expect(r.adaptations[0]!.explanation.text).not.toMatch(/a little lower/);
  });
});

describe('missed targets hold, then regress', () => {
  const squat = planned('back-squat', { reps: [5, 8], loadKg: 80 });
  const miss = [{ reps: 5, loadKg: 80 }, { reps: 5, loadKg: 80 }, { reps: 4, loadKg: 80 }];
  const right = [exerciseCheck('back-squat', { feel: 'right' })];

  it('the first miss repeats the target and says so', () => {
    const r = run(squat, miss, right);
    expect(r.adaptations).toEqual([]);
    expect(r.holds).toHaveLength(1);
    expect(r.holds[0]!.explanation.code).toBe('first_miss');
    expect(r.holds[0]!.explanation.text).toBe('You fell short of 5 reps on back squat at 80 kg, so next time repeats 80 kg.');
    expect(r.moves['back-squat']).toMatchObject({ missStreak: 1, blockMisses: 1, topStreak: 0 });
  });

  it('the second miss in a row drops the load 5-10% and rebuilds', () => {
    const first = run(squat, miss, right);
    const second = run(squat, miss, right, state({ moves: { 'back-squat': first.moves['back-squat']! } }));
    expect(second.adaptations).toHaveLength(1);
    expect(second.adaptations[0]).toMatchObject({ kind: 'load', fromKg: 80, toKg: 75, scope: 'next_session' });
    expect(second.adaptations[0]!.explanation.code).toBe('missed_twice');
    expect(second.adaptations[0]!.explanation.text).toBe('Two sessions short of 5 reps at 80 kg, so back squat drops to 75 kg to rebuild.');
    const dropPct = (80 - 75) / 80;
    expect(dropPct).toBeGreaterThanOrEqual(0.05);
    expect(dropPct).toBeLessThanOrEqual(0.1);
  });

  it('never two drops in a row: after a drop the next miss only holds again', () => {
    const first = run(squat, miss, right);
    const second = run(squat, miss, right, state({ moves: { 'back-squat': first.moves['back-squat']! } }));
    expect(second.moves['back-squat']!.missStreak).toBe(0);
    const third = run(planned('back-squat', { reps: [5, 8], loadKg: 75 }), miss.map((s) => ({ ...s, loadKg: 75 })), right, state({ moves: { 'back-squat': second.moves['back-squat']! } }));
    expect(third.adaptations).toEqual([]);
    expect(third.holds).toHaveLength(1);
  });

  it('a session back in range between two misses resets the count', () => {
    const first = run(squat, miss, right);
    const mid = run(squat, [6, 6, 6].map((reps) => ({ reps, loadKg: 80 })), right, state({ moves: { 'back-squat': first.moves['back-squat']! } }));
    expect(mid.moves['back-squat']!.missStreak).toBe(0);
  });

  it('too hard with reps missed counts as a miss; high RPE alone also does', () => {
    const r = run(squat, miss, [exerciseCheck('back-squat', { feel: 'too_hard' })], state({ moves: { 'back-squat': { missStreak: 1 } } }));
    expect(r.adaptations[0]).toMatchObject({ kind: 'load', toKg: 75 });
    const hard = run(squat, [{ reps: 6, loadKg: 80, rpe: 10 }, { reps: 6, loadKg: 80, rpe: 10 }, { reps: 5, loadKg: 80, rpe: 10 }], right);
    expect(hard.holds).toHaveLength(1);
  });

  it('a bodyweight ladder move steps back one rung on the second miss', () => {
    const pu = planned('ring-pull-up', { reps: [8, 12] });
    const st = state({ moves: { 'ring-pull-up': { missStreak: 1 } } });
    const r = run(pu, [8, 7, 5], right.map((c) => ({ ...c, moveId: 'ring-pull-up' })), st);
    expect(r.adaptations[0]).toMatchObject({ kind: 'ladder', from: 'pull-up', to: 'ring-pull-up' });
    expect(r.adaptations[0]!.explanation.text).toBe('Two sessions short of 8 reps on pull-up, so it steps back to ring pull-up to rebuild.');
  });

  it('a missed hold twice drops it 20%', () => {
    const r = run(planned('plank', { reps: undefined, holdSec: 40 }), [{ holdSec: 40 }, { holdSec: 30 }, { holdSec: 20 }], [exerciseCheck('plank', { feel: 'right' })], state({ moves: { plank: { missStreak: 1 } } }));
    expect(r.adaptations[0]).toMatchObject({ kind: 'hold', fromSec: 40, toSec: 30 });
  });
});

describe('session feel', () => {
  it('a too-hard session takes one set off the two most tiring items', () => {
    const items = [
      planned('back-squat', { reps: [5, 8], loadKg: 100, sets: 4 }),
      planned('ring-dip', { sets: 3 }),
      planned('lateral-raise', { role: 'accessory', loadKg: 6, sets: 3, reps: [10, 15] }),
    ];
    const perfs = [
      perf(items[0]!, [6, 6, 6, 6].map((reps) => ({ reps, loadKg: 100 }))),
      perf(items[1]!, [9, 9, 9]),
      perf(items[2]!, [12, 12, 12].map((reps) => ({ reps, loadKg: 6 }))),
    ];
    const out = adaptAfterSession(program(), state(), perfs, [sessionCheck({ feel: 'too_hard' })], { ...opts, now: T0 });
    expectGoodExplanations(out);
    const sets = out.filter((a) => a.kind === 'sets');
    expect(sets).toHaveLength(2);
    expect(sets).toEqual([
      expect.objectContaining({ target: 'back-squat', from: 4, to: 3, scope: 'next_session' }),
      expect.objectContaining({ target: 'ring-dip', from: 3, to: 2 }),
    ]);
  });
});

describe('determinism', () => {
  it('the same inputs give the same adaptations', () => {
    const sq = planned('back-squat', { reps: [5, 8], loadKg: 80 });
    const args: Parameters<typeof adaptAfterSession> = [program(), state(), [perf(sq, [5, 5, 4].map((reps) => ({ reps, loadKg: 80 })))], [exerciseCheck('back-squat', { feel: 'right' })], { ...opts, now: T0 }];
    expect(adaptAfterSession(...args)).toEqual(adaptAfterSession(...args));
    expect(DAY).toBeGreaterThan(0);
  });
});

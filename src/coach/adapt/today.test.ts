// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import { adaptToday, applySessionDeload, estimateSessionMinutes, fitToTime } from './index';
import { ENV, beforeCheck, expectGoodExplanations, plan, planned, state } from './testkit';

const opts = { env: ENV };
const full = () => plan([
  planned('hspu', { role: 'skill', sets: 4, reps: [3, 5], restSec: 150 }),
  planned('back-squat', { sets: 4, reps: [5, 8], restSec: 150, loadKg: 100 }),
  planned('ring-pull-up', { sets: 4, reps: [6, 10], restSec: 150 }),
  planned('lateral-raise', { role: 'accessory', sets: 3, reps: [10, 15], restSec: 60, loadKg: 6 }),
  planned('face-pull', { role: 'accessory', sets: 3, reps: [10, 15], restSec: 60, loadKg: 20 }),
  planned('db-curl', { role: 'accessory', sets: 3, reps: [10, 15], restSec: 60, loadKg: 10 }),
  planned('calf-raise', { role: 'accessory', sets: 3, reps: [10, 15], restSec: 60, loadKg: 40 }),
  planned('jump-rope', { role: 'conditioning', sets: 1, reps: undefined, holdSec: 300, restSec: 0 }),
], 90);
const ids = (p: ReturnType<typeof full>) => p.items.map((i) => i.moveId);

describe('time-short trims to the essentials', () => {
  it('leaves a session that already fits alone', () => {
    const p = full();
    const r = fitToTime(p, 90, opts);
    expect(r.adaptations).toEqual([]);
    expect(r.plan.items).toEqual(p.items);
    expect(r.summary).toBeUndefined();
  });

  it('cuts conditioning first', () => {
    const r = fitToTime(full(), 70, opts);
    expect(ids(r.plan)).not.toContain('jump-rope');
    expect(ids(r.plan)).toContain('calf-raise');
    expect(r.adaptations).toHaveLength(1);
    expect(r.adaptations[0]).toMatchObject({ kind: 'drop', moveId: 'jump-rope', scope: 'today' });
    expect(r.adaptations[0]!.explanation.code).toBe('time_short');
    expect(r.adaptations[0]!.explanation.text).toBe('You have 70 minutes, so jump rope is out today.');
  });

  it('then the last accessory, then accessory sets down to 2, then main sets down to 3', () => {
    const r = fitToTime(full(), 55, opts);
    expect(ids(r.plan)).toEqual(['hspu', 'back-squat', 'ring-pull-up', 'lateral-raise', 'face-pull', 'db-curl']);
    expect(r.plan.items.filter((i) => i.role === 'accessory').map((i) => i.sets)).toEqual([2, 2, 2]);
    expect(r.plan.items.filter((i) => i.role === 'main').map((i) => i.sets)).toEqual([4, 4]);
    const r2 = fitToTime(full(), 50, opts);
    expect(r2.plan.items.filter((i) => i.role === 'main').map((i) => i.sets)).toEqual([3, 3]);
    expect(r2.plan.items.find((i) => i.role === 'skill')!.sets).toBe(4);
    expectGoodExplanations(r.adaptations);
    expectGoodExplanations(r2.adaptations);
  });

  it('keeps the skill and the first main lift down to a half-hour session', () => {
    const r = fitToTime(full(), 30, opts);
    expect(ids(r.plan)).toEqual(['hspu', 'back-squat']);
    expect(r.plan.estMin).toBeLessThanOrEqual(30);
    expect(r.plan.budgetMin).toBe(30);
    expect(r.fits).toBe(true);
    expect(r.summary!.text).toBe('You have 30 minutes, so today keeps handstand push-up and back squat and trims the rest (about 27 min).');
    expect(r.adaptations.filter((a) => a.kind === 'drop').map((a) => (a as { moveId: string }).moveId)).toEqual(['ring-pull-up', 'lateral-raise', 'face-pull', 'db-curl', 'calf-raise', 'jump-rope']);
    for (const a of r.adaptations) expect(a.scope).toBe('today');
    expectGoodExplanations(r.adaptations);
    expectGoodExplanations([{ scope: 'today', kind: 'deload', range: 'session', explanation: r.summary! }]);
  });

  it('never drops the skill or the first main lift and always fits from 20 minutes up', () => {
    for (let minutes = 15; minutes <= 90; minutes += 1) {
      const r = fitToTime(full(), minutes, opts);
      expect(ids(r.plan).slice(0, 2), `${minutes} min`).toEqual(['hspu', 'back-squat']);
      if (minutes >= 20) {
        expect(r.fits, `${minutes} min`).toBe(true);
        expect(r.plan.estMin, `${minutes} min`).toBeLessThanOrEqual(minutes);
      }
      expect(r.plan.estMin).toBe(estimateSessionMinutes(r.plan));
    }
  });

  it('under 15 minutes asks the engine for a circuit', () => {
    const r = fitToTime(full(), 12, opts);
    expect(r.needsCircuit).toBe(true);
    expect(fitToTime(full(), 15, opts).needsCircuit).toBe(false);
  });

  it('pairs compatible accessories into supersets before touching the main lifts', () => {
    const p = plan([
      planned('hspu', { role: 'skill', sets: 3, reps: [3, 5], restSec: 150 }),
      planned('back-squat', { sets: 3, reps: [5, 8], restSec: 150, loadKg: 100 }),
      planned('lateral-raise', { role: 'accessory', sets: 3, reps: [10, 15], restSec: 90, loadKg: 6 }),
      planned('calf-raise', { role: 'accessory', sets: 3, reps: [10, 15], restSec: 90, loadKg: 40 }),
      planned('db-curl', { role: 'accessory', sets: 3, reps: [10, 15], restSec: 90, loadKg: 10 }),
      planned('face-pull', { role: 'accessory', sets: 3, reps: [10, 15], restSec: 90, loadKg: 20 }),
    ]);
    const grouped = [];
    for (let m = estimateSessionMinutes(p); m >= 25; m--) {
      const r = fitToTime(p, m, opts);
      if (r.plan.items.some((i) => i.group)) grouped.push(r);
    }
    expect(grouped.length).toBeGreaterThan(0);
    const r = grouped[0]!;
    const pair = r.plan.items.filter((i) => i.group);
    expect(pair).toHaveLength(2);
    expect(pair[0]!.group).toBe(pair[1]!.group);
    expect(r.plan.items.filter((i) => i.role === 'main').every((i) => i.sets === 3)).toBe(true);
    expect(r.plan.estMin).toBeLessThanOrEqual(estimateSessionMinutes(p));
  });
});

describe('adaptToday', () => {
  it('without a check-in, nothing changes', () => {
    const p = full();
    expect(adaptToday(p, undefined, state(), opts)).toEqual({ plan: p, adaptations: [], fits: true });
  });

  it('minutes available below the plan trims the plan and gives the day one sentence', () => {
    const r = adaptToday(full(), beforeCheck({ timeAvailableMin: 45 }), state(), opts);
    expect(r.plan.budgetMin).toBe(45);
    expect(r.plan.estMin).toBeLessThanOrEqual(45);
    expect(r.explanation!.code).toBe('time_short');
    expect(r.explanation!.text).toContain('45 minutes');
    expect(r.adaptations.length).toBeGreaterThan(0);
    expectGoodExplanations(r.adaptations);
  });

  it('minutes above the estimate change nothing', () => {
    const p = full();
    const r = adaptToday(p, beforeCheck({ timeAvailableMin: 120 }), state(), opts);
    expect(r.adaptations).toEqual([]);
    expect(r.explanation).toBeUndefined();
  });

  it('readiness 2: one set less per item, one more rep in reserve, no load above last time', () => {
    const p = full();
    const st = state({ moves: { 'back-squat': { lastLoadKg: 95 } } });
    const r = adaptToday(p, beforeCheck({ readiness: 2 }), st, opts);
    expect(r.adaptations).toHaveLength(1);
    expect(r.adaptations[0]).toMatchObject({ kind: 'deload', range: 'session', scope: 'today' });
    expect(r.explanation!.text).toBe("You're feeling beat up, so today is one set less per lift, no weight increases.");
    const squat = r.plan.items.find((i) => i.moveId === 'back-squat')!;
    expect(squat).toMatchObject({ sets: 3, rir: 3, loadKg: 95 });
    expect(r.plan.items.find((i) => i.moveId === 'jump-rope')!.sets).toBe(1);
    expect(applySessionDeload(p).items[1]!.loadKg).toBe(100);
  });

  it('readiness 1 offers recovery instead of the plan', () => {
    const p = full();
    const r = adaptToday(p, beforeCheck({ readiness: 1 }), state(), opts);
    expect(r.recovery).toBe(true);
    expect(r.plan).toEqual(p);
    expect(r.explanation!.text).toBe('You rated readiness 1, so today is 20 minutes of mobility and an easy zone 2 session.');
    expectGoodExplanations(r.adaptations);
  });

  it('readiness 3-5 means as planned', () => {
    for (const readiness of [3, 4, 5] as const) {
      expect(adaptToday(full(), beforeCheck({ readiness }), state(), opts).adaptations).toEqual([]);
    }
  });

  it('a sore group cuts a third of the sets of the moves that train it', () => {
    const r = adaptToday(full(), beforeCheck({ soreness: ['quads'] }), state(), opts);
    expect(r.adaptations).toHaveLength(1);
    expect(r.adaptations[0]).toMatchObject({ kind: 'sets', target: 'back-squat', from: 4, to: 3, scope: 'today' });
    expect(r.adaptations[0]!.explanation.text).toBe('Your quads felt sore, so back squat goes from 4 to 3 sets today.');
  });

  it('a tired, short day still ends inside the minutes', () => {
    const r = adaptToday(full(), beforeCheck({ readiness: 2, timeAvailableMin: 35 }), state(), opts);
    expect(r.plan.estMin).toBeLessThanOrEqual(35);
    expect(r.plan.items[0]!.moveId).toBe('hspu');
    expect(r.plan.items[0]!.rir).toBe(3);
    expectGoodExplanations(r.adaptations);
  });
});

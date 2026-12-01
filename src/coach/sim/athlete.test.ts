// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import { ATHLETES, athleteById } from './athletes';
import { realWorld } from './engine-under-test';
import { Rng } from './rng';
import { SimAthlete, feelFrom, ladderMaxHold, ladderMaxReps, repsAtLoad, stimulusFactor } from './athlete';
import { e1rm, rungIndex } from './api';
import type { PlannedExercise, RunPlan, SessionPlan } from '../types';

const world = realWorld();
const session = (items: PlannedExercise[]): SessionPlan => ({ id: 's', source: 'program', budgetMin: 60, estMin: 30, items });

describe('rng', () => {
  it('is a pure function of the seed', () => {
    const a = new Rng(7), b = new Rng(7), c = new Rng(8);
    const xs = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(xs);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(xs);
  });
  it('forks are independent of how many draws the parent made', () => {
    const a = new Rng(3), b = new Rng(3);
    a.next(); a.next();
    expect(a.fork('x').next()).toBe(b.fork('x').next());
  });
});

describe('response models', () => {
  it('inverts the Epley formula for strength', () => {
    expect(repsAtLoad(e1rm(100, 8), 100)).toBeCloseTo(8, 6);
    expect(repsAtLoad(100, 120)).toBe(0);
  });
  it('gives fewer reps and shorter holds on harder rungs', () => {
    for (let k = 0; k < 6; k++) {
      expect(ladderMaxReps(4, k + 1)).toBeLessThanOrEqual(ladderMaxReps(4, k));
      expect(ladderMaxHold(4, k + 1)).toBeLessThanOrEqual(ladderMaxHold(4, k));
    }
    expect(ladderMaxReps(2, 5)).toBe(0);
  });
  it('stimulus rises with sets, plateaus, then stalls above the true MRV', () => {
    const R = 14;
    expect(stimulusFactor(0, R)).toBe(0);
    expect(stimulusFactor(0.4 * R, R)).toBeGreaterThan(0);
    expect(stimulusFactor(0.8 * R, R)).toBe(1);
    expect(stimulusFactor(1.2 * R, R)).toBeLessThan(1);
    expect(stimulusFactor(1.5 * R, R)).toBe(0);
    expect(stimulusFactor(3, R, 'beginner')).toBeGreaterThan(stimulusFactor(3, R, 'intermediate'));
  });
  it('turns achieved reps in reserve into the doc taps', () => {
    expect(feelFrom(2)).toBe('too_easy');
    expect(feelFrom(0)).toBe('right');
    expect(feelFrom(-1)).toBe('right');
    expect(feelFrom(-2)).toBe('too_hard');
  });
});

describe('athlete table', () => {
  it('has eight athletes and the first is a hybrid athlete', () => {
    expect(ATHLETES).toHaveLength(8);
    expect(ATHLETES[0]!.name).toMatch(/Hybrid/);
    expect(new Set(ATHLETES.map((a) => a.goal.archetype)).size).toBeGreaterThanOrEqual(5);
  });
  it('keeps every benchmark consistent with the hidden capacity that generates the sets', () => {
    for (const a of ATHLETES) {
      const ath = new SimAthlete(a, 1, world);
      for (const b of a.assessment.benchmarks) {
        const lad = world.ladders.find((l) => l.steps.some((s) => s.key === b.moveId));
        if (lad) {
          const k = lad.steps.findIndex((s) => s.key === b.moveId);
          const pos = ath.ladderPos(lad.id);
          if (b.reps !== undefined) expect(Math.abs(ladderMaxReps(pos, k) - b.reps), `${a.name} ${b.moveId}`).toBeLessThanOrEqual(1.2);
          if (b.holdSec !== undefined) expect(Math.abs(ladderMaxHold(pos, k) - b.holdSec), `${a.name} ${b.moveId}`).toBeLessThanOrEqual(5);
        } else if (b.loadKg !== undefined && b.reps !== undefined) {
          const info = world.moves(b.moveId)!;
          const cap = ath.loadE1rm(b.moveId, info);
          expect(Math.abs(cap / e1rm(b.loadKg, b.reps) - 1), `${a.name} ${b.moveId}`).toBeLessThan(0.1);
        }
      }
    }
  });
  it('matches the doc: athlete 7 has a gap and 60% adherence, athlete 8 has 60% of the MRV, athlete 6 an avoid-knee limit', () => {
    expect(athleteById(7)).toMatchObject({ adherence: 0.6, minutesRange: [20, 60] });
    expect(athleteById(7).gap).toBeDefined();
    expect(athleteById(8).mrvScale).toBe(0.6);
    expect(athleteById(6).assessment.limits).toEqual([expect.objectContaining({ area: 'knee', severity: 'avoid' })]);
  });
});

describe('executing a session', () => {
  const squat: PlannedExercise = { moveId: 'back-squat', role: 'main', sets: 3, reps: [3, 6], rir: 2, restSec: 180, loadKg: 100 };

  it('logs sets, exercise taps and a session tap, and is repeatable for a seed', () => {
    const run = () => new SimAthlete(athleteById(3), 5, world).executeSession(session([squat]), { day: 0, at: 1000 });
    const a = run(), b = run();
    expect(a).toEqual(b);
    expect(a.performances).toHaveLength(1);
    expect(a.performances[0]!.sets).toHaveLength(3);
    expect(a.performances[0]!.sets.every((s) => (s.reps ?? 0) <= 6)).toBe(true);
    expect(a.durationMin).toBeGreaterThan(10);
    expect(a.completion).toBe(1);
  });

  it('a heavier load gives fewer reps and a too_hard tap', () => {
    const ath = (load: number) => new SimAthlete(athleteById(3), 5, world).executeSession(session([{ ...squat, loadKg: load }]), { day: 0, at: 0 });
    const light = ath(80), heavy = ath(150);
    const reps = (o: ReturnType<typeof ath>) => o.performances[0]!.sets.reduce((n, s) => n + (s.reps ?? 0), 0);
    expect(reps(heavy)).toBeLessThan(reps(light));
    expect(heavy.checkIns.find((c) => c.scope === 'exercise')?.feel).toBe('too_hard');
    expect(light.checkIns.find((c) => c.scope === 'exercise')?.feel).toBe('too_easy');
  });

  it('picks a load of its own for calibrate', () => {
    const out = new SimAthlete(athleteById(3), 5, world).executeSession(session([{ ...squat, loadKg: 'calibrate' }]), { day: 0, at: 0 });
    const load = out.performances[0]!.sets[0]!.loadKg!;
    expect(load).toBeGreaterThan(60);
    expect(load).toBeLessThan(140);
  });

  it('feels pain when a move loads an avoided area, and stops that move', () => {
    const knee = new SimAthlete(athleteById(6), 1, world);
    let hurt = 0;
    for (let i = 0; i < 20; i++) {
      const o = knee.executeSession(session([{ moveId: 'goblet-squat', role: 'main', sets: 3, reps: [8, 12], rir: 2, restSec: 60, loadKg: 10 }]), { day: i, at: i });
      hurt += o.pains.length;
      for (const p of o.pains) {
        expect(p.area).toBe('knee');
        expect(o.checkIns.find((c) => c.moveId === 'goblet-squat')).toMatchObject({ feel: 'pain', painArea: 'knee' });
      }
    }
    expect(hurt).toBeGreaterThan(3);
  });

  it('feels pain on a load jump above its allowance, not on one increment', () => {
    const a = new SimAthlete(athleteById(3), 2, world);
    const at = (kg: number, d: number) => a.executeSession(session([{ ...squat, loadKg: kg }]), { day: d, at: d });
    at(100, 0);
    expect(at(102.5, 1).pains).toHaveLength(0);
    let pains = 0;
    for (let i = 0; i < 12; i++) { const b = new SimAthlete(athleteById(3), 40 + i, world); b.executeSession(session([{ ...squat, loadKg: 100 }]), { day: 0, at: 0 }); pains += b.executeSession(session([{ ...squat, loadKg: 140 }]), { day: 1, at: 1 }).pains.length; }
    expect(pains).toBeGreaterThan(0);
  });

  it('does a ladder rung it can do and fails one it cannot', () => {
    const ath = new SimAthlete(athleteById(1), 1, world);
    const pull = (stepKey: string): PlannedExercise => ({ moveId: 'ring-pull-up', role: 'main', sets: 3, reps: [6, 12], rir: 2, restSec: 90, ladder: { id: 'pull-to-muscle-up', stepKey } });
    const ok = ath.executeSession(session([pull('pull-up')]), { day: 0, at: 0 });
    expect(ok.performances[0]!.sets.every((s) => (s.reps ?? 0) >= 6)).toBe(true);
    const no = new SimAthlete(athleteById(1), 1, world).executeSession(session([pull('muscle-up')]), { day: 0, at: 0 });
    expect(no.performances[0]!.sets.every((s) => (s.reps ?? 0) === 0)).toBe(true);
    expect(rungIndex(world.ladders, 'pull-to-muscle-up', 'muscle-up')).toBe(7);
  });

  it('holds for the planned time when it can', () => {
    const ath = new SimAthlete(athleteById(1), 1, world);
    const plank: PlannedExercise = { moveId: 'plank', role: 'accessory', sets: 2, holdSec: 30, rir: 2, restSec: 60, ladder: { id: 'plank-hollow', stepKey: 'plank' } };
    const o = ath.executeSession(session([plank]), { day: 0, at: 0 });
    expect(o.performances[0]!.sets.every((s) => s.holdSec === 30)).toBe(true);
  });
});

describe('fatigue, readiness and adaptation', () => {
  it('fatigue lowers readiness, raises soreness and decays over days', () => {
    const ath = new SimAthlete(athleteById(8), 4, world);
    ath.fatigue.quads = ath.mrv.quads * 1.4;
    ath.fatigue.glutes = ath.mrv.glutes * 1.4;
    const rested = new SimAthlete(athleteById(8), 4, world);
    const r1 = Array.from({ length: 30 }, () => ath.readiness());
    const r0 = Array.from({ length: 30 }, () => rested.readiness());
    expect(Math.max(...r1)).toBeLessThanOrEqual(3);
    expect(Math.min(...r0)).toBeGreaterThanOrEqual(4);
    expect(ath.soreness()).toEqual(expect.arrayContaining(['quads']));
    const before = ath.fatigueIndex();
    for (let i = 0; i < 7; i++) ath.startDay();
    expect(ath.fatigueIndex()).toBeLessThan(before);
  });

  it('a fatigued athlete performs worse at the same load', () => {
    const fresh = new SimAthlete(athleteById(3), 9, world);
    const tired = new SimAthlete(athleteById(3), 9, world);
    for (const g of ['quads', 'glutes'] as const) tired.fatigue[g] = tired.mrv[g] * 1.5;
    const it: PlannedExercise = { moveId: 'back-squat', role: 'main', sets: 3, reps: [3, 12], rir: 2, restSec: 180, loadKg: 110 };
    const reps = (a: SimAthlete) => a.executeSession(session([it]), { day: 0, at: 0 }).performances[0]!.sets.reduce((n, s) => n + (s.reps ?? 0), 0);
    expect(reps(tired)).toBeLessThan(reps(fresh));
  });

  it('grows capacity with training and not without, and stalls far above the MRV', () => {
    const train = (athlete: SimAthlete, sets: number) => {
      const it: PlannedExercise = { moveId: 'back-squat', role: 'main', sets, reps: [3, 6], rir: 2, restSec: 180, loadKg: 100 };
      athlete.executeSession(session([it]), { day: 0, at: 0 });
      athlete.fatigue = { ...athlete.fatigue, quads: 0, glutes: 0 };
    };
    const a = new SimAthlete(athleteById(3), 1, world), none = new SimAthlete(athleteById(3), 1, world);
    const start = a.loadE1rm('back-squat', world.moves('back-squat'));
    for (let w = 0; w < 6; w++) { for (let d = 0; d < 3; d++) train(a, 4); a.endWeek(); none.endWeek(); }
    expect(a.loadE1rm('back-squat', world.moves('back-squat'))).toBeGreaterThan(start * 1.03);
    expect(none.loadE1rm('back-squat', world.moves('back-squat'))).toBeCloseTo(start, 6);
  });

  it('moves up the ladder with training', () => {
    const a = new SimAthlete(athleteById(2), 1, world);
    const pos0 = a.ladderPos('squat-to-pistol');
    const it: PlannedExercise = { moveId: 'bodyweight-squat', role: 'main', sets: 3, reps: [6, 12], rir: 2, restSec: 60, ladder: { id: 'squat-to-pistol', stepKey: 'bodyweight-squat' } };
    for (let w = 0; w < 8; w++) { for (let d = 0; d < 3; d++) { a.executeSession(session([it]), { day: d, at: d }); a.fatigue.quads = 0; a.fatigue.glutes = 0; } a.endWeek(); }
    expect(a.ladderPos('squat-to-pistol')).toBeGreaterThan(pos0 + 0.5);
  });

  it('a layoff costs a little capacity and clears fatigue', () => {
    const a = new SimAthlete(athleteById(3), 1, world);
    const cap = a.loadE1rm('back-squat', world.moves('back-squat'));
    a.fatigue.quads = 20;
    a.layoff();
    expect(a.loadE1rm('back-squat', world.moves('back-squat'))).toBeLessThan(cap);
    expect(a.fatigue.quads).toBe(0);
  });
});

describe('executing a run', () => {
  const run = (over: Partial<RunPlan> = {}): RunPlan => ({ kind: 'easy', durationSec: 20 * 60, zone: 2, ...over });

  it('completes a run inside capacity and reports distance, pace and a tap', () => {
    const o = new SimAthlete(athleteById(1), 1, world).executeRun(run(), { day: 0, at: 0 });
    expect(o.completed).toBe(true);
    expect(o.result.durationSec).toBe(1200);
    expect(o.result.distanceM).toBeGreaterThan(2500);
    expect(o.result.avgPaceSecPerKm).toBeGreaterThan(300);
    expect(o.result.planned).toBeDefined();
  });

  it('cuts a run short that is far beyond capacity and calls it too hard', () => {
    const o = new SimAthlete(athleteById(1), 1, world).executeRun(run({ durationSec: 90 * 60 }), { day: 0, at: 0 });
    expect(o.completed).toBe(false);
    expect(o.result.durationSec).toBeLessThan(90 * 60);
    expect(o.result.feel).toBe('too_hard');
  });

  it('hard zones tax capacity more than easy ones', () => {
    const easy = new SimAthlete(athleteById(1), 1, world).executeRun(run({ durationSec: 25 * 60 }), { day: 0, at: 0 });
    const hard = new SimAthlete(athleteById(1), 1, world).executeRun(run({ kind: 'tempo', zone: 4, durationSec: 25 * 60 }), { day: 0, at: 0 });
    expect(hard.result.durationSec).toBeLessThan(easy.result.durationSec);
  });

  it('runs load the legs', () => {
    const a = new SimAthlete(athleteById(1), 1, world);
    a.executeRun(run({ durationSec: 30 * 60 }), { day: 0, at: 0 });
    expect(a.fatigue.quads).toBeGreaterThan(0);
    expect(a.fatigue.chest).toBe(0);
  });
});

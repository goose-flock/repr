// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import type { MoveState } from '../types';
import {
  INCREMENT_KG, calibrateLoad, dropLoad, e1rm, evaluateSets, isSafeLoadJump, newMoveState, nextLoad, performanceScore,
  progressMove, roundToGrid, safeStepKg, shouldPromoteRung, startMode, type MoveRule,
} from './progress';

const loadRule = (o: Partial<MoveRule> = {}): MoveRule => ({
  kind: 'load', role: 'accessory', region: 'upper', level: 'intermediate', incrementKg: 2.5, ...o,
});
const st = (o: Partial<MoveState> = {}): MoveState => ({
  moveId: 'bench', reps: [6, 10], loadKg: 60, hitStreak: 0, missStreak: 0, topStreak: 0, painAt: [], blockMisses: 0, ...o,
});

describe('safe steps', () => {
  it('max(increment, 5% upper / 7.5% lower)', () => {
    expect(safeStepKg(40, 2.5, 'upper')).toBe(2.5);
    expect(safeStepKg(100, 2.5, 'upper')).toBe(5);
    expect(safeStepKg(100, 2.5, 'lower')).toBe(7.5);
    expect(safeStepKg(0, 2.5, 'lower')).toBe(2.5);
    expect(safeStepKg(100, 2.5, 'upper', true)).toBe(2.5);     // careful halves it
  });
  it('nextLoad never exceeds the safe step and always moves at least one grid step', () => {
    for (const region of ['upper', 'lower'] as const) for (const inc of Object.values(INCREMENT_KG)) {
      for (const careful of [false, true]) for (const steps of [1, 2]) {
        for (let load = 0; load <= 300; load += 2.5) {
          const to = nextLoad(load, { incrementKg: inc, region, careful, steps });
          expect(to).toBeGreaterThan(load);
          expect(isSafeLoadJump(load, to, inc, region, careful), `${load} -> ${to} inc ${inc} ${region} ${careful}`).toBe(true);
        }
      }
    }
  });
  it('two increments for beginners only inside the cap', () => {
    expect(nextLoad(100, { incrementKg: 2.5, region: 'lower', steps: 2 })).toBe(105);
    expect(nextLoad(40, { incrementKg: 2.5, region: 'lower', steps: 2 })).toBe(42.5);   // cap is one increment at 40 kg
  });
  it('dropLoad is 5-10% for normal loads and rounds to the grid', () => {
    expect(dropLoad(80, 2.5)).toBe(75);
    for (let l = 20; l <= 300; l += 2.5) {
      const to = dropLoad(l, 2.5);
      expect(to).toBeLessThan(l);
      expect((l - to) / l).toBeLessThanOrEqual(0.125 + 1e-9);
      if (l >= 50) expect((l - to) / l).toBeGreaterThanOrEqual(0.05 - 1e-9);
    }
    expect(dropLoad(2.5, 2.5)).toBe(0);
  });
  it('grid rounding', () => {
    expect(roundToGrid(61.3, 2.5)).toBe(62.5);
    expect(roundToGrid(61.3, 2.5, 'down')).toBe(60);
  });
});

describe('estimates', () => {
  it('e1rm', () => {
    expect(e1rm(100, 1)).toBe(100);
    expect(e1rm(100, 10)).toBeCloseTo(133.3, 1);
    expect(e1rm(0, 5)).toBe(0);
  });
  it('calibration lands near 90% of the estimated working weight', () => {
    // 60 kg x 8 at RPE 8 (2 spare) ~ e1rm 60*(1+10/30)=80; working for 10 reps @ RIR2 = 80/(1+12/30)=57.1; x0.9 = 51.4 -> 52.5
    expect(calibrateLoad({ loadKg: 60, reps: 8, rpe: 8 }, { repsTop: 10, rir: 2 }, 2.5)).toBe(52.5);
    expect(calibrateLoad({ loadKg: 5, reps: 8 }, { repsTop: 10, rir: 2 }, 2.5)).toBeGreaterThanOrEqual(2.5);
  });
  it('performance score orders sessions', () => {
    expect(performanceScore({ rung: 5, reps: 8 })).toBe(508);
    expect(performanceScore({ rung: 6, reps: 3 })).toBeGreaterThan(performanceScore({ rung: 5, reps: 12 }));
    expect(performanceScore({ holdSec: 45 })).toBe(45);
    expect(performanceScore({ loadKg: 100, reps: 5 })).toBeGreaterThan(performanceScore({ loadKg: 100, reps: 3 }));
  });
});

describe('evaluateSets', () => {
  const planned = { sets: 3, reps: [6, 10] as [number, number], rir: 2 };
  it('hit_top, hit, miss', () => {
    expect(evaluateSets(planned, [{ reps: 10 }, { reps: 10 }, { reps: 11 }])).toBe('hit_top');
    expect(evaluateSets(planned, [{ reps: 10, rpe: 8 }, { reps: 10, rpe: 8 }, { reps: 10, rpe: 8 }])).toBe('hit_top');
    expect(evaluateSets(planned, [{ reps: 10 }, { reps: 9 }, { reps: 8 }])).toBe('hit');
    expect(evaluateSets(planned, [{ reps: 10, rpe: 9 }, { reps: 10, rpe: 8.5 }, { reps: 10, rpe: 8.5 }])).toBe('hit');   // top reps but too close to failure
    expect(evaluateSets(planned, [{ reps: 10 }, { reps: 10 }, { reps: 5 }])).toBe('miss');
    expect(evaluateSets(planned, [{ reps: 10 }, { reps: 10 }])).toBe('miss');                                          // skipped a set
    expect(evaluateSets(planned, [{ reps: 8, rpe: 10 }, { reps: 8, rpe: 10 }, { reps: 8, rpe: 10 }])).toBe('miss');    // RPE above target + 1
  });
  it('holds', () => {
    const h = { sets: 3, holdSec: 30, rir: 2 };
    expect(evaluateSets(h, [{ holdSec: 30 }, { holdSec: 32 }, { holdSec: 30 }])).toBe('hit_top');
    expect(evaluateSets(h, [{ holdSec: 30 }, { holdSec: 27 }, { holdSec: 26 }])).toBe('hit');
    expect(evaluateSets(h, [{ holdSec: 30 }, { holdSec: 30 }, { holdSec: 20 }])).toBe('miss');
  });
});

describe('load moves: double progression', () => {
  it('top of range adds one step and holds the reps range', () => {
    const d = progressMove(loadRule(), st(), { result: 'hit_top', feel: 'right', at: 1 });
    expect(d.change).toEqual({ kind: 'load', moveId: 'bench', fromKg: 60, toKg: 62.5 });
    expect(d.next.loadKg).toBe(62.5);
    expect(d.next.reps).toEqual([6, 10]);
    expect(d.code).toBe('top_of_range');
  });
  it('in range but not top: no change, streak grows', () => {
    const d = progressMove(loadRule(), st({ hitStreak: 1 }), { result: 'hit', feel: 'right', at: 1 });
    expect(d.change).toBeNull();
    expect(d.next.hitStreak).toBe(2);
  });
  it('too easy steps up one increment even below the top', () => {
    const d = progressMove(loadRule(), st({ loadKg: 200 }), { result: 'hit', feel: 'too_easy', at: 1 });
    expect(d.code).toBe('too_easy');
    expect(d.change).toEqual({ kind: 'load', moveId: 'bench', fromKg: 200, toKg: 202.5 });
  });
  it('too hard blocks progression even at the top', () => {
    const d = progressMove(loadRule(), st(), { result: 'hit_top', feel: 'too_hard', at: 1 });
    expect(d.change).toBeNull();
    expect(d.code).toBe('too_hard_hold');
  });
  it('too hard on a missed session counts as a miss', () => {
    const d = progressMove(loadRule(), st(), { result: 'miss', feel: 'too_hard', at: 1 });
    expect(d.code).toBe('first_miss');
    expect(d.next.missStreak).toBe(1);
  });
  it('pain: no progression, flag recorded, streaks reset', () => {
    const d = progressMove(loadRule(), st({ hitStreak: 3, topStreak: 1 }), { result: 'hit_top', feel: 'pain', at: 42 });
    expect(d.change).toBeNull();
    expect(d.code).toBe('pain');
    expect(d.next.painAt).toEqual([42]);
    expect(d.next.topStreak).toBe(0);
  });
  it('careful limits take half steps', () => {
    const d = progressMove(loadRule({ careful: true }), st(), { result: 'hit_top', at: 1 });
    expect(d.next.loadKg).toBe(61.25);
  });
  it('calibrate loads do not progress', () => {
    const d = progressMove(loadRule(), st({ loadKg: 'calibrate' }), { result: 'hit_top', at: 1 });
    expect(d.code).toBe('calibrate');
    expect(d.change).toBeNull();
  });
});

describe('misses: repeat, then drop, never two drops in a row', () => {
  it('first miss repeats, second drops 5-10%, then the streak restarts', () => {
    let s = st({ loadKg: 80, reps: [5, 8] });
    const r = loadRule();
    let d = progressMove(r, s, { result: 'miss', at: 1 });
    expect(d.change).toBeNull(); expect(d.code).toBe('first_miss');
    s = d.next;
    d = progressMove(r, s, { result: 'miss', at: 2 });
    expect(d.code).toBe('missed_twice');
    expect(d.change).toEqual({ kind: 'load', moveId: 'bench', fromKg: 80, toKg: 75 });
    expect(d.params).toMatchObject({ fromKg: 80, toKg: 75, reps: 5 });
    s = d.next;
    expect(s.loadKg).toBe(75);
    d = progressMove(r, s, { result: 'miss', at: 3 });   // the very next miss is only a first miss again
    expect(d.change).toBeNull();
    expect(d.next.loadKg).toBe(75);
  });
  it('a hit between misses resets the streak', () => {
    const d1 = progressMove(loadRule(), st(), { result: 'miss', at: 1 });
    const d2 = progressMove(loadRule(), d1.next, { result: 'hit', at: 2 });
    expect(d2.next.missStreak).toBe(0);
  });
  it('holds drop 5 s, never under 5', () => {
    const r: MoveRule = { kind: 'hold', role: 'accessory', region: 'upper', level: 'intermediate', incrementKg: 2.5 };
    const s = st({ loadKg: undefined, holdSec: 30, missStreak: 1 });
    const d = progressMove(r, s, { result: 'miss', at: 1 });
    expect(d.change).toEqual({ kind: 'hold', moveId: 'bench', fromSec: 30, toSec: 25 });
    expect(progressMove(r, st({ loadKg: undefined, holdSec: 5, missStreak: 1 }), { result: 'miss', at: 1 }).change).toBeNull();
  });
});

describe('beginner linear progression', () => {
  const rule = loadRule({ role: 'main', level: 'beginner', region: 'lower' });
  it('starts linear for beginner weighted mains only', () => {
    expect(startMode(rule)).toBe('linear');
    expect(startMode(loadRule({ role: 'accessory', level: 'beginner' }))).toBe('double');
    expect(startMode(loadRule({ role: 'main', level: 'intermediate' }))).toBe('double');
    expect(newMoveState('squat', [5, 8], { loadKg: 40, rule }).mode).toBe('linear');
  });
  it('steps every session the target is hit, twice-increment inside the cap', () => {
    let s = newMoveState('squat', [5, 8], { loadKg: 80, rule });
    const loads = [s.loadKg];
    for (let i = 0; i < 6; i++) {
      const d = progressMove(rule, s, { result: 'hit', feel: 'right', at: i });
      s = d.next; loads.push(s.loadKg);
    }
    const nums = loads as number[];
    for (let i = 1; i < nums.length; i++) {
      expect(nums[i]).toBeGreaterThan(nums[i - 1]!);
      expect(isSafeLoadJump(nums[i - 1]!, nums[i]!, 2.5, 'lower')).toBe(true);
    }
    expect(nums[nums.length - 1]! - nums[0]!).toBe(30);    // 2 increments (5 kg) x 6 sessions, within the 7.5% cap
  });
  it('switches to double progression after 3 misses in the block', () => {
    let s = newMoveState('squat', [5, 8], { loadKg: 60, rule });
    for (let i = 0; i < 3; i++) s = progressMove(rule, s, { result: 'miss', at: i }).next;
    expect(s.mode).toBe('double');
    const d = progressMove(rule, s, { result: 'hit', feel: 'right', at: 9 });
    expect(d.change).toBeNull();                 // double: a plain hit below the top does not add load
  });
});

describe('bodyweight ladders', () => {
  const rule: MoveRule = {
    kind: 'bodyweight', role: 'accessory', region: 'upper', level: 'intermediate', incrementKg: 2.5,
    nextRung: 'archer-ring-row', prevRung: 'inverted-row',
  };
  const s0 = (o: Partial<MoveState> = {}) => st({ moveId: 'row', reps: [6, 12], loadKg: undefined, ladder: { id: 'rows', stepKey: 'ring-row' }, ...o });

  it('promotes after the top of the range on 2 consecutive sessions', () => {
    let d = progressMove(rule, s0(), { result: 'hit_top', feel: 'right', at: 1 });
    expect(d.change).toBeNull();
    expect(d.next.topStreak).toBe(1);
    d = progressMove(rule, d.next, { result: 'hit_top', feel: 'right', at: 2 });
    expect(d.change).toEqual({ kind: 'ladder', moveId: 'row', from: 'ring-row', to: 'archer-ring-row' });
    expect(d.next.ladder).toEqual({ id: 'rows', stepKey: 'archer-ring-row' });
    expect(d.next.topStreak).toBe(0);
    expect(d.next.reps).toEqual([6, 12]);            // reps reset to the bottom of the same range, sets unchanged
  });
  it('a session in between breaks the streak', () => {
    let d = progressMove(rule, s0(), { result: 'hit_top', at: 1 });
    d = progressMove(rule, d.next, { result: 'hit', at: 2 });
    d = progressMove(rule, d.next, { result: 'hit_top', at: 3 });
    expect(d.change).toBeNull();
  });
  it('too_easy counts toward the streak; too_hard breaks it', () => {
    let d = progressMove(rule, s0(), { result: 'hit', feel: 'too_easy', at: 1 });
    d = progressMove(rule, d.next, { result: 'hit_top', feel: 'right', at: 2 });
    expect(d.change?.kind).toBe('ladder');
    const e = progressMove(rule, s0({ topStreak: 1 }), { result: 'hit_top', feel: 'too_hard', at: 2 });
    expect(e.change).toBeNull();
    expect(e.next.topStreak).toBe(0);
  });
  it('moves at most one rung per call', () => {
    const d = progressMove(rule, s0({ topStreak: 10 }), { result: 'hit_top', at: 1 });
    expect(d.next.ladder?.stepKey).toBe('archer-ring-row');
  });
  it('top rung: added load if a belt or vest is listed', () => {
    const top: MoveRule = { ...rule, nextRung: null, addedLoadAllowed: true };
    const d = progressMove(top, s0({ topStreak: 1 }), { result: 'hit_top', at: 1 });
    expect(d.change).toEqual({ kind: 'load', moveId: 'row', fromKg: 0, toKg: 2.5 });
    expect(d.code).toBe('added_load');
    const e = progressMove(top, d.next, { result: 'hit_top', at: 2 });
    const e2 = progressMove(top, e.next, { result: 'hit_top', at: 3 });
    expect(e2.change).toEqual({ kind: 'load', moveId: 'row', fromKg: 2.5, toKg: 5 });
  });
  it('top rung without a belt: extend the range to at most 20, then slow the tempo', () => {
    const top: MoveRule = { ...rule, nextRung: null };
    let s = s0({ topStreak: 1, reps: [10, 18] });
    let d = progressMove(top, s, { result: 'hit_top', at: 1 });
    expect(d.change).toEqual({ kind: 'reps', moveId: 'row', from: [10, 18], to: [12, 20] });
    s = { ...d.next, topStreak: 1 };
    d = progressMove(top, s, { result: 'hit_top', at: 2 });
    expect(d.change).toBeNull();
    expect(d.code).toBe('tempo_slower');
  });
  it('two misses go one rung down; at the bottom rung the reps drop by 2', () => {
    let d = progressMove(rule, s0({ missStreak: 1 }), { result: 'miss', at: 1 });
    expect(d.change).toEqual({ kind: 'ladder', moveId: 'row', from: 'ring-row', to: 'inverted-row' });
    const bottom: MoveRule = { ...rule, prevRung: null };
    d = progressMove(bottom, s0({ missStreak: 1 }), { result: 'miss', at: 1 });
    expect(d.change).toEqual({ kind: 'reps', moveId: 'row', from: [6, 12], to: [4, 10] });
    d = progressMove(bottom, s0({ missStreak: 1, reps: [1, 1] }), { result: 'miss', at: 1 });
    expect(d.change).toBeNull();
  });
  it('shouldPromoteRung', () => {
    expect(shouldPromoteRung(2, 'right')).toBe(true);
    expect(shouldPromoteRung(1, 'too_easy')).toBe(false);
    expect(shouldPromoteRung(3, 'too_hard')).toBe(false);
    expect(shouldPromoteRung(3, 'pain')).toBe(false);
  });
});

describe('holds', () => {
  const rule: MoveRule = {
    kind: 'hold', role: 'skill', region: 'upper', level: 'intermediate', incrementKg: 2.5,
    holdTargetSec: 30, holdStartSec: 10, nextRung: 'hollow-hold',
  };
  const s0 = (hold: number) => st({ moveId: 'plank', reps: [1, 1], loadKg: undefined, holdSec: hold, ladder: { id: 'plank-hollow', stepKey: 'plank' } });
  it('+5 s per session up to the target, then the next rung at the starting hold', () => {
    let s = s0(20);
    const seq: number[] = [];
    for (let i = 0; i < 4; i++) {
      const d = progressMove(rule, s, { result: 'hit_top', at: i });
      s = d.next; seq.push(s.holdSec ?? 0);
    }
    expect(seq).toEqual([25, 30, 10, 15]);
    expect(s.ladder?.stepKey).toBe('hollow-hold');
  });
  it('a partial hit holds the time', () => {
    const d = progressMove(rule, s0(20), { result: 'hit', at: 1 });
    expect(d.change).toBeNull();
    expect(d.next.holdSec).toBe(20);
  });
  it('time never overshoots the target', () => {
    const d = progressMove(rule, s0(28), { result: 'hit_top', at: 1 });
    expect(d.next.holdSec).toBe(30);
  });
});

describe('sweep: no sequence of outcomes breaks the safety limits', () => {
  it('random sessions on a loaded lower-body main', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    for (const level of ['beginner', 'intermediate'] as const) {
      const rule = loadRule({ role: 'main', region: 'lower', level });
      let s = newMoveState('squat', [5, 8], { loadKg: 40, rule });
      let lastDrop = false;
      for (let i = 0; i < 400; i++) {
        const r = rnd();
        const result = r < 0.25 ? 'miss' : r < 0.6 ? 'hit' : 'hit_top';
        const feel = (['too_easy', 'right', 'too_hard', 'pain'] as const)[Math.floor(rnd() * 4)];
        const before = s.loadKg as number;
        const d = progressMove(rule, s, { result, feel, at: i });
        const after = d.next.loadKg as number;
        expect(isSafeLoadJump(before, after, 2.5, 'lower')).toBe(true);
        expect(after).toBeGreaterThanOrEqual(0);
        const dropped = after < before;
        expect(dropped && lastDrop).toBe(false);
        lastDrop = dropped;
        if (feel === 'pain') expect(after).toBe(before);
        s = d.next;
      }
    }
  });
});

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import type { Archetype, RunResult } from '../types';
import {
  HARD_SHARE_MAX, MAX_LONG_RUN_MIN, MIN_RUN_MIN, ROPE_LIMITS, RUN_INTERVAL_LIMITS, RUN_WALK_STEPS, allocateRunMinutes, buildRunPlan,
  deloadRunKind, findRunDay, fitCycle, hardShare, intervalTotalSec, longShareCap, maxWeeklyRunMin, nextIntervals, nextRunWalkStep,
  nextTempoMin, nextWeeklyMin, paceBand, placeRunKind, progressRunWeek, runWalkPlan, runWalkStart, startWeeklyRunMin, useRunWalk,
  weeklyRunTargets, type Cycle,
} from './runs';
import { runMix } from './split';

describe('weekly volume', () => {
  it('rises at most 10% a week, falls 30% in the deload', () => {
    for (let start = 20; start <= 300; start += 5) {
      const w = weeklyRunTargets(start, 400);
      expect(w[1]).toBeLessThanOrEqual(Math.floor(w[0] * 1.1 + 1e-9));
      expect(w[2]).toBeLessThanOrEqual(Math.floor(w[1] * 1.1 + 1e-9));
      expect(w[1]).toBeGreaterThanOrEqual(w[0]);
      expect(w[3]).toBe(Math.round(w[2] * 0.7));
      expect(w[3]).toBeLessThan(w[2]);
    }
    expect(weeklyRunTargets(100, 400)).toEqual([100, 110, 121, 85]);
  });
  it('capped, never decreases outside the deload', () => {
    expect(nextWeeklyMin(100, 105)).toBe(105);
    expect(nextWeeklyMin(110, 105)).toBe(110);      // already above the cap: hold, do not cut
    expect(weeklyRunTargets(150, 150)).toEqual([150, 150, 150, 105]);
  });
  it('starting minutes', () => {
    expect(startWeeklyRunMin({ continuousMin: 20, weeklyMin: 60 }, 2, 'hybrid', 'intermediate')).toBe(60);
    expect(startWeeklyRunMin({ continuousMin: 20, weeklyMin: 0 }, 2, 'hybrid', 'intermediate')).toBe(40);
    expect(startWeeklyRunMin(undefined, 3, 'endurance', 'beginner')).toBe(60);
    expect(startWeeklyRunMin({ continuousMin: 120, weeklyMin: 1000 }, 3, 'endurance', 'beginner')).toBe(maxWeeklyRunMin('endurance', 'beginner'));
    expect(startWeeklyRunMin(undefined, 0, 'strength', 'beginner')).toBe(0);
    expect(startWeeklyRunMin({ continuousMin: 1, weeklyMin: 5 }, 2, 'hybrid', 'beginner')).toBe(2 * MIN_RUN_MIN);
  });
});

describe('minutes per run', () => {
  const archetypes: Archetype[] = ['hybrid', 'endurance', 'general'];
  for (const a of archetypes) for (const days of [2, 3, 4, 5, 6]) for (const weekly of [45, 60, 90, 120, 180, 240]) {
    it(`${a} ${days}d ${weekly} min`, () => {
      const slots = runMix(a, days > 4 && a === 'endurance' ? 4 : Math.min(3, days - 1), days);
      if (slots.length === 0) return;
      for (const q of ['tempo', 'intervals'] as const) {
        const mins = allocateRunMinutes(slots, weekly, q);
        expect(mins).toHaveLength(slots.length);
        const total = mins.reduce((x, y) => x + y, 0);
        const kinds = slots.map((s, i) => ({ kind: s === 'quality' ? q : s === 'long' ? ('long' as const) : ('easy' as const), minutes: mins[i]! }));
        const floor = slots.length * MIN_RUN_MIN;
        expect(total).toBeLessThanOrEqual(Math.max(weekly, floor));
        mins.forEach((m) => { expect(m % 5).toBe(0); expect(m).toBeGreaterThanOrEqual(MIN_RUN_MIN); });
        mins.forEach((m, i) => { if (slots[i] === 'long') expect(m).toBeLessThanOrEqual(MAX_LONG_RUN_MIN); });
        if (weekly >= floor * 2) {
          expect(hardShare(kinds)).toBeLessThanOrEqual(HARD_SHARE_MAX + 0.02);
          const li = slots.indexOf('long');
          if (li >= 0 && slots.length > 1) expect(mins[li]! / total).toBeLessThanOrEqual(Math.max(longShareCap(slots.length), 0.4) + 0.1);
        }
        if (weekly >= 90) expect(total).toBeGreaterThanOrEqual(weekly * 0.8);
      }
    });
  }
  it('long share cap is 30% with 4+ runs and larger with fewer', () => {
    expect(longShareCap(5)).toBe(0.3);
    expect(longShareCap(4)).toBe(0.3);
    expect(longShareCap(3)).toBeCloseTo(0.383, 2);
    expect(longShareCap(2)).toBe(0.55);
    expect(longShareCap(1)).toBe(1);
  });
  it('endurance example: 4 runs, 160 min: long <= 30%, quality hard share <= 20%', () => {
    const slots = runMix('endurance', 4, 6);
    const mins = allocateRunMinutes(slots, 160);
    const long = mins[slots.indexOf('long')]!;
    expect(long / 160).toBeLessThanOrEqual(0.31);
    expect(hardShare(slots.map((s, i) => ({ kind: s === 'quality' ? 'tempo' as const : s === 'long' ? 'long' as const : 'easy' as const, minutes: mins[i]! })))).toBeLessThanOrEqual(0.2);
  });
});

describe('paces and plans', () => {
  it('bands are ordered fast < slow and faster zones are faster', () => {
    const easy = 360;
    for (const k of ['recovery', 'easy', 'run_walk', 'long', 'tempo', 'intervals'] as const) {
      const [f, s] = paceBand(k, easy);
      expect(f).toBeLessThan(s);
    }
    expect(paceBand('tempo', easy)[1]).toBeLessThan(paceBand('easy', easy)[0]);
    expect(paceBand('intervals', easy)[1]).toBeLessThan(paceBand('tempo', easy)[0]);
    expect(paceBand('recovery', easy)[0]).toBeGreaterThan(paceBand('easy', easy)[1]);
  });
  it('build plans per kind', () => {
    const easy = buildRunPlan('easy', 30, { easyPaceSecPerKm: 360 });
    expect(easy).toMatchObject({ kind: 'easy', durationSec: 1800, zone: 2 });
    expect(easy.paceSecPerKm).toBeDefined();
    expect(buildRunPlan('easy', 30).paceSecPerKm).toBeUndefined();
    expect(buildRunPlan('tempo', 40).zone).toBe(4);
    const iv = buildRunPlan('intervals', 40);
    expect(iv.zone).toBe(5);
    expect(iv.intervals).toBeDefined();
    expect(iv.durationSec).toBeLessThanOrEqual(40 * 60);
    expect(iv.durationSec).toBe(15 * 60 + intervalTotalSec(iv.intervals!));
    expect(buildRunPlan('long', 75).zone).toBe(2);
    expect(buildRunPlan('recovery', 20).zone).toBe(1);
  });
  it('deload turns quality into easy', () => {
    expect(deloadRunKind('tempo')).toBe('easy');
    expect(deloadRunKind('intervals')).toBe('easy');
    expect(deloadRunKind('long')).toBe('long');
  });
});

describe('run/walk for beginners', () => {
  it('only beginners with little continuous running', () => {
    expect(useRunWalk('beginner', 5)).toBe(true);
    expect(useRunWalk('beginner', 20)).toBe(false);
    expect(useRunWalk('intermediate', 5)).toBe(false);
  });
  it('starts from continuous minutes and fills the session', () => {
    expect(runWalkStart(0)).toBe(0);
    expect(RUN_WALK_STEPS[runWalkStart(3)]![0]).toBe(90);         // 3 min continuous -> 90 s runs
    expect(RUN_WALK_STEPS[runWalkStart(10)]![0]).toBeLessThanOrEqual(360);
    const p = runWalkPlan(2, 20);
    expect(p.kind).toBe('run_walk');
    expect(p.intervals!.workSec).toBe(90);
    expect(Math.abs(p.durationSec - 20 * 60)).toBeLessThan(p.intervals!.workSec + p.intervals!.restSec);
  });
  it('steps up on a good session, holds otherwise, tops out', () => {
    expect(nextRunWalkStep(2, 'right')).toBe(3);
    expect(nextRunWalkStep(2, 'too_easy')).toBe(3);
    expect(nextRunWalkStep(2, 'too_hard')).toBe(2);
    expect(nextRunWalkStep(2, 'pain')).toBe(2);
    expect(nextRunWalkStep(2, 'right', false)).toBe(2);
    expect(nextRunWalkStep(RUN_WALK_STEPS.length - 1, 'right')).toBe(RUN_WALK_STEPS.length - 1);
  });
  it('run share grows monotonically along the ladder', () => {
    const share = RUN_WALK_STEPS.map(([r, w]) => r / (r + w));
    for (let i = 1; i < share.length; i++) expect(share[i]).toBeGreaterThanOrEqual(share[i - 1]!);
  });
});

describe('intervals: time progression', () => {
  it('adds a rep until the max, then a longer bout with fewer reps and about the same or slightly more work', () => {
    let c: Cycle = { reps: 4, workSec: 120, restSec: 120 };
    const seen: Cycle[] = [c];
    for (let i = 0; i < 12; i++) { c = nextIntervals(c, RUN_INTERVAL_LIMITS); seen.push(c); }
    expect(seen[1]!.reps).toBe(5);
    expect(seen[4]!.reps).toBe(8);
    expect(seen[5]).toEqual({ reps: 7, workSec: 150, restSec: 150 });   // ceil(960 / 150) = 7: hard time 960 -> 1050 s
  });
  it('each step raises total hard time by a small amount only', () => {
    let c: Cycle = { reps: 4, workSec: 60, restSec: 60 };
    for (let i = 0; i < 40; i++) {
      const n = nextIntervals(c, RUN_INTERVAL_LIMITS);
      if (n !== c) {
        const before = c.reps * c.workSec, after = n.reps * n.workSec;
        expect(after).toBeLessThanOrEqual(before * 1.25 + 1);
        expect(n.workSec).toBeLessThanOrEqual(RUN_INTERVAL_LIMITS.maxWorkSec);
        expect(n.reps).toBeLessThanOrEqual(RUN_INTERVAL_LIMITS.maxReps);
      }
      c = n;
    }
    expect(nextIntervals({ reps: 8, workSec: 240, restSec: 240 }, RUN_INTERVAL_LIMITS)).toEqual({ reps: 8, workSec: 240, restSec: 240 });
  });
  it('rope intervals use a shorter rest ratio', () => {
    const c = nextIntervals({ reps: 10, workSec: 30, restSec: 15 }, ROPE_LIMITS);
    expect(c.workSec).toBe(45);
    expect(c.restSec).toBeLessThan(c.workSec);
  });
  it('fitCycle never exceeds the time', () => {
    for (const m of [20, 25, 30, 40, 60]) {
      const c = fitCycle(m, RUN_INTERVAL_LIMITS);
      expect(c.reps).toBeGreaterThanOrEqual(RUN_INTERVAL_LIMITS.minReps);
      if (m >= 40) expect(15 * 60 + intervalTotalSec(c)).toBeLessThanOrEqual(m * 60);
    }
  });
  it('tempo block grows by 2 min, bounded by 30 and the 20% share', () => {
    expect(nextTempoMin(10, 100)).toBe(12);
    expect(nextTempoMin(29, 400)).toBe(30);
    expect(nextTempoMin(30, 400)).toBe(30);
    expect(nextTempoMin(18, 60)).toBe(12);
  });
});

describe('weekly run progression', () => {
  const planned = { kind: 'easy' as const, durationSec: 1800, zone: 2 as const, paceSecPerKm: [350, 400] as [number, number] };
  const res = (o: Partial<RunResult> = {}): RunResult => ({ at: 0, planned, distanceM: 5000, durationSec: 1800, avgPaceSecPerKm: 370, feel: 'right', ...o });
  const week = (results: RunResult[], planned = 3) => progressRunWeek({ lastLoadingMin: 100, plannedRuns: planned, results, cap: 400 });

  it('everything done in zone with feel right raises the target 10%', () => {
    expect(week([res(), res(), res()])).toEqual({ nextWeeklyMin: 110, code: 'run_up', reason: 'all_done_right' });
    expect(week([res(), res({ feel: undefined }), res({ feel: 'too_easy' })]).code).toBe('run_up');
  });
  it('a missed run holds', () => {
    expect(week([res(), res()])).toEqual({ nextWeeklyMin: 100, code: 'run_hold', reason: 'missed_run' });
  });
  it('too hard holds', () => {
    expect(week([res(), res({ feel: 'too_hard' }), res()]).reason).toBe('too_hard');
  });
  it('out of zone holds (too fast or cut short)', () => {
    expect(week([res(), res({ avgPaceSecPerKm: 280 }), res()]).reason).toBe('out_of_zone');
    expect(week([res(), res({ durationSec: 1000 }), res()]).reason).toBe('out_of_zone');
    expect(week([res({ planned: undefined, avgPaceSecPerKm: 280 }), res(), res()]).code).toBe('run_up');
  });
  it('pain holds and reports pain', () => {
    expect(week([res(), res({ feel: 'pain' }), res()])).toMatchObject({ code: 'pain', nextWeeklyMin: 100 });
  });
  it('at the cap there is nothing to raise', () => {
    expect(progressRunWeek({ lastLoadingMin: 100, plannedRuns: 1, results: [res()], cap: 100 }).code).toBe('run_hold');
  });
});

describe('placement', () => {
  it('finds a free day away from heavy legs', () => {
    expect(findRunDay([1, 3, 5], [2])).toBe(5);
    expect(findRunDay([1, 3], [2])).toBeUndefined();
    expect(findRunDay([6, 3], [0])).toBe(3);
  });
  it('hard runs on bad days become easy; easy runs stay', () => {
    expect(placeRunKind('tempo', 3, [2])).toEqual({ kind: 'easy', downgraded: true });
    expect(placeRunKind('tempo', 5, [2])).toEqual({ kind: 'tempo', downgraded: false });
    expect(placeRunKind('easy', 2, [2])).toEqual({ kind: 'easy', downgraded: false });
    expect(placeRunKind('long', 1, [2]).downgraded).toBe(true);
    expect(placeRunKind('run_walk', 2, [2]).downgraded).toBe(false);
  });
});

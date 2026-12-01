// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import type { Archetype, Level, MuscleGroup } from '../types';
import {
  GOAL_PROFILES, MUSCLE_GROUPS, PATTERN_GROUPS, groupLandmarks, intensityBand, levelFromHold, levelFromLadder,
  levelFromReps, levelFromRelativeLoad, nextBlockStart, patternLandmarks, pctOfOneRm, repRange, restSeconds,
  setsForWeek, targetRir, underMv, weeklySetCaps, weeklySetTargets,
} from './goals';

const ARCHETYPES = Object.keys(GOAL_PROFILES) as Archetype[];
const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced'];

describe('goal profiles match the spec table', () => {
  it.each([
    ['strength', [3, 6], [6, 10], 180, 90, 14],
    ['hypertrophy', [6, 10], [10, 15], 120, 75, 20],
    ['general', [8, 12], [10, 15], 90, 60, 12],
    ['endurance', [6, 10], [10, 15], 90, 60, 8],
    ['hybrid', [5, 8], [8, 15], 150, 75, 14],
  ] as const)('%s', (a, main, acc, restMain, restAcc, cap) => {
    expect(repRange(a, 'main', 'intermediate')).toEqual(main);
    expect(repRange(a, 'accessory', 'intermediate')).toEqual(acc);
    expect(restSeconds(a, 'main')).toBe(restMain);
    expect(restSeconds(a, 'accessory')).toBe(restAcc);
    expect(GOAL_PROFILES[a].weeklyCap).toBe(cap);
  });

  it('weekly starts and run counts', () => {
    expect(GOAL_PROFILES.strength.weeklyStart).toEqual({ beginner: 6, intermediate: 10 });
    expect(GOAL_PROFILES.hypertrophy.weeklyStart).toEqual({ beginner: 8, intermediate: 12 });
    expect(GOAL_PROFILES.endurance.runsPerWeek).toEqual([3, 5]);
    expect(GOAL_PROFILES.hybrid.runsPerWeek).toEqual([2, 3]);
    expect(GOAL_PROFILES.calisthenics.runsPerWeek).toEqual([0, 0]);
    expect(GOAL_PROFILES.calisthenics.skill.holdSec).toEqual([10, 20]);
  });

  it('RIR per role', () => {
    expect(targetRir('strength', 'main', 'intermediate')).toBe(2);
    expect(targetRir('general', 'main', 'intermediate')).toBe(3);
    expect(targetRir('hypertrophy', 'accessory', 'intermediate')).toBe(1);
    expect(targetRir('hybrid', 'main', 'beginner')).toBe(3);        // beginners stay one rep further from failure
    expect(targetRir('hybrid', 'main', 'intermediate', true)).toBe(3); // careful limit
  });
});

describe('ranges and bands for every archetype, role and level', () => {
  for (const a of ARCHETYPES) for (const l of LEVELS) {
    it(`${a}/${l}`, () => {
      for (const role of ['main', 'accessory', 'skill'] as const) {
        const [lo, hi] = repRange(a, role, l);
        expect(lo).toBeGreaterThanOrEqual(1);
        expect(hi).toBeGreaterThanOrEqual(lo);
        expect(hi).toBeLessThanOrEqual(20);
        const rir = targetRir(a, role, l);
        expect(rir).toBeGreaterThanOrEqual(0);
        expect(rir).toBeLessThanOrEqual(4);
        const band = intensityBand(a, role, l);
        expect(band.minPct).toBeGreaterThan(0.3);
        expect(band.maxPct).toBeLessThanOrEqual(0.95);
        expect(band.maxPct).toBeGreaterThanOrEqual(band.minPct);
      }
    });
  }

  it('beginners get higher main reps; advanced strength narrows', () => {
    expect(repRange('strength', 'main', 'beginner')).toEqual([5, 8]);
    expect(repRange('strength', 'main', 'advanced')).toEqual([3, 5]);
    expect(repRange('hypertrophy', 'accessory', 'beginner')).toEqual([10, 15]);
  });

  it('intensity falls as reps rise', () => {
    expect(pctOfOneRm(5, 2)).toBeGreaterThan(pctOfOneRm(10, 2));
    expect(intensityBand('strength', 'main', 'intermediate').maxPct).toBeGreaterThan(intensityBand('hypertrophy', 'main', 'intermediate').maxPct);
  });
});

describe('volume landmarks', () => {
  it('start between MV and cap for every group', () => {
    for (const a of ARCHETYPES) for (const l of LEVELS) for (const g of MUSCLE_GROUPS) {
      const m = groupLandmarks(a, l, g);
      expect(m.mv).toBeGreaterThanOrEqual(1);
      expect(m.mv).toBeLessThanOrEqual(m.start);
      expect(m.start).toBeLessThanOrEqual(m.cap);
      expect(m.cap).toBeLessThanOrEqual(GOAL_PROFILES[a].weeklyCap);
    }
  });

  it('beginner start never exceeds intermediate', () => {
    for (const a of ARCHETYPES) for (const g of MUSCLE_GROUPS) {
      expect(groupLandmarks(a, 'beginner', g).start).toBeLessThanOrEqual(groupLandmarks(a, 'intermediate', g).start);
    }
  });

  it('emphasis raises the start by 2 within the cap, max two groups', () => {
    const base = weeklySetTargets('hypertrophy', 'intermediate');
    const e = weeklySetTargets('hypertrophy', 'intermediate', ['chest', 'back', 'delts']);
    expect(e.chest).toBe(base.chest + 2);
    expect(e.back).toBe(base.back + 2);
    expect(e.delts).toBe(base.delts);          // third emphasis ignored
    const caps = weeklySetCaps('hypertrophy', 'intermediate', ['chest']);
    expect(caps.chest).toBeGreaterThanOrEqual(e.chest);
  });

  it('hypertrophy asks for more than endurance, per pattern too', () => {
    const h = patternLandmarks('hypertrophy', 'intermediate');
    const e = patternLandmarks('endurance', 'intermediate');
    expect(h.h_push.start).toBeGreaterThan(e.h_push.start);
    expect(h.mobility).toEqual({ mv: 0, start: 0, cap: 0 });
  });

  it('every trained muscle group is the primary of some pattern', () => {
    const covered = new Set<MuscleGroup>();
    Object.values(PATTERN_GROUPS).forEach((p) => p.primary.forEach((g) => covered.add(g)));
    MUSCLE_GROUPS.forEach((g) => expect(covered.has(g)).toBe(true));
  });

  it('weeks 1-3 grow by one set up to the cap; the deload is 0.6x of week 3 (0.75x beginners)', () => {
    expect([0, 1, 2].map((w) => setsForWeek(10, 14, w as 0 | 1 | 2, 'intermediate'))).toEqual([10, 11, 12]);
    expect(setsForWeek(10, 14, 3, 'intermediate')).toBe(7);
    expect(setsForWeek(8, 14, 3, 'beginner')).toBe(8);   // round(10 * 0.75)
    expect(setsForWeek(13, 14, 2, 'advanced')).toBe(14);
    expect(setsForWeek(2, 2, 3, 'intermediate')).toBeGreaterThanOrEqual(1);
  });

  it('next block starts at week-3 minus 2, unchanged after a reactive deload, never below the old start', () => {
    expect(nextBlockStart(10, 12, false)).toBe(10);
    expect(nextBlockStart(10, 14, false)).toBe(12);
    expect(nextBlockStart(10, 14, true)).toBe(10);
  });

  it('under MV for 2 weeks', () => {
    expect(underMv([5, 2, 2], 3)).toBe(true);
    expect(underMv([2, 5], 3)).toBe(false);
    expect(underMv([2], 3)).toBe(false);
  });
});

describe('level re-estimation', () => {
  it('8 strict pull-ups is intermediate', () => {
    expect(levelFromLadder(5, 9, 8)).toBe('intermediate');
    expect(levelFromLadder(5, 9, 3)).toBe('beginner');
    expect(levelFromLadder(7, 9, 6)).toBe('advanced');
    expect(levelFromLadder(0, 1, 30)).toBe('beginner');
  });
  it('relative load', () => {
    expect(levelFromRelativeLoad('squat', 0.8)).toBe('beginner');
    expect(levelFromRelativeLoad('squat', 1.2)).toBe('intermediate');
    expect(levelFromRelativeLoad('squat', 2)).toBe('advanced');
    expect(levelFromRelativeLoad('core', 5)).toBe('beginner');
  });
  it('reps and holds', () => {
    expect(levelFromReps('pull-up', 8)).toBe('intermediate');
    expect(levelFromReps('pull-up', 3)).toBe('beginner');
    expect(levelFromReps('unknown', 99)).toBe('beginner');
    expect(levelFromHold('plank', 60)).toBe('intermediate');
    expect(levelFromHold('plank', 20)).toBe('beginner');
  });
});

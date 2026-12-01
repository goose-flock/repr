// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The measuring helpers of properties.ts on their own, with small hand-made inputs.
import { describe, expect, it } from 'vitest';
import { ATHLETES } from './athletes';
import { fakeWorld } from './fake-engine';
import { excludedPatterns, explanationProblems, overreachDays, performanceScore, traceDigest } from './properties';
import { traceFor } from './traces';
import { runSimulation } from './simulator';
import type { Explanation, Performance } from '../types';

const world = fakeWorld();
const ex = (text: string, params: Explanation['params'] = {}): Explanation => ({ code: 'load_up', params, text });

describe('explanationProblems', () => {
  it('accepts one short sentence whose numbers are in the params', () => {
    expect(explanationProblems(ex('You hit 12 reps, so squat goes to 77.5 kg.', { reps: 12, kg: 77.5 }))).toEqual([]);
  });
  it('rejects more than one sentence, long text, foreign numbers and empty text', () => {
    expect(explanationProblems(ex('Good. Very good.'))).toContain('not exactly one sentence');
    expect(explanationProblems(ex('x'.repeat(140) + '.'))[0]).toMatch(/141 characters/);
    expect(explanationProblems(ex('Squat goes to 80 kg.', { kg: 77.5 }))[0]).toMatch(/number 80/);
    expect(explanationProblems(ex(''))).toEqual(['empty text']);
  });
  it('requires the new target to be stated when asked', () => {
    expect(explanationProblems(ex('It goes up.'), [100, 102.5], [102.5])).toEqual(['text does not state 102.5']);
    expect(explanationProblems(ex('It goes up to 102.5 kg.'), [100, 102.5], [102.5])).toEqual([]);
  });
});

describe('measurements', () => {
  const perf = (p: Partial<Performance['planned']>, sets: Performance['sets']): Performance => ({
    sessionId: 's', at: 0, moveId: 'm', planned: { moveId: 'm', role: 'main', sets: sets.length, rir: 2, restSec: 60, ...p }, sets,
  });
  it('scores load moves by e1RM, ladders by rung x 100 + reps, holds by seconds', () => {
    expect(performanceScore(perf({}, [{ reps: 5, loadKg: 100 }, { reps: 3, loadKg: 100 }]), world)).toBeCloseTo(100 * (1 + 5 / 30), 6);
    expect(performanceScore(perf({ ladder: { id: 'pull-to-muscle-up', stepKey: 'pull-up' } }, [{ reps: 8 }, { reps: 7 }]), world)).toBe(608); // pull-up is the 7th rung (index 6) since the ring pull-up joined the coach ladder
    expect(performanceScore(perf({ holdSec: 30 }, [{ holdSec: 25 }, { holdSec: 30 }]), world)).toBe(30);
    expect(performanceScore(perf({}, []), world)).toBeUndefined();
  });

  it('knows which patterns an athlete cannot train', () => {
    expect([...excludedPatterns(traceFor(world, 6, 1), world)].sort()).toEqual(['conditioning', 'lunge', 'squat']); // avoid knee, and no rope
    expect([...excludedPatterns(traceFor(world, 5, 1), world)].sort()).toEqual(['conditioning', 'lunge', 'v_pull']); // bands only: no rope, bar, rings, machine or dumbbells
    expect([...excludedPatterns(traceFor(world, 3, 1), world)]).toEqual([]);
  });

  it('finds overreach where two different signals meet inside a week, far more for the low-recovery athlete', () => {
    const count = (id: number) => [1, 2, 3, 4, 5].reduce((n, seed) => n + overreachDays(traceFor(world, id, seed)).length, 0);
    expect(count(8)).toBeGreaterThanOrEqual(8);
    expect(count(2) + count(3) + count(4)).toBeLessThanOrEqual(3);
    for (const d of overreachDays(traceFor(world, 8, 1))) expect(d).toBeGreaterThan(0);
  });

  it('the trace digest changes when anything the engine decided changes', () => {
    const a = runSimulation(ATHLETES[0]!, 1, world);
    const b = runSimulation(ATHLETES[0]!, 1, world);
    expect(traceDigest(a)).toBe(traceDigest(b));
    expect(traceDigest(a)).not.toBe(traceDigest(runSimulation(ATHLETES[0]!, 2, world)));
  });
});

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The nine properties of docs/COACH.md section 7, each over all 8 athletes x 20 seeds, against engineUnderTest().
import { describe, expect, it } from 'vitest';
import { ATHLETES } from './athletes';
import { engineUnderTest, SEEDS } from './engine-under-test';
import {
  checkAll, checkBalance, checkConstraints, checkDeload, checkDeterminism, checkExplanations, checkMonotone, checkRuns,
  checkSafeSteps, checkTimeBudget, formatViolations, reactiveDeloadDays, type PropertyResult,
} from './properties';
import { allTraces, traceFor } from './traces';
import { runSimulation, type SimTrace } from './simulator';

const world = engineUnderTest();
const traces = allTraces(world, SEEDS);

function expectClean(name: string, run: (t: SimTrace) => PropertyResult): void {
  const bad: string[] = [];
  let applied = 0;
  for (const t of traces) {
    const r = run(t);
    if (r.skipped) continue;
    applied++;
    if (r.violations.length) bad.push(`athlete ${t.athlete.id} seed ${t.seed}\n${formatViolations([r], 3)}`);
  }
  expect(applied, `${name} applied to no run`).toBeGreaterThan(0);
  expect(bad.slice(0, 5).join('\n\n'), `${bad.length} of ${applied} runs failed`).toBe('');
}

describe(`properties against ${world.name}`, () => {
  it('runs 8 athletes x 20 seeds of 12 weeks each', () => {
    expect(traces).toHaveLength(8 * 20);
    for (const t of traces) {
      expect(t.days).toHaveLength(84);
      expect(t.weeks).toHaveLength(12);
      expect(t.program.blocks.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('P1 monotone progress', () => {
    expectClean('P1', (t) => checkMonotone(t, world));
    // It must apply to most athletes, or the property is vacuous.
    const applied = traces.filter((t) => !checkMonotone(t, world).skipped);
    expect(applied.length).toBeGreaterThan(traces.length * 0.6);
    expect(new Set(applied.map((t) => t.athlete.id)).size).toBeGreaterThanOrEqual(6);
  });

  it('P2 deload after overreach, and the cohort expectations', () => {
    expectClean('P2', (t) => checkDeload(t, world));
    for (const t of traces.filter((x) => x.athlete.id === 8)) {
      expect(reactiveDeloadDays(t).length, `athlete 8 seed ${t.seed} needs a reactive deload`).toBeGreaterThanOrEqual(1);
    }
    for (const id of [1, 2, 3, 4]) {
      const runs = traces.filter((x) => x.athlete.id === id);
      const quiet = runs.filter((t) => reactiveDeloadDays(t).length === 0).length;
      expect(quiet / runs.length, `athlete ${id} should rarely need a reactive deload`).toBeGreaterThanOrEqual(0.5);
    }
  });

  it('P3 safe steps', () => expectClean('P3', (t) => checkSafeSteps(t, world)));
  it('P4 time budget', () => expectClean('P4', (t) => checkTimeBudget(t, world)));
  it('P5 balance', () => expectClean('P5', (t) => checkBalance(t, world)));
  it('P6 run placement and volume', () => {
    expectClean('P6', (t) => checkRuns(t, world));
    const withRuns = traces.filter((t) => !checkRuns(t, world).skipped);
    expect(new Set(withRuns.map((t) => t.athlete.id))).toEqual(new Set([1, 5, 6]));
  });
  it('P7 constraints hold', () => expectClean('P7', (t) => checkConstraints(t, world)));
  it('P8 every adaptation has a matching explanation', () => {
    expectClean('P8', (t) => checkExplanations(t, world));
    expect(traces.reduce((n, t) => n + t.days.reduce((m, d) => m + d.adaptations.length, 0), 0)).toBeGreaterThan(500);
  });

  it('P9 determinism: the same inputs and seed give the same program, plans and adaptations', () => {
    // A fresh engine instance, and a run that happens after other athletes, must reproduce the first run exactly.
    const fresh = engineUnderTest();
    for (const id of [1, 3, 5, 7, 8]) {
      const a = traceFor(world, id, 3);
      runSimulation(ATHLETES.find((x) => x.id === 2)!, 99, fresh);
      const b = runSimulation(ATHLETES.find((x) => x.id === id)!, 3, fresh);
      const r = checkDeterminism(a, b);
      expect(formatViolations([r]), `athlete ${id}`).toBe('');
    }
    const other = runSimulation(ATHLETES[0]!, 4, world);
    expect(checkDeterminism(traceFor(world, 1, 3), other).violations).toHaveLength(1);
  });

  it('the hybrid athlete gets hinge and row work the current routine lacks', () => {
    for (const t of traces.filter((x) => x.athlete.id === 1)) {
      const patterns = new Set<string>();
      for (const h of t.history) patterns.add(world.moves(h.moveId)?.pattern ?? '?');
      expect(patterns.has('hinge'), `seed ${t.seed}: no hinge work`).toBe(true);
      expect(patterns.has('h_pull'), `seed ${t.seed}: no row work`).toBe(true);
      expect(patterns.has('v_push') && patterns.has('v_pull') && patterns.has('squat') && patterns.has('core')).toBe(true);
    }
  });

  it('the hybrid athlete trains with the equipment they have: rings, bar, rope', () => {
    const t = traceFor(world, 1, 1);
    const used = new Set<string>();
    for (const h of t.history) for (const e of world.moves(h.moveId)?.equipment ?? []) used.add(e);
    expect([...used].every((e) => ['none', 'pullup_bar', 'rings', 'jump_rope'].includes(e))).toBe(true);
  });

  it('exercises the guided-workout path (generateSession) too', () => {
    const gen = traces.reduce((n, t) => n + t.days.filter((d) => d.generated).length, 0);
    expect(gen).toBeGreaterThan(10);
  });

  it('everything together has no violation anywhere', () => {
    const lines: string[] = [];
    for (const t of traces) {
      const rs = checkAll(t, world);
      const msg = formatViolations(rs, 2);
      if (msg) lines.push(`athlete ${t.athlete.id} seed ${t.seed}\n${msg}`);
    }
    expect(lines.slice(0, 5).join('\n\n')).toBe('');
  });
});

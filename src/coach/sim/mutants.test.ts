// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Proof that the properties can fail: each mutant is the fake engine with exactly one deliberate fault, and the
// property that guards against that fault must report it. If a mutant slips through, the property is too weak.
import { describe, expect, it } from 'vitest';
import { ATHLETES } from './athletes';
import { fakeWorld, type FakeOptions } from './fake-engine';
import {
  checkBalance, checkConstraints, checkDeload, checkDeterminism, checkExplanations, checkMonotone, checkRuns,
  checkSafeSteps, checkTimeBudget, type PropertyResult,
} from './properties';
import { runSimulation, type SimTrace } from './simulator';
import type { SimWorld } from './api';

type Check = (t: SimTrace, w: SimWorld) => PropertyResult;
const SEEDS = [1, 2, 3, 4];

function violationsFor(opts: FakeOptions, athleteIds: number[], check: Check): number {
  const world = fakeWorld(opts);
  let n = 0;
  for (const id of athleteIds) {
    for (const seed of SEEDS) {
      const t = runSimulation(ATHLETES.find((a) => a.id === id)!, seed, world);
      n += check(t, world).violations.length;
    }
  }
  return n;
}

const cases: { name: string; opts: FakeOptions; athletes: number[]; check: Check; property: string }[] = [
  { name: 'loads jump 25% per step', opts: { unsafeLoadJump: true }, athletes: [3, 4], check: checkSafeSteps, property: 'P3' },
  { name: 'ignores the time budget', opts: { ignoreBudget: true }, athletes: [5, 7], check: checkTimeBudget, property: 'P4' },
  { name: 'never deloads reactively', opts: { noReactiveDeload: true }, athletes: [8], check: checkDeload, property: 'P2' },
  { name: 'leaves out rows', opts: { dropPull: true }, athletes: [3, 4], check: checkBalance, property: 'P5' },
  { name: 'puts the long run next to heavy legs', opts: { badRunPlacement: true }, athletes: [1, 5, 6], check: checkRuns, property: 'P6' },
  { name: 'raises run volume 35% a week', opts: { runJump: true }, athletes: [1, 5], check: checkRuns, property: 'P6' },
  { name: 'ignores the equipment list', opts: { ignoreEquipment: true }, athletes: [2, 5], check: checkConstraints, property: 'P7' },
  { name: 'ignores an avoid limit', opts: { ignoreAvoid: true }, athletes: [6], check: checkConstraints, property: 'P7' },
  { name: 'progresses a move after pain', opts: { progressOnPain: true, unsafeLoadJump: true }, athletes: [3, 4, 8], check: checkConstraints, property: 'P7' },
  { name: 'writes long explanations with wrong numbers', opts: { badExplanation: true }, athletes: [3], check: checkExplanations, property: 'P8' },
  { name: 'never progresses anything', opts: { stagnant: true }, athletes: [3, 4], check: checkMonotone, property: 'P1' },
];

describe('mutants are caught by the property that guards them', () => {
  for (const c of cases) {
    it(`${c.property} catches a coach that ${c.name}`, () => {
      expect(violationsFor(c.opts, c.athletes, c.check)).toBeGreaterThan(0);
    });
  }

  it('P9 catches a coach whose program depends on hidden state', () => {
    const world = fakeWorld({ nondeterministic: true });
    const a = runSimulation(ATHLETES[0]!, 1, world);
    const b = runSimulation(ATHLETES[0]!, 1, world);
    expect(checkDeterminism(a, b).violations).toHaveLength(1);
  });

  it('inputs are frozen, so a coach that mutates its arguments fails loudly', () => {
    const world = fakeWorld({ mutatesInput: true });
    expect(() => runSimulation(ATHLETES[0]!, 1, world)).toThrow(TypeError);
    // With freezing off the mutation would go unnoticed, which is why it is on by default.
    expect(() => runSimulation(ATHLETES[0]!, 1, world, { freezeInputs: false })).not.toThrow();
  });

  it('the honest fake passes every one of those checks on the same runs', () => {
    for (const c of cases) expect(violationsFor({}, c.athletes, c.check), c.property).toBe(0);
  }, 60_000);
});

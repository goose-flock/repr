// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// With "Shoulder: careful", no session of any archetype or week holds an overhead push. The 8 athletes
// x 20 seeds of the property suite, each with a careful shoulder added to their limits.
import { describe, expect, it } from 'vitest';
import { ATHLETES } from './athletes';
import type { AthleteProfile } from './athlete';
import { engineUnderTest, SEEDS } from './engine-under-test';
import { checkCarefulExclusions, formatViolations } from './properties';
import { runSimulation } from './simulator';

const world = engineUnderTest();
const withCarefulShoulder = (a: AthleteProfile): AthleteProfile => ({
  ...a,
  assessment: { ...a.assessment, limits: [...a.assessment.limits.filter((l) => l.area !== 'shoulder'), { area: 'shoulder', severity: 'careful' }] },
});

describe('P10 careful shoulder', () => {
  it('no overhead push in any program week or session, over 8 athletes x 20 seeds', () => {
    const bad: string[] = [];
    let checked = 0;
    for (const a of ATHLETES) {
      for (const seed of SEEDS) {
        const t = runSimulation(withCarefulShoulder(a), seed, world);
        const r = checkCarefulExclusions(t, world);
        expect(r.skipped).toBeUndefined();
        checked++;
        if (r.violations.length) bad.push(`athlete ${a.id} seed ${seed}\n${formatViolations([r], 2)}`);
      }
    }
    expect(checked).toBe(8 * 20);
    expect(bad.slice(0, 5).join('\n\n')).toBe('');
  }, 60_000); // 160 simulations: about 12 s, like the mutant suite

  it('the property is not vacuous: the same athletes without the limit do train overhead pushes', () => {
    const t = runSimulation(ATHLETES[0]!, 1, world);
    const asIfCareful = { ...t, athlete: withCarefulShoulder(t.athlete) };
    expect(checkCarefulExclusions(asIfCareful, world).violations.length).toBeGreaterThan(0);
  });

  it('does not apply to an athlete with no careful limit', () => {
    expect(checkCarefulExclusions(runSimulation(ATHLETES[1]!, 1, world), world).skipped).toBeDefined();
  });
});

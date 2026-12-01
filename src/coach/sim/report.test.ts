// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Prints the per-athlete curves for a reviewer. Run: COACH_REPORT=1 npx vitest run src/coach/sim/report.test.ts
// (COACH_SEED=n picks the seed, default 1). Without COACH_REPORT it only checks the report is well formed.
import { describe, expect, it } from 'vitest';
import { ATHLETES } from './athletes';
import { engineUnderTest } from './engine-under-test';
import { formatReport, reportAll } from './report';
import { traceFor } from './traces';

const world = engineUnderTest();
const seed = Number(process.env.COACH_SEED ?? 1);

describe('report', () => {
  it('shows 12 weeks of scores, sets, runs and fatigue for each athlete', () => {
    const traces = ATHLETES.map((a) => traceFor(world, a.id, seed));
    const text = reportAll(traces, world);
    if (process.env.COACH_REPORT) process.stdout.write(`\n${text}\n`);
    for (const a of ATHLETES) expect(text).toContain(`Athlete ${a.id}: ${a.name}`);
    const one = formatReport(traces[0]!, world);
    expect(one).toMatch(/week\s+1\s+2\s+3/);
    expect(one).toMatch(/run min plan/);
    expect(one).toMatch(/fatigue index/);
    expect(one).toMatch(/P1ok/);
    expect(one.split('\n').filter((l) => /^ {4}(ladder:|ring-|pull|vertical|squat|row|hinge|plank|floor|dip|back|bench)/.test(l)).length).toBeGreaterThan(2);
  });
});

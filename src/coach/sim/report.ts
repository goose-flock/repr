// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// A readable view of a simulation: the 12 weeks of an athlete as curves, not only pass/fail. Used by report.test.ts
// (run it with COACH_REPORT=1 to print) and handy in a debugger.
import { MUSCLES, isRun, type SimWorld } from './api';
import { checkAll, reactiveDeloadDays, weeklyBestScores, type PropertyResult } from './properties';
import type { SimTrace } from './simulator';

const pad = (x: string | number, n: number) => String(x).padStart(n);

function scoreLabel(trace: SimTrace, moveId: string, score: number): string {
  const ladder = trace.history.some((p) => p.moveId === moveId && p.planned.ladder);
  return ladder ? `r${Math.floor(score / 100)}x${Math.round(score % 100)}` : score.toFixed(0);
}

export function formatReport(trace: SimTrace, world: SimWorld, results: PropertyResult[] = checkAll(trace, world)): string {
  const a = trace.athlete;
  const lines: string[] = [];
  const verdict = results.map((r) => (r.skipped ? `P${r.id}-` : r.violations.length ? `P${r.id}:FAIL(${r.violations.length})` : `P${r.id}ok`)).join(' ');
  lines.push(`=== Athlete ${a.id}: ${a.name}  seed ${trace.seed}  [${world.name}]`);
  lines.push(`    sessions done ${trace.doneSessions}/${trace.plannedSessions}, pain events ${trace.pains.length}, reactive deloads ${reactiveDeloadDays(trace).length}`);
  lines.push(`    ${verdict}`);
  const weeks = trace.weeks.length;
  lines.push(`    week           ${Array.from({ length: weeks }, (_, w) => pad(w + 1, 6)).join('')}`);

  const series = weeklyBestScores(trace, world);
  for (const [moveId, arr] of series) {
    const cells = Array.from({ length: weeks }, (_, w) => (arr[w] === undefined || Number.isNaN(arr[w]!) ? pad('.', 6) : pad(scoreLabel(trace, moveId, arr[w]!), 6)));
    lines.push(`    ${moveId.slice(0, 14).padEnd(14)} ${cells.join('')}`);
  }
  for (const g of MUSCLES) {
    const row = trace.weeks.map((w) => w.setsDone[g]);
    if (row.every((x) => x === 0)) continue;
    lines.push(`    sets ${g.padEnd(9)} ${row.map((x) => pad(Math.round(x * 10) / 10, 6)).join('')}`);
  }
  const planned = Array(weeks).fill(0) as number[];
  for (const d of trace.days) if (d.plan && isRun(d.plan) && d.plan.kind !== 'recovery') planned[d.week]! += d.plan.durationSec / 60;
  if (planned.some((x) => x > 0)) {
    lines.push(`    run min plan   ${planned.map((x) => pad(Math.round(x), 6)).join('')}`);
    lines.push(`    run min done   ${trace.weeks.map((w) => pad(Math.round(w.runMinDone), 6)).join('')}`);
  }
  lines.push(`    fatigue index  ${trace.weeks.map((w) => pad(w.fatigueIndex.toFixed(2), 6)).join('')}`);
  const dl = reactiveDeloadDays(trace);
  if (dl.length) lines.push(`    reactive deload starts on days ${dl.join(', ')} (week ${dl.map((d) => Math.floor(d / 7) + 1).join(', ')})`);
  for (const r of results) for (const v of r.violations.slice(0, 3)) lines.push(`    ! P${r.id} ${v.message}`);
  return lines.join('\n');
}

export function reportAll(traces: SimTrace[], world: SimWorld): string {
  return traces.map((t) => formatReport(t, world)).join('\n\n');
}

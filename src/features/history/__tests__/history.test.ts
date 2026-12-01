// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest';
import {
  addDays, fmt, groupByWeek, ladderRungs, lighterWeeks, niceAxis, niceStep, scaleX, scaleY, signed,
  toDisplayWeight, weekStart, weeklySeries, weekDays, type HistorySession,
} from '../logic';
import { buildChart, CHART, trendKinds, bestSet, samplesFor, type Sample } from '../exerciseStats';
import type { Session } from '../../../data/repo/session';

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
// 2026-11-06 is a Friday; its week starts Monday 2026-11-02.
const NOW = at(2026, 11, 6);

describe('weeks', () => {
  it('starts on Monday, including from Sunday', () => {
    expect(weekStart(at(2026, 11, 6))).toBe(at(2026, 11, 2, 0));
    expect(weekStart(at(2026, 11, 8, 23))).toBe(at(2026, 11, 2, 0));
    expect(weekStart(at(2026, 11, 9, 0))).toBe(at(2026, 11, 9, 0));
  });

  const s = (id: string, t: number, source = 'app'): HistorySession => ({ id, name: id, startedAt: t, prCount: 0, setCount: 5, source });

  it('groups newest week first and labels them', () => {
    const g = groupByWeek([s('a', at(2026, 10, 20)), s('b', at(2026, 11, 3)), s('c', at(2026, 10, 28))], NOW);
    expect(g.map((x) => x.label)).toEqual(['This week', 'Last week', 'Week of 19 Oct']);
    expect(g[0].sessions.map((x) => x.id)).toEqual(['b']);
  });

  it('draws eggs: done, today ringed, rest hollow, other app in its colour', () => {
    const days = weekDays(weekStart(NOW), [s('a', at(2026, 11, 2)), s('r', at(2026, 11, 4), 'runr')], NOW);
    expect(days.map((d) => d.state)).toEqual(['done', 'planned', 'done', 'planned', 'now', 'planned', 'planned']);
    expect(days[0].app).toBeUndefined();
    expect(days[2].app).toBe('runr');
  });

  it('own session wins over an imported run on the same day', () => {
    const days = weekDays(weekStart(NOW), [s('r', at(2026, 11, 2), 'runr'), s('a', at(2026, 11, 2, 18))], NOW);
    expect(days[0].app).toBeUndefined();
  });

  it('today is not ringed when it is already done', () => {
    const days = weekDays(weekStart(NOW), [s('a', NOW)], NOW);
    expect(days[4].state).toBe('done');
  });
});

describe('weekly series', () => {
  it('returns exactly N weeks, oldest first, null for gaps', () => {
    const w = weeklySeries([{ t: at(2026, 11, 3), value: 100 }, { t: at(2026, 10, 14), value: 90 }], 8, NOW, 'max');
    expect(w).toHaveLength(8);
    expect(w[7].weekStart).toBe(weekStart(NOW));
    expect(w[7].value).toBe(100);
    expect(w[4].value).toBe(90);
    expect(w[0].value).toBeNull();
    expect(addDays(w[0].weekStart, 49)).toBe(w[7].weekStart);
  });
  it('max vs sum in the same week; ignores samples outside the window', () => {
    const t = at(2026, 11, 3);
    const mx = weeklySeries([{ t, value: 3 }, { t: t + 1000, value: 5 }, { t: at(2025, 1, 1), value: 99 }], 8, NOW, 'max');
    expect(mx[7].value).toBe(5);
    expect(mx.filter((x) => x.value !== null)).toHaveLength(1);
    expect(weeklySeries([{ t, value: 3 }, { t: t + 1000, value: 5 }], 8, NOW, 'sum')[7].value).toBe(8);
  });
  it('marks a week 5% under the earlier best as lighter', () => {
    expect(lighterWeeks([85, 87.5, 90, 80, 92.5, null, 95])).toEqual([false, false, false, true, false, false, false]);
    expect(lighterWeeks([100, 96])).toEqual([false, false]);
  });
});

describe('chart scale', () => {
  it('nice steps', () => {
    expect(niceStep(5.8)).toBe(10);
    expect(niceStep(0.7)).toBe(1);
    expect(niceStep(1.2)).toBe(2);
    expect(niceStep(3)).toBe(5);
    expect(niceStep(0)).toBe(1);
  });
  it('axis contains the data with real tick values and room around extremes', () => {
    const a = niceAxis([85, 87.5, 90, 80, 92.5, 95, 100, 102.5]);
    expect(a.lo).toBeLessThan(80);
    expect(a.hi).toBeGreaterThan(102.5);
    expect(a.ticks[0]).toBe(a.lo);
    expect(a.ticks[a.ticks.length - 1]).toBe(a.hi);
    for (let i = 1; i < a.ticks.length; i++) expect(a.ticks[i] - a.ticks[i - 1]).toBeCloseTo(a.step);
  });
  it('flat and single series still get a range; empty is safe', () => {
    const f = niceAxis([100, 100]);
    expect(f.hi).toBeGreaterThan(f.lo);
    expect(f.lo).toBeLessThan(100);
    expect(f.hi).toBeGreaterThan(100);
    expect(niceAxis([7]).hi).toBeGreaterThan(7);
    expect(niceAxis([]).ticks).toEqual([0, 1]);
  });
  const box = { left: 28, right: 312, top: 25, bottom: 172 };
  it('scaleY maps lo to the bottom, hi to the top, linearly, and clamps', () => {
    const axis = { lo: 75, hi: 105, step: 10, ticks: [75, 105] };
    expect(scaleY(75, axis, box)).toBe(172);
    expect(scaleY(105, axis, box)).toBe(25);
    expect(scaleY(90, axis, box)).toBe(98.5);
    expect(scaleY(500, axis, box)).toBe(25);
    expect(scaleY(0, axis, box)).toBe(172);
  });
  it('scaleX spreads slots evenly; one slot sits right', () => {
    expect(scaleX(0, 8, box)).toBe(28);
    expect(scaleX(7, 8, box)).toBe(312);
    expect(scaleX(1, 3, box)).toBe(170);
    expect(scaleX(0, 1, box)).toBe(312);
  });
  it('is monotonic: higher value, smaller y', () => {
    const axis = niceAxis([80, 102.5]);
    const ys = [80, 85, 90, 95, 100, 102.5].map((v) => scaleY(v, axis, box));
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeLessThan(ys[i - 1]);
  });
});

describe('formatting', () => {
  it('fmt/signed/lb', () => {
    expect(fmt(102.5)).toBe('102.5');
    expect(fmt(100)).toBe('100');
    expect(fmt(119.64)).toBe('119.6');
    expect(signed(17.5)).toBe('+17.5');
    expect(signed(-2.5)).toBe('-2.5');
    expect(signed(0)).toBe('0');
    expect(toDisplayWeight(100, 'lb')).toBeCloseTo(220.46, 1);
    expect(toDisplayWeight(100, 'kg')).toBe(100);
  });
});

describe('ladder', () => {
  it('puts harder on top and rings the current rung', () => {
    const r = ladderRungs([{ id: 'a', name: 'Pike' }, { id: 'b', name: 'Elevated' }, { id: 'c', name: 'Wall' }, { id: 'd', name: 'Deficit' }], 2);
    expect(r.map((x) => x.name)).toEqual(['Deficit', 'Wall', 'Elevated', 'Pike']);
    expect(r.map((x) => x.state)).toEqual(['fut', 'now', 'done', 'done']);
    expect(r[0].number).toBe(4);
  });
});

function sess(id: string, t: number, sets: { w: number; r: number }[], ex = 'squat'): Session {
  return {
    id, name: id, startedAt: t, completedAt: t + 3600_000, source: 'app', prs: [],
    exercises: [{
      id: `${id}x`, sessionId: id, blockPosition: 0, blockType: 'straight', position: 0, exerciseId: ex,
      exerciseName: 'Squat', measurementType: 'weight_and_reps',
      sets: sets.map((s, i) => ({ id: `${id}s${i}`, sessionExerciseId: `${id}x`, position: i, kind: 'work' as const, assumed: false, weightKg: s.w, reps: s.r, completedAt: t + 1000 * i })),
    }],
  };
}

describe('exercise stats', () => {
  const u = { weight: 'kg' as const, distance: 'km' as const };
  const sessions = [
    sess('a', at(2026, 10, 14), [{ w: 90, r: 5 }]),
    sess('b', at(2026, 11, 3), [{ w: 100, r: 5 }, { w: 102.5, r: 5 }]),
    sess('c', at(2026, 11, 4), [{ w: 50, r: 5 }], 'other'),
  ];
  const { samples, mt } = samplesFor(sessions, 'squat');

  it('collects only this exercise, oldest first', () => {
    expect(samples).toHaveLength(3);
    expect(mt).toBe('weight_and_reps');
    expect(samples[0].t).toBeLessThan(samples[2].t);
  });
  it('offers e1RM and volume for loaded lifts', () => {
    expect(trendKinds(mt!, samples)).toEqual(['e1rm', 'volume']);
  });
  it('best set is the highest e1RM', () => {
    const b = bestSet(mt!, samples, u)!;
    expect(b.value).toBe('102.5');
    expect(b.unit).toBe('kg');
    expect(b.times).toBe('5');
    expect(b.caption).toBe('e1RM 119.6 kg · 3 Nov');
  });
  it('chart points land on the scale and use real values', () => {
    const c = buildChart(mt!, samples, 'e1rm', u, NOW);
    expect(c.slots).toHaveLength(8);
    expect(c.slots[7].value).toBeCloseTo(119.58, 1);
    expect(c.slots[7].y!).toBeGreaterThanOrEqual(CHART.box.top);
    expect(c.slots[4].value).toBeCloseTo(105, 1);
    expect(c.slots[0].y).toBeNull();
    expect(c.peak).toBe(7);
    expect(c.yTicks[0].y).toBe(CHART.box.bottom);
    expect(c.empty).toBe(false);
  });
  it('volume sums the week', () => {
    const c = buildChart(mt!, samples, 'volume', u, NOW);
    expect(c.slots[7].value).toBe(100 * 5 + 102.5 * 5);
  });
  it('lb converts the axis values', () => {
    const c = buildChart(mt!, samples, 'e1rm', { weight: 'lb', distance: 'km' }, NOW);
    expect(c.unit).toBe('lb');
    expect(c.slots[7].value).toBeCloseTo(119.58 / 0.45359237, 1);
  });
  it('no data is empty, not a crash', () => {
    const c = buildChart('weight_and_reps', [] as Sample[], 'e1rm', u, NOW);
    expect(c.empty).toBe(true);
    expect(c.peak).toBe(-1);
  });
});

describe('runs in history', () => {
  it('draws a reported run in runr\'s accent in its own week, with no session that week', async () => {
    const { runRows } = await import('../logic');
    const rows = runRows([{ at: at(2026, 11, 2), durationSec: 720, distanceM: 1900, planned: { kind: 'easy' } }], (p) => (p ? 'Easy run' : 'Run'));
    expect(rows[0]).toMatchObject({ name: 'Easy run', source: 'runr', run: { distanceM: 1900 } });
    const weeks = groupByWeek(rows, NOW);
    expect(weeks).toHaveLength(1);
    expect(weeks[0].label).toBe('This week');
    expect(weeks[0].days[0]).toEqual({ label: 'M', state: 'done', app: 'runr' });
  });
});

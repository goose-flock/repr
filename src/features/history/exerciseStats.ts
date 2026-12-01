// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pure: turn loaded sessions into what Exercise detail shows. */
import { setMetrics, type PrType } from '../../data/repo/pr';
import type { MeasurementType } from '../../data/repo/exercise';
import type { Session, SessionSet } from '../../data/repo/session';
import { formatClock } from '@goose/ui-native/logic';
import {
  fmt,
  lighterWeeks,
  niceAxis,
  scaleX,
  scaleY,
  shortDate,
  toDisplayWeight,
  weekTickLabels,
  weeklySeries,
  type Axis,
  type PlotBox,
} from './logic';

export interface Units {
  weight: 'kg' | 'lb';
  distance: 'km' | 'mi';
}

export const WEEKS = 8;
const M_PER_MI = 1609.344;

export interface Sample {
  t: number;
  sessionId: string;
  set: SessionSet;
}

/** Completed work sets of one exercise, oldest first. */
export function samplesFor(sessions: readonly Session[], exerciseId: string): { samples: Sample[]; mt: MeasurementType | null } {
  const samples: Sample[] = [];
  let mt: MeasurementType | null = null;
  for (const s of sessions) {
    if (s.completedAt === undefined) continue;
    for (const x of s.exercises) {
      if (x.exerciseId !== exerciseId) continue;
      mt = x.measurementType;
      for (const set of x.sets) {
        if (set.kind === 'work' && set.completedAt !== undefined) samples.push({ t: s.startedAt, sessionId: s.id, set });
      }
    }
  }
  samples.sort((a, b) => a.t - b.t);
  return { samples, mt };
}

const values = (mt: MeasurementType, set: SessionSet) =>
  setMetrics(mt, {
    reps: set.reps, weightKg: set.weightKg, addedLoadKg: set.addedLoadKg,
    durationSec: set.durationSec, distanceM: set.distanceM, rounds: set.rounds,
  });

const PRIMARY: PrType[] = ['e1rm', 'reps', 'duration', 'distance', 'rounds'];

/** Which metrics can be charted for this exercise: one main, plus volume when the data has it. */
export function trendKinds(mt: MeasurementType, samples: readonly Sample[]): PrType[] {
  const present = new Set<PrType>();
  for (const s of samples) for (const m of values(mt, s.set)) present.add(m.type);
  const main = PRIMARY.find((p) => present.has(p));
  const out: PrType[] = main ? [main] : [];
  if (present.has('volume')) out.push('volume');
  return out;
}

export function trendLabel(kind: PrType): string {
  switch (kind) {
    case 'e1rm': return 'e1RM';
    case 'volume': return 'Volume';
    case 'reps': return 'Reps';
    case 'duration': return 'Time';
    case 'distance': return 'Distance';
    default: return kind;
  }
}

/** A stored value to the number shown on the axis and its unit text. */
export function displayMetric(kind: PrType, v: number, u: Units): { value: number; unit: string } {
  switch (kind) {
    case 'e1rm':
    case 'weight':
    case 'volume':
      return { value: toDisplayWeight(v, u.weight), unit: u.weight };
    case 'distance':
      return u.distance === 'mi' ? { value: v / M_PER_MI, unit: 'mi' } : { value: v / 1000, unit: 'km' };
    case 'duration':
      return { value: v, unit: 's' };
    case 'reps':
      return { value: v, unit: 'reps' };
    default:
      return { value: v, unit: '' };
  }
}

export function formatMetric(kind: PrType, v: number, u: Units): string {
  if (kind === 'duration') return formatClock(v);
  const d = displayMetric(kind, v, u);
  return d.unit && kind !== 'reps' ? `${fmt(d.value)} ${d.unit}` : fmt(d.value);
}

export interface BestSet {
  /** Figure parts for the big number. */
  value: string;
  unit?: string;
  times?: string;
  /** Second line, e.g. "e1RM 119.6 kg · 5 Nov". */
  caption: string;
}

/** The set with the best main metric, as figure parts. */
export function bestSet(mt: MeasurementType, samples: readonly Sample[], u: Units): BestSet | null {
  const kinds = trendKinds(mt, samples);
  const main = kinds[0];
  if (!main) return null;
  let best: Sample | null = null;
  let bestV = -Infinity;
  for (const s of samples) {
    const m = values(mt, s.set).find((x) => x.type === main);
    if (m && m.value > bestV) {
      best = s;
      bestV = m.value;
    }
  }
  if (!best) return null;
  const set = best.set;
  const date = shortDate(best.t);
  const e1 = `${trendLabel(main)} ${formatMetric(main, bestV, u)}`;
  switch (mt) {
    case 'weight_and_reps':
      return { value: fmt(toDisplayWeight(set.weightKg ?? 0, u.weight)), unit: u.weight, times: String(set.reps ?? 0), caption: `${e1} · ${date}` };
    case 'bodyweight_reps': {
      const add = set.addedLoadKg ?? 0;
      return add > 0
        ? { value: `+${fmt(toDisplayWeight(add, u.weight))}`, unit: u.weight, times: String(set.reps ?? 0), caption: `${date}` }
        : { value: 'BW', times: String(set.reps ?? 0), caption: `${date}` };
    }
    case 'duration_only':
    case 'duration_and_weight':
      return { value: formatClock(set.durationSec ?? 0), caption: `${date}` };
    case 'distance_and_duration': {
      const d = displayMetric('distance', set.distanceM ?? 0, u);
      return { value: fmt(d.value), unit: d.unit, caption: `${set.durationSec ? formatClock(set.durationSec) + ' · ' : ''}${date}` };
    }
  }
}

export interface ChartData {
  kind: PrType;
  axis: Axis;
  box: PlotBox;
  width: number;
  height: number;
  /** One entry per week, oldest first. y/x are pixels; null y = no data that week. */
  slots: { x: number; y: number | null; value: number | null; label: string; lighter: boolean }[];
  /** Index of the highest point, drawn larger; -1 when empty. */
  peak: number;
  /** Axis tick text and y, real values. */
  yTicks: { y: number; text: string }[];
  unit: string;
  empty: boolean;
}

export const CHART = { width: 320, height: 206, box: { left: 28, right: 312, top: 25, bottom: 172 } satisfies PlotBox };

/** Chart numbers: weekly best (or weekly total for volume) over the last 8 weeks, to scale. */
export function buildChart(mt: MeasurementType, samples: readonly Sample[], kind: PrType, u: Units, now: number): ChartData {
  const pts: { t: number; value: number }[] = [];
  for (const s of samples) {
    const m = values(mt, s.set).find((x) => x.type === kind);
    if (m) pts.push({ t: s.t, value: displayMetric(kind, m.value, u).value });
  }
  const series = weeklySeries(pts, WEEKS, now, kind === 'volume' ? 'sum' : 'max');
  const nums = series.flatMap((w) => (w.value === null ? [] : [w.value]));
  const axis = niceAxis(nums);
  const light = lighterWeeks(series.map((w) => w.value));
  const labels = weekTickLabels(series.map((w) => w.weekStart));
  const slots = series.map((w, i) => ({
    x: scaleX(i, series.length, CHART.box),
    y: w.value === null ? null : scaleY(w.value, axis, CHART.box),
    value: w.value,
    label: labels[i],
    lighter: light[i],
  }));
  let peak = -1;
  nums.length && series.forEach((w, i) => { if (w.value !== null && (peak < 0 || w.value >= (series[peak].value ?? -Infinity))) peak = i; });
  const unit = displayMetric(kind, 0, u).unit;
  return {
    kind, axis, box: CHART.box, width: CHART.width, height: CHART.height, slots, peak,
    yTicks: axis.ticks.map((t) => ({ y: scaleY(t, axis, CHART.box), text: fmt(t) })),
    unit, empty: nums.length === 0,
  };
}

/** First minus last charted value: "8 weeks +17.5". Null if fewer than two points. */
export function change(chart: ChartData): number | null {
  const v = chart.slots.flatMap((s) => (s.value === null ? [] : [s.value]));
  return v.length < 2 ? null : v[v.length - 1] - v[0];
}

/** Sessions in the window that contain the exercise. */
export function sessionCount(samples: readonly Sample[], now: number, weeks = WEEKS): number {
  const cutoff = now - weeks * 7 * 86_400_000;
  return new Set(samples.filter((s) => s.t >= cutoff).map((s) => s.sessionId)).size;
}

/** Most recent set per exercise id, as "3 × 10 · 23 Sep" text parts, for ladder rungs. */
export function lastDone(sessions: readonly Session[], exerciseId: string): { sets: number; reps: number | null; t: number } | null {
  let out: { sets: number; reps: number | null; t: number } | null = null;
  for (const s of sessions) {
    for (const x of s.exercises) {
      if (x.exerciseId !== exerciseId) continue;
      const done = x.sets.filter((z) => z.kind === 'work' && z.completedAt !== undefined);
      if (done.length === 0) continue;
      if (!out || s.startedAt > out.t) {
        out = { sets: done.length, reps: done.every((z) => z.reps === done[0].reps) ? done[0].reps ?? null : Math.min(...done.map((z) => z.reps ?? 0)), t: s.startedAt };
      }
    }
  }
  return out;
}

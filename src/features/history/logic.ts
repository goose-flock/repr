// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pure logic behind History and Exercise detail. No react-native, no database. */
import type { AppId } from '@goose/tokens';
import type { EggState } from '@goose/ui-native/logic';

// ------------------------------------------------------------------ weeks

const DAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Local midnight of the Monday that starts the week containing `ts`. */
export function weekStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  const sinceMonday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - sinceMonday);
  return d.getTime();
}

/** Local midnight `n` days after a local midnight (DST safe). */
export function addDays(dayStart: number, n: number): number {
  const d = new Date(dayStart);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

export function dayStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** "5 Nov". */
export function shortDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Another app's work is shown in that app's colour. Only runr reports exist today. */
export function appForSource(source: string): AppId | undefined {
  return source === 'runr' ? 'runr' : undefined;
}

export interface HistorySession {
  id: string;
  name: string;
  startedAt: number;
  durationSec?: number;
  prCount: number;
  setCount: number;
  source: string;
  /** A reported run (kv `coach.runs`), not a session: no detail to open, shown in runr's accent. */
  run?: { distanceM: number };
}

export interface StripDay {
  label: string;
  state: EggState;
  app?: AppId;
}

export interface WeekGroup {
  weekStart: number;
  label: string;
  /** Newest first. */
  sessions: HistorySession[];
  days: StripDay[];
}

export function weekLabel(ws: number, now: number): string {
  const cur = weekStart(now);
  if (ws === cur) return 'This week';
  if (ws === addDays(cur, -7)) return 'Last week';
  return `Week of ${shortDate(ws)}`;
}

/** Seven eggs: done where a session happened, ringed for today if nothing is done yet, else hollow. */
export function weekDays(ws: number, sessions: readonly HistorySession[], now: number): StripDay[] {
  const today = dayStart(now);
  return DAY_LABELS.map((label, i) => {
    const d = addDays(ws, i);
    const mine = sessions.filter((s) => dayStart(s.startedAt) === d);
    if (mine.length > 0) {
      // Repr's own work wins; a day with only imported runs shows that app's colour.
      const own = mine.some((s) => !appForSource(s.source));
      return { label, state: 'done' as const, app: own ? undefined : appForSource(mine[0].source) };
    }
    return { label, state: d === today ? ('now' as const) : ('planned' as const) };
  });
}

/** Sessions grouped by week, newest week first. Weeks with no sessions are skipped. */
export function groupByWeek(sessions: readonly HistorySession[], now: number): WeekGroup[] {
  const map = new Map<number, HistorySession[]>();
  for (const s of [...sessions].sort((a, b) => b.startedAt - a.startedAt)) {
    const ws = weekStart(s.startedAt);
    const list = map.get(ws);
    if (list) list.push(s);
    else map.set(ws, [s]);
  }
  return [...map.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([ws, list]) => ({ weekStart: ws, label: weekLabel(ws, now), sessions: list, days: weekDays(ws, list, now) }));
}

/** A run the coach keeps (kv `coach.runs`) as a history row. Runs are drawn in runr's accent, wherever they were logged. */
export function runRows(runs: readonly { at: number; durationSec: number; distanceM?: number; planned?: { kind: string; modality?: string } }[], nameOf: (r: { kind: string; modality?: string } | undefined) => string): HistorySession[] {
  return runs.map((r) => ({
    id: `run:${r.at}`,
    name: nameOf(r.planned),
    startedAt: r.at,
    durationSec: r.durationSec,
    prCount: 0,
    setCount: 0,
    source: 'runr',
    run: { distanceM: r.distanceM ?? 0 },
  }));
}

// ------------------------------------------------------------------ trend

export interface TrendPoint {
  /** Monday of the week. */
  weekStart: number;
  value: number;
}

export type TrendAgg = 'max' | 'sum';

/**
 * Bucket timestamped values into the last `weeks` weeks ending with the week of `now`.
 * Returns exactly `weeks` entries, oldest first; a week with no data has value null.
 */
export function weeklySeries(
  samples: readonly { t: number; value: number }[],
  weeks: number,
  now: number,
  agg: TrendAgg,
): { weekStart: number; value: number | null }[] {
  const last = weekStart(now);
  const out = Array.from({ length: weeks }, (_, i) => ({ weekStart: addDays(last, -7 * (weeks - 1 - i)), value: null as number | null }));
  const index = new Map(out.map((w, i) => [w.weekStart, i]));
  for (const s of samples) {
    const i = index.get(weekStart(s.t));
    if (i === undefined || !Number.isFinite(s.value)) continue;
    const cur = out[i].value;
    out[i].value = cur === null ? s.value : agg === 'sum' ? cur + s.value : Math.max(cur, s.value);
  }
  return out;
}

/** A week at least 5% below the best earlier week reads as a lighter week, drawn hollow. */
export function lighterWeeks(values: readonly (number | null)[]): boolean[] {
  let best = 0;
  return values.map((v) => {
    if (v === null) return false;
    const light = best > 0 && v < best * 0.95;
    best = Math.max(best, v);
    return light;
  });
}

// ------------------------------------------------------------------ chart scale

export interface Axis {
  lo: number;
  hi: number;
  step: number;
  /** Labelled gridlines, lo..hi inclusive. */
  ticks: number[];
}

/** 1, 2, 5, 10 x 10^k: the smallest nice step that is >= raw. */
export function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nice * pow;
}

/**
 * A labelled axis that contains every value, with at most about four intervals.
 * It need not start at zero: a trend is read from the change, so lo is the step below the minimum.
 * A flat series still gets a real range around it.
 */
export function niceAxis(values: readonly number[], intervals = 3): Axis {
  const v = values.filter(Number.isFinite);
  if (v.length === 0) return { lo: 0, hi: 1, step: 1, ticks: [0, 1] };
  const min = Math.min(...v);
  const max = Math.max(...v);
  const span = max - min || Math.max(Math.abs(max) * 0.1, 1);
  const step = niceStep(span / intervals);
  let lo = Math.floor(min / step) * step;
  let hi = Math.ceil(max / step) * step;
  if (hi === lo) hi = lo + step;
  // Keep the extreme points off the frame.
  if (lo === min) lo -= step;
  if (hi === max) hi += step;
  const ticks: number[] = [];
  const n = Math.round((hi - lo) / step);
  for (let i = 0; i <= n; i++) ticks.push(round(lo + i * step));
  return { lo: round(lo), hi: round(hi), step, ticks };
}

function round(n: number): number {
  return Number(n.toFixed(6));
}

export interface PlotBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The scale: a value to a y pixel (higher value, smaller y). Clamped to the axis. */
export function scaleY(value: number, axis: Axis, box: PlotBox): number {
  const t = (Math.min(axis.hi, Math.max(axis.lo, value)) - axis.lo) / (axis.hi - axis.lo);
  return round2(box.bottom - t * (box.bottom - box.top));
}

/** Slot i of n to an x pixel, evenly spaced from left to right. A single slot sits at the right edge. */
export function scaleX(i: number, n: number, box: PlotBox): number {
  if (n <= 1) return box.right;
  return round2(box.left + (i * (box.right - box.left)) / (n - 1));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** "W1, 2, 3 ..." style slot labels: first is the date of that Monday, the rest short. */
export function weekTickLabels(weekStarts: readonly number[]): string[] {
  return weekStarts.map((ws, i) => (i === 0 ? shortDate(ws) : String(new Date(ws).getDate())));
}

// ------------------------------------------------------------------ units & text

export const KG_PER_LB = 0.45359237;

export function toDisplayWeight(kg: number, unit: 'kg' | 'lb'): number {
  return unit === 'lb' ? kg / KG_PER_LB : kg;
}

/** One decimal at most, trailing zero dropped: 102.5, 100, 119.6. */
export function fmt(n: number): string {
  return String(Number(n.toFixed(1)));
}

/** Signed delta: "+17.5", "-2.5", "0". */
export function signed(n: number): string {
  const r = Number(n.toFixed(1));
  return r > 0 ? `+${r}` : String(r);
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min`;
  return `${s} s`;
}

// ------------------------------------------------------------------ ladder

export type RungState = 'done' | 'now' | 'fut';

export interface Rung {
  exerciseId: string;
  name: string;
  state: RungState;
  /** 1-based, easiest = 1 (the design numbers the hardest highest). */
  number: number;
}

/** Harder on top. `position` is the index of the current exercise in `steps` (easiest first). */
export function ladderRungs(steps: readonly { id: string; name: string }[], position: number): Rung[] {
  return steps
    .map((s, i) => ({
      exerciseId: s.id,
      name: s.name,
      number: i + 1,
      state: (i < position ? 'done' : i === position ? 'now' : 'fut') as RungState,
    }))
    .reverse();
}

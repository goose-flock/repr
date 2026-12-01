// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Pure logic for the Plans editor and the exercise Picker. No react-native imports. */
import type { Block, BlockExercise, BlockType, Workout, WorkoutInput } from '../../data/repo/workout';
import type { Exercise, MeasurementType } from '../../data/repo/exercise';
import { formatClock, formatNumber } from '@goose/ui-native/logic';
import { blockHeaderText, type BlockSpec } from '../../ui/logic';

// ------------------------------------------------------------------ block types

export interface BlockChoice {
  type: BlockType;
  title: string;
  hint: string;
}

/** The plain list shown by "Add block". */
export const BLOCK_CHOICES: readonly BlockChoice[] = [
  { type: 'straight', title: 'Straight sets', hint: 'Sets of one exercise, rest between' },
  { type: 'superset', title: 'Superset', hint: 'Two or more exercises back to back, in rounds' },
  { type: 'circuit', title: 'Circuit', hint: 'A round of exercises, repeated' },
  { type: 'interval', title: 'Intervals', hint: 'Timed work and rest, repeated' },
  { type: 'continuous', title: 'Continuous', hint: 'Timed laps, one tap each' },
  { type: 'run', title: 'Run', hint: 'Done in Runr, reported back' },
];

export const blockTitle = (t: BlockType): string => BLOCK_CHOICES.find((c) => c.type === t)?.title ?? t;

// ------------------------------------------------------------------ draft

let keySeq = 0;
export const newKey = (): string => `k${++keySeq}`;

export type DraftExercise = BlockExercise & { key: string };
export type DraftBlock = Omit<Block, 'exercises'> & { key: string; exercises: DraftExercise[] };
export interface Draft {
  id?: string;
  name: string;
  notes?: string;
  blocks: DraftBlock[];
}

export const emptyDraft = (): Draft => ({ name: '', blocks: [] });

export function newBlock(type: BlockType): DraftBlock {
  const b: DraftBlock = { key: newKey(), type, exercises: [] };
  if (type === 'superset' || type === 'circuit') b.rounds = 3;
  if (type === 'interval') b.rounds = 8;
  if (type === 'continuous') {
    b.targetDurationSec = 20 * 60;
    b.rounds = 1;
  }
  if (type === 'run') b.targetDistanceM = 5000;
  return b;
}

/** Defaults for a freshly picked exercise, by what it measures and what block it lands in. */
export function newExercise(exerciseId: string, mt: MeasurementType | string, block: BlockType, restSec = 90): DraftExercise {
  const e: DraftExercise = { key: newKey(), exerciseId };
  if (block === 'interval') {
    e.workSec = 60;
    e.restAfterSec = 30;
    return e;
  }
  if (block === 'straight') e.sets = 3;
  else e.sets = 1;
  if (block === 'straight' || block === 'superset') e.restSec = restSec;
  switch (mt) {
    case 'duration_only':
    case 'duration_and_weight':
      e.durationSec = 60;
      break;
    case 'distance_and_duration':
      e.distanceM = 1000;
      e.sets = 1;
      break;
    default:
      e.repsMin = 8;
      e.repsMax = 8;
  }
  return e;
}

export function fromWorkout(w: Workout): Draft {
  return {
    id: w.id,
    name: w.name,
    notes: w.notes,
    blocks: w.blocks.map((b) => ({
      ...b,
      key: newKey(),
      exercises: b.exercises.map((e) => ({ ...e, key: newKey() })),
    })),
  };
}

/** Quiet default: a block with no exercises is dropped (run and continuous may stand alone). */
export function toWorkoutInput(d: Draft, restSec = 90): WorkoutInput {
  const blocks: Block[] = [];
  for (const b of d.blocks) {
    const standalone = b.type === 'run' || b.type === 'continuous';
    if (!b.exercises.length && !standalone) continue;
    const { key: _k, ...rest } = b;
    void _k;
    blocks.push({
      ...rest,
      exercises: b.exercises.map(({ key: _ek, ...e }) => {
        void _ek;
        if (e.repsMin !== undefined && (e.repsMax === undefined || e.repsMax < e.repsMin)) e.repsMax = e.repsMin;
        // an interval block's length is its rounds: keep the exercise's own count in step with it
        return { ...e, sets: Math.max(1, b.type === 'interval' ? (b.rounds ?? e.sets ?? 1) : (e.sets ?? 1)) };
      }),
    });
  }
  const input: WorkoutInput = { id: d.id, name: d.name.trim(), notes: d.notes, blocks };
  const est = estimateMinutes(input, restSec);
  if (est > 0) input.estMinutes = est;
  return input;
}

export function validateDraft(d: Draft): string | null {
  if (!d.name.trim()) return 'Name your workout';
  const anything = d.blocks.some((b) => b.exercises.length > 0 || b.type === 'run' || b.type === 'continuous');
  if (!anything) return 'Add an exercise';
  return null;
}

export function exerciseCount(d: { blocks: { exercises: unknown[] }[] }): number {
  return d.blocks.reduce((n, b) => n + b.exercises.length, 0);
}

/** Rough length, only to show "45 min" in the list. */
export function estimateMinutes(w: { blocks: Block[] }, defaultRestSec = 90): number {
  let sec = 0;
  for (const b of w.blocks) {
    if (b.type === 'run' || b.type === 'continuous') {
      sec += b.targetDurationSec ?? 0;
      if (b.exercises.length === 0) continue;
    }
    const rounds = b.type === 'straight' ? 1 : (b.rounds ?? 1);
    for (const e of b.exercises) {
      const sets = Math.max(1, e.sets ?? 1) * rounds;
      if (b.type === 'interval') sec += rounds * ((e.workSec ?? 0) + (e.restAfterSec ?? 0));
      else sec += sets * ((e.durationSec ?? 40) + (e.restSec ?? defaultRestSec));
    }
  }
  return Math.round(sec / 60);
}

// ------------------------------------------------------------------ reorder

/** Move item i up (-1) or down (+1); returns a new array, or the same one if it can't move. */
export function move<T>(arr: readonly T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir;
  if (i < 0 || i >= arr.length || j < 0 || j >= arr.length) return [...arr];
  const out = [...arr];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

// ------------------------------------------------------------------ fields

export type FieldKey = 'sets' | 'reps' | 'repsMax' | 'time' | 'distance' | 'load' | 'rest' | 'work' | 'restAfter';

/** Which target fields an exercise shows, by block type and what the exercise measures. */
export function fieldsFor(block: BlockType, mt: MeasurementType | string): FieldKey[] {
  if (block === 'interval') return ['work', 'restAfter'];
  const out: FieldKey[] = [];
  if (block === 'straight') out.push('sets');
  switch (mt) {
    case 'duration_only':
      out.push('time');
      break;
    case 'duration_and_weight':
      out.push('time', 'load');
      break;
    case 'distance_and_duration':
      out.push('distance', 'time');
      break;
    default:
      out.push('reps', 'repsMax', 'load');
  }
  if (block === 'straight' || block === 'superset') out.push('rest');
  return out;
}

/** Block-level fields. */
export type BlockFieldKey = 'rounds' | 'laps' | 'blockTime' | 'blockDistance';
export function blockFieldsFor(block: BlockType): BlockFieldKey[] {
  switch (block) {
    case 'superset':
    case 'circuit':
    case 'interval':
      return ['rounds'];
    case 'continuous':
      return ['laps', 'blockTime', 'blockDistance'];
    case 'run':
      return ['blockTime', 'blockDistance'];
    default:
      return [];
  }
}

// ------------------------------------------------------------------ units and parsing

export const LB_PER_KG = 2.2046226218;
const M_PER_MI = 1609.344;

const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;

export function kgToDisplay(kg: number | undefined, unit: 'kg' | 'lb'): number | undefined {
  if (kg === undefined) return undefined;
  return unit === 'lb' ? round(kg * LB_PER_KG, 1) : round(kg, 2);
}
export function displayToKg(v: number | undefined, unit: 'kg' | 'lb'): number | undefined {
  if (v === undefined) return undefined;
  return unit === 'lb' ? round(v / LB_PER_KG, 3) : round(v, 3);
}
export function mToDisplay(m: number | undefined, unit: 'km' | 'mi'): number | undefined {
  if (m === undefined) return undefined;
  return round(unit === 'mi' ? m / M_PER_MI : m / 1000, 2);
}
export function displayToM(v: number | undefined, unit: 'km' | 'mi'): number | undefined {
  if (v === undefined) return undefined;
  return Math.round(unit === 'mi' ? v * M_PER_MI : v * 1000);
}

/** "12", "12.5", "12,5" -> number; "", "abc", negatives -> undefined. */
export function parseNumber(text: string): number | undefined {
  const t = text.trim().replace(',', '.');
  if (!t || !/^\d*\.?\d+$|^\d+\.$/.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** "90" -> 90 s, "1:30" -> 90, "1:02:05" -> 3725. Anything else -> undefined. */
export function parseDuration(text: string): number | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (!t.includes(':')) {
    const n = parseNumber(t);
    return n === undefined ? undefined : Math.round(n);
  }
  const parts = t.split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d{1,2}$/.test(p))) return undefined;
  const nums = parts.map(Number);
  if (nums.slice(1).some((n) => n > 59)) return undefined;
  return nums.reduce((acc, n) => acc * 60 + n, 0);
}

export function formatDuration(sec: number | undefined): string {
  return sec === undefined ? '' : formatClock(sec);
}

// ------------------------------------------------------------------ display

export interface TargetFigure {
  value: string;
  unit?: string;
  times?: string;
  timesUnit?: string;
}

export interface Units {
  weight: 'kg' | 'lb';
  distance: 'km' | 'mi';
}
export const defaultUnits: Units = { weight: 'kg', distance: 'km' };

function repsText(e: BlockExercise): string | undefined {
  if (e.repsMin === undefined) return undefined;
  return e.repsMax !== undefined && e.repsMax > e.repsMin ? `${e.repsMin}–${e.repsMax}` : String(e.repsMin);
}

/** The target of one exercise as a figure: `60 KG × 8`, `BW × 8–10`, `1:00`, `5 KM × 25:00`, `40s / 20s`. */
export function targetFigure(e: BlockExercise, mt: MeasurementType | string, block: BlockType, units: Units = defaultUnits): TargetFigure {
  if (block === 'interval') {
    return { value: formatClock(e.workSec ?? 0), times: formatClock(e.restAfterSec ?? 0) };
  }
  const load = kgToDisplay(e.loadKg, units.weight);
  const reps = repsText(e);
  switch (mt) {
    case 'duration_only':
      return { value: formatClock(e.durationSec ?? 0) };
    case 'duration_and_weight':
      return load !== undefined
        ? { value: formatNumber(load), unit: units.weight, times: formatClock(e.durationSec ?? 0) }
        : { value: formatClock(e.durationSec ?? 0) };
    case 'distance_and_duration': {
      const d = mToDisplay(e.distanceM, units.distance);
      return d !== undefined
        ? { value: formatNumber(d), unit: units.distance, times: e.durationSec !== undefined ? formatClock(e.durationSec) : undefined }
        : { value: formatClock(e.durationSec ?? 0) };
    }
    case 'bodyweight_reps':
      return { value: load ? `+${formatNumber(load)}` : 'BW', unit: load ? units.weight : undefined, times: reps ?? '–' };
    default:
      if (load !== undefined) return { value: formatNumber(load), unit: units.weight, times: reps ?? '–' };
      return reps ? { value: reps, unit: 'reps' } : { value: '–' };
  }
}

/** "3 sets" / "3 rounds" etc. beside the figure. */
export function setsText(e: BlockExercise, block: BlockType): string {
  if (block === 'interval') return 'work / rest';
  const n = e.sets ?? 1;
  if (block !== 'straight') return '';
  return `${n} ${n === 1 ? 'set' : 'sets'}`;
}

/** The header over a block: the kit's own text where it has one, ours for circuit and continuous. */
export function blockLabel(b: Block, index: number): string {
  const first = b.exercises[0];
  let spec: BlockSpec | null = null;
  switch (b.type) {
    case 'straight':
      spec = { kind: 'straight', sets: first?.sets ?? 0, reps: first ? (repsText(first) ?? (first.durationSec ? formatClock(first.durationSec) : '–')) : '–' };
      break;
    case 'superset':
      spec = { kind: 'superset', rounds: b.rounds ?? 1 };
      break;
    case 'interval':
      spec = { kind: 'intervals', rounds: b.rounds ?? 1, work: formatClock(first?.workSec ?? 0), rest: formatClock(first?.restAfterSec ?? 0) };
      break;
    case 'run':
      if (b.targetDistanceM) spec = { kind: 'run', km: round(b.targetDistanceM / 1000, 2), app: 'runr' };
      break;
  }
  if (spec) return blockHeaderText(spec, index);
  const prefix = `${String(index).padStart(2, '0')} · `;
  if (b.type === 'circuit') return `${prefix}CIRCUIT · ${b.rounds ?? 1} ROUNDS`;
  if (b.type === 'continuous') return `${prefix}CONTINUOUS${b.targetDurationSec ? ` · ${formatClock(b.targetDurationSec)}` : ''}`;
  return `${prefix}RUN · IN RUNR`;
}

export function workoutSummary(w: { blocks: { exercises: unknown[] }[]; estMinutes?: number }): string {
  const n = exerciseCount(w);
  const parts = [`${n} ${n === 1 ? 'exercise' : 'exercises'}`];
  if (w.estMinutes) parts.push(`${w.estMinutes} min`);
  return parts.join(' · ');
}

export function programSummary(p: { weekCount: number; level?: string; goal?: string }): string {
  const parts = [`${p.weekCount} ${p.weekCount === 1 ? 'week' : 'weeks'}`];
  if (p.level) parts.push(p.level);
  if (p.goal) parts.push(p.goal);
  return parts.join(' · ');
}

// ------------------------------------------------------------------ picker

/** Catalog muscle ids, most used first. */
export const MUSCLES = [
  'chest', 'upper-chest', 'lats', 'mid-back', 'lower-back', 'traps', 'front-delts', 'side-delts', 'rear-delts',
  'biceps', 'triceps', 'forearms', 'abs', 'obliques', 'quads', 'hamstrings', 'glutes', 'calves', 'adductors',
  'abductors', 'hip-flexors', 'tibialis',
] as const;

export const EQUIPMENT = ['none', 'barbell', 'dumbbell', 'kettlebell', 'cable', 'machine'] as const;

export function muscleLabel(id: string): string {
  const s = id.replace(/-/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
export const equipmentLabel = (id: string): string => (id === 'none' ? 'Bodyweight' : muscleLabel(id));

export function filterByMuscle<T extends Pick<Exercise, 'muscleTargets'>>(list: readonly T[], muscle: string | null): T[] {
  return muscle ? list.filter((e) => e.muscleTargets.includes(muscle)) : [...list];
}

export function exerciseMeta(e: Pick<Exercise, 'muscleTargets' | 'equipmentType'>): string {
  const m = e.muscleTargets.slice(0, 2).map(muscleLabel).join(', ');
  const eq = equipmentLabel(e.equipmentType);
  return [m, eq].filter(Boolean).join(' · ');
}

export const CUSTOM_TYPES: readonly { value: MeasurementType; label: string }[] = [
  { value: 'weight_and_reps', label: 'Weight × reps' },
  { value: 'bodyweight_reps', label: 'Bodyweight' },
  { value: 'duration_only', label: 'Time' },
  { value: 'distance_and_duration', label: 'Distance' },
];

/** True when the typed name is worth offering as a new custom exercise. */
export function canCreateCustom(name: string, existing: readonly Pick<Exercise, 'name'>[]): boolean {
  const n = name.trim().toLowerCase();
  return n.length > 0 && !existing.some((e) => e.name.trim().toLowerCase() === n);
}

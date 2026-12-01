// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Repr-only label helpers. The generic ones (eggState, formatNumber, formatClock, ...) live in @goose/ui-native/logic. */
import { formatNumber } from '@goose/ui-native/logic';

/** "100 × 5"; bodyweight is a value, not an empty field: "BW × 8". */
export function formatResult(r: { load: number | 'BW' | null; reps: number }): string {
  const load = r.load === null || r.load === 'BW' ? 'BW' : formatNumber(r.load);
  return `${load} × ${r.reps}`;
}

export type SlabIntent =
  /** Straight sets: "Log set 3". Superset: set is the round, letter the side: "Log 2A". */
  | { kind: 'log'; set: number; letter?: string }
  | { kind: 'start' }
  | { kind: 'save'; next?: string };

/** The small caps line on the slab: it names what one tap does. */
export function slabLabel(i: SlabIntent): string {
  switch (i.kind) {
    case 'log':
      return i.letter ? `Log ${i.set}${i.letter}` : `Log set ${i.set}`;
    case 'start':
      return 'Start';
    case 'save':
      return i.next ? `Save · next is ${i.next}` : 'Save';
  }
}

export type BlockSpec =
  /** `reps` null or '–' when nobody knows yet (a first-ever exercise): the header then just counts sets. */
  | { kind: 'straight'; sets: number; reps: number | string | null }
  | { kind: 'superset'; rounds: number }
  | { kind: 'intervals'; rounds: number; work: string; rest: string }
  | { kind: 'run'; km: number; app: string };

/**
 * "01 · STRAIGHT SETS · 4 × 5", "02 · SUPERSET · 3 ROUNDS", "03 · INTERVALS · 8 × 1:00 / 0:30",
 * "RUN · 5 KM · IN RUNR". `index` is optional (a run has none in the spec's example).
 */
export function blockHeaderText(spec: BlockSpec, index?: number): string {
  const prefix = index === undefined ? '' : `${String(index).padStart(2, '0')} · `;
  switch (spec.kind) {
    case 'straight':
      if (spec.reps === null || spec.reps === '–' || spec.reps === '-' || spec.reps === '—') {
        return `${prefix}STRAIGHT SETS · ${spec.sets} ${spec.sets === 1 ? 'SET' : 'SETS'}`;
      }
      return `${prefix}STRAIGHT SETS · ${spec.sets} × ${spec.reps}`;
    case 'superset':
      return `${prefix}SUPERSET · ${spec.rounds} ROUNDS`;
    case 'intervals':
      return `${prefix}INTERVALS · ${spec.rounds} × ${spec.work} / ${spec.rest}`;
    case 'run':
      return `${prefix}RUN · ${formatNumber(spec.km)} KM · IN ${spec.app.toUpperCase()}`;
  }
}

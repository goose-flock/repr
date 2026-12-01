// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// A small hand-tagged pool and ladder set used by the local fake engine. It stands in for src/coach/pool.ts until
// integration; nothing outside sim/ imports it. Ladder moves use the real v2 ladders where they exist and add the
// ladders COACH.md section 2 says are still missing (row, hinge, jump rope, pike prep).
import { LADDERS } from '../../data/catalog/ladders';
import type { SimMoveInfo, LadderLike } from './api';

const s = (key: string, name: string) => ({ key, name, catalogId: null as string | null });

export const FAKE_LADDERS: LadderLike[] = [
  ...(LADDERS as unknown as LadderLike[]),
  { id: 'row', name: 'Row', steps: [s('incline-row', 'Incline row'), s('inverted-row', 'Inverted row'), s('ring-row', 'Ring row'), s('archer-ring-row', 'Archer ring row')] },
  { id: 'hinge', name: 'Hinge', steps: [s('glute-bridge', 'Glute bridge'), s('single-leg-glute-bridge', 'Single-leg glute bridge'), s('single-leg-rdl', 'Single-leg bodyweight RDL'), s('nordic-negative', 'Nordic negative')] },
  { id: 'jump-rope', name: 'Jump rope', steps: [s('rope-30-30', 'Rope 30/30'), s('rope-60-30', 'Rope 60/30'), s('rope-continuous-5', 'Rope continuous 5 min'), s('rope-double-attempts', 'Double-under attempts'), s('rope-double-unders', 'Double-unders')] },
  { id: 'pike-prep', name: 'Pike prep', steps: [s('pike-hold', 'Pike hold'), s('pike-push-up-prep', 'Pike push-up'), s('elevated-pike-prep', 'Elevated pike push-up')] },
];

export interface FakeMove extends SimMoveInfo {
  name: string;
  /** Ladder moves: which ladder and which slice of rungs this move covers. */
  ladder?: { id: string; lo: number; hi: number };
}

const L = (
  id: string, pattern: SimMoveInfo['pattern'], equipment: SimMoveInfo['equipment'], primary: SimMoveInfo['primary'],
  secondary: SimMoveInfo['secondary'], stresses: SimMoveInfo['stresses'], fatigue: 1 | 2 | 3,
  extra: Partial<FakeMove> = {},
): FakeMove => ({
  id, name: id.replace(/-/g, ' '), pattern, equipment, primary, secondary, stresses, fatigue, measure: 'reps', ...extra,
});

export const FAKE_POOL: FakeMove[] = [
  // Ladder moves (bodyweight): several moves can share a ladder, each covers a slice of rungs.
  L('floor-push', 'h_push', ['none'], ['chest'], ['triceps', 'delts'], ['shoulder', 'wrist'], 1, { ladder: { id: 'push-to-handstand-push', lo: 0, hi: 4 } }),
  L('vertical-push', 'v_push', ['none'], ['delts'], ['triceps'], ['shoulder', 'wrist'], 2, { ladder: { id: 'push-to-handstand-push', lo: 5, hi: 9 } }),
  L('pike-prep', 'v_push', ['none'], ['delts'], ['triceps'], ['shoulder', 'wrist'], 1, { ladder: { id: 'pike-prep', lo: 0, hi: 2 } }),
  L('dip-ladder', 'h_push', ['dip_bars'], ['chest', 'triceps'], ['delts'], ['shoulder', 'elbow'], 2, { ladder: { id: 'dip', lo: 2, hi: 6 } }),
  L('ring-dip-ladder', 'h_push', ['rings'], ['chest', 'triceps'], ['delts'], ['shoulder', 'elbow'], 2, { ladder: { id: 'dip', lo: 2, hi: 6 } }),
  L('pull-ladder', 'v_pull', ['pullup_bar'], ['back'], ['biceps'], ['shoulder', 'elbow'], 2, { ladder: { id: 'pull-to-muscle-up', lo: 2, hi: 8 } }),
  L('ring-pull-ladder', 'v_pull', ['rings'], ['back'], ['biceps'], ['shoulder', 'elbow'], 2, { ladder: { id: 'pull-to-muscle-up', lo: 2, hi: 8 } }),
  L('row-ladder', 'h_pull', ['none'], ['back'], ['biceps'], ['elbow'], 1, { ladder: { id: 'row', lo: 0, hi: 3 } }),
  L('squat-ladder', 'squat', ['none'], ['quads', 'glutes'], ['hamstrings'], ['knee', 'hip'], 2, { ladder: { id: 'squat-to-pistol', lo: 0, hi: 7 } }),
  L('hinge-ladder', 'hinge', ['none'], ['glutes', 'hamstrings'], [], ['hip'], 1, { ladder: { id: 'hinge', lo: 0, hi: 3 } }),
  L('plank-ladder', 'core', ['none'], ['abs'], [], ['lower_back'], 1, { measure: 'hold', ladder: { id: 'plank-hollow', lo: 0, hi: 5 } }),
  L('rope', 'conditioning', ['jump_rope'], ['calves'], ['quads'], ['ankle', 'knee'], 1, { measure: 'duration', ladder: { id: 'jump-rope', lo: 0, hi: 4 } }),
  // Load moves.
  L('back-squat', 'squat', ['barbell', 'rack'], ['quads', 'glutes'], ['hamstrings'], ['knee', 'lower_back', 'hip'], 3, { measure: 'load_reps', incrementKg: 2.5, relStrength: 1 }),
  L('goblet-squat', 'squat', ['dumbbells'], ['quads', 'glutes'], ['hamstrings'], ['knee', 'hip'], 2, { measure: 'load_reps', incrementKg: 2, relStrength: 0.3 }),
  L('deadlift', 'hinge', ['barbell'], ['hamstrings', 'glutes'], ['back', 'quads'], ['lower_back', 'hip'], 3, { measure: 'load_reps', incrementKg: 2.5, relStrength: 1 }),
  L('db-rdl', 'hinge', ['dumbbells'], ['hamstrings', 'glutes'], ['back'], ['lower_back', 'hip'], 2, { measure: 'load_reps', incrementKg: 2, relStrength: 0.35 }),
  L('bench-press', 'h_push', ['barbell', 'bench'], ['chest'], ['triceps', 'delts'], ['shoulder', 'elbow'], 2, { measure: 'load_reps', incrementKg: 2.5, relStrength: 1 }),
  L('db-bench-press', 'h_push', ['dumbbells', 'bench'], ['chest'], ['triceps', 'delts'], ['shoulder', 'elbow'], 2, { measure: 'load_reps', incrementKg: 2, relStrength: 0.4 }),
  L('overhead-press', 'v_push', ['barbell'], ['delts'], ['triceps'], ['shoulder', 'elbow'], 2, { measure: 'load_reps', incrementKg: 2.5, relStrength: 1 }),
  L('db-overhead-press', 'v_push', ['dumbbells'], ['delts'], ['triceps'], ['shoulder', 'elbow'], 2, { measure: 'load_reps', incrementKg: 2, relStrength: 0.4 }),
  L('barbell-row', 'h_pull', ['barbell'], ['back'], ['biceps'], ['lower_back', 'elbow'], 2, { measure: 'load_reps', incrementKg: 2.5, relStrength: 1 }),
  L('db-row', 'h_pull', ['dumbbells'], ['back'], ['biceps'], ['elbow'], 2, { measure: 'load_reps', incrementKg: 2, relStrength: 0.45 }),
  L('lat-pulldown', 'v_pull', ['machines'], ['back'], ['biceps'], ['shoulder'], 1, { measure: 'load_reps', incrementKg: 2.5, relStrength: 0.9 }),
  L('db-split-squat', 'lunge', ['dumbbells'], ['quads', 'glutes'], ['hamstrings'], ['knee', 'hip'], 2, { measure: 'load_reps', incrementKg: 2, relStrength: 0.25 }),
];

const BY_ID = new Map(FAKE_POOL.map((m) => [m.id, m]));
export const fakeMove = (id: string): FakeMove | undefined => BY_ID.get(id);

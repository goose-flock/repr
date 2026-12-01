// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// What the adaptation rules need to know about a move. Supplied by the pool (pool.ts) in the engine; tests pass a
// small hand-made one. Keeps this folder free of any dependency on the pool's shape.
import type { Ladder } from '../../data/catalog/types';
import { LADDERS } from '../../data/catalog/ladders';
import type { BodyArea, Equipment, MuscleGroup, Pattern } from '../types';

export interface MoveInfo {
  id: string;
  name: string;                                   // lower-case display name, singular: "ring dip"
  pattern: Pattern;
  measure: 'load' | 'bodyweight' | 'hold' | 'duration';
  region: 'upper' | 'lower';                      // picks the 5% / 7.5% safe-step cap
  incrementKg: number;                            // smallest practical load jump
  stresses: BodyArea[];
  fatigueCost: 1 | 2 | 3;
  primary: MuscleGroup[];
  secondary: MuscleGroup[];
  ladder?: { id: string; stepKey: string };       // where the move starts on its ladder
  holdTargetSec?: number;                         // hold moves: the hold at which we move up a rung
  startHoldSec?: number;                          // hold moves: the hold to start the next rung at
  canAddLoad?: boolean;                           // a belt or vest is listed in the equipment
  equipment?: Equipment[];
}

export interface AdaptEnv {
  move(id: string): MoveInfo | undefined;
  /** Neighbouring step key on a ladder (+1 harder, -1 easier), undefined at the ends or if unknown. */
  ladderStep(ladderId: string, stepKey: string, delta: 1 | -1): string | undefined;
  stepName(ladderId: string, stepKey: string): string | undefined;
  /** Pool moves that replace `moveId` when `avoid` hurts, best first (an easier rung first). Never includes moveId. */
  alternatives(moveId: string, avoid: BodyArea): string[];
}

export function makeEnv(
  infos: MoveInfo[], ladders: Ladder[] = LADDERS, opts: { allow?: (m: MoveInfo) => boolean } = {},
): AdaptEnv {
  const byId = new Map(infos.map((m) => [m.id, m]));
  const lad = new Map(ladders.map((l) => [l.id, l]));
  const allow = opts.allow ?? (() => true);
  const idx = (m: MoveInfo): number =>
    m.ladder ? (lad.get(m.ladder.id)?.steps.findIndex((s) => s.key === m.ladder!.stepKey) ?? -1) : -1;
  return {
    move: (id) => byId.get(id),
    ladderStep(ladderId, stepKey, delta) {
      const l = lad.get(ladderId);
      const i = l?.steps.findIndex((s) => s.key === stepKey) ?? -1;
      return l && i >= 0 ? l.steps[i + delta]?.key : undefined;
    },
    stepName: (ladderId, stepKey) => lad.get(ladderId)?.steps.find((s) => s.key === stepKey)?.name.toLowerCase(),
    alternatives(moveId, avoid) {
      const from = byId.get(moveId);
      if (!from) return [];
      const fromIdx = idx(from);
      const score = (m: MoveInfo): number => {
        const sameLadder = from.ladder && m.ladder && from.ladder.id === m.ladder.id;
        const i = idx(m);
        if (sameLadder && i < fromIdx) return fromIdx - i;            // easier rung, nearest first
        return 100 + m.fatigueCost * 10;                              // otherwise cheapest on the body first
      };
      const easierRung = (m: MoveInfo) => !!from.ladder && !!m.ladder && from.ladder.id === m.ladder.id && idx(m) < fromIdx;
      return infos
        .filter((m) => m.id !== moveId && (m.pattern === from.pattern || easierRung(m)) && !m.stresses.includes(avoid) && allow(m))
        .sort((a, b) => score(a) - score(b) || a.id.localeCompare(b.id))
        .map((m) => m.id);
    },
  };
}

/** Fallback when a move is not in the env: infer from what was planned. Upper body, 2.5 kg steps. */
export function fallbackInfo(id: string, p: { holdSec?: number; loadKg?: number | 'calibrate' }): MoveInfo {
  return {
    id, name: id.replace(/[-_]/g, ' '), pattern: 'h_push',
    measure: p.holdSec ? 'hold' : typeof p.loadKg === 'number' && p.loadKg > 0 ? 'load' : 'bodyweight',
    region: 'upper', incrementKg: 2.5, stresses: [], fatigueCost: 2, primary: [], secondary: [],
  };
}

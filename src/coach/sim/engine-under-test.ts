// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The one place that decides which coach the simulator tests run against: the real engine (src/coach/engine.ts) over the
// real pool and ladders (src/coach/pool.ts, ladders.ts). The local fake (fake-engine.ts) stays as the harness's own
// proof that the properties can pass and, through the mutants, that they can fail.
import { createEngine } from '../engine';
import { COACH_LADDERS } from '../ladders';
import { POOL } from '../pool';
import type { PoolMove } from '../types';
import { isUsable, makeEnv } from '../generate/select';
import { SIM_START, type CoachEngine, type LadderLike, type SimMoveInfo, type SimWorld } from './api';

const LOWER_PATTERNS = ['squat', 'hinge', 'lunge', 'jump'];

export function toSimMove(m: PoolMove): SimMoveInfo {
  return {
    id: m.id, pattern: m.pattern, equipment: m.equipment, primary: m.primary, secondary: m.secondary, stresses: m.stresses,
    fatigue: m.fatigue,
    measure: m.measure === 'hold' ? 'hold' : m.measure === 'duration' || m.measure === 'distance' ? 'duration'
      : m.measure === 'load_reps' || m.measure === 'added_load_reps' ? 'load_reps' : 'reps',
    ...(m.increment !== undefined ? { incrementKg: m.increment } : {}),
    ...(m.measure === 'load_reps' ? { relStrength: relStrength(m) } : {}),
    upper: !LOWER_PATTERNS.includes(m.pattern),
  };
}

/** Strength of a load move relative to the pattern's reference lift (the barbell version is 1). */
function relStrength(m: PoolMove): number {
  if (m.equipment.includes('barbell')) return 1;
  if (m.equipment.includes('machines') || m.equipment.includes('cable')) return 0.9;
  if (m.equipment.includes('kettlebell')) return 0.35;
  if (m.equipment.includes('dumbbells')) return m.unilateral ? 0.3 : 0.4;
  return 0.5;
}

export function realWorld(name = 'engine'): SimWorld<readonly PoolMove[]> {
  const engine = createEngine({ pool: POOL, ladders: COACH_LADDERS });
  const byId = new Map(POOL.map((m) => [m.id, toSimMove(m)]));
  return {
    name,
    engine: {
      ...engine,
      createProgram: (i) => engine.createProgram({ ...i, pool: i.pool ?? POOL }),
      planToday: (p, s, b, n) => engine.planToday(p, s, b, n),
    } as CoachEngine<readonly PoolMove[]>,
    pool: POOL,
    ladders: COACH_LADDERS as unknown as LadderLike[],
    moves: (id) => byId.get(id),
    allMoves: () => [...byId.values()],
    rungDistance(assessment, ladderId, from, to) {
      const find = (key: string) => POOL.find((m) => m.ladder?.id === ladderId && m.ladder.stepKey === key);
      const a = find(from), b = find(to);
      if (!a || !b || a.pattern !== b.pattern) return undefined;
      const env = makeEnv(assessment, COACH_LADDERS);
      const idx = (m: PoolMove) => COACH_LADDERS.find((l) => l.id === ladderId)!.steps.findIndex((s) => s.key === m.ladder!.stepKey);
      const chain = POOL.filter((m) => m.ladder?.id === ladderId && m.pattern === a.pattern && isUsable(m, env, assessment.level)).sort((x, y) => idx(x) - idx(y));
      const i = chain.findIndex((m) => m.id === a.id), j = chain.findIndex((m) => m.id === b.id);
      return i < 0 || j < 0 ? undefined : Math.abs(i - j);
    },
  };
}

export function engineUnderTest(): SimWorld {
  return realWorld() as SimWorld;
}

void SIM_START;

/** Seeds every property test runs per athlete (the doc says 20). */
export const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

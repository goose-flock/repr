// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Shared, memoised simulation runs so each property test file does not repeat the 160 runs.
import { ATHLETES } from './athletes';
import type { SimWorld } from './api';
import { runSimulation, type SimOptions, type SimTrace } from './simulator';

const cache = new WeakMap<SimWorld, Map<string, SimTrace>>();

export function traceFor(world: SimWorld, athleteId: number, seed: number, opts?: SimOptions): SimTrace {
  let m = cache.get(world);
  if (!m) { m = new Map(); cache.set(world, m); }
  const key = `${athleteId}:${seed}:${opts?.weeks ?? 12}:${opts?.freezeInputs ?? true}`;
  let t = m.get(key);
  if (!t) {
    const a = ATHLETES.find((x) => x.id === athleteId);
    if (!a) throw new Error(`no athlete ${athleteId}`);
    t = runSimulation(a, seed, world, opts);
    m.set(key, t);
  }
  return t;
}

export function allTraces(world: SimWorld, seeds: number[]): SimTrace[] {
  const out: SimTrace[] = [];
  for (const a of ATHLETES) for (const s of seeds) out.push(traceFor(world, a.id, s));
  return out;
}

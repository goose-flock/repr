// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * PR detection. Pure functions: per-set metrics by measurement type, and the
 * comparison against prior history.
 *
 * Rules:
 *  - Only completed work sets count (not warmups).
 *  - The first time a metric exists for an exercise it is a baseline, not a PR
 *    (unless firstIsPR is set).
 *  - Metrics that depend on a load (reps, duration) are compared against prior
 *    sets done with at least the same load: 12 bodyweight reps is not a PR if
 *    you once did 12 with +10 kg.
 *  - At most one PR per (exercise, type) per session: the best qualifying set.
 */
import type { MeasurementType } from './exercise'

export type PrType = 'weight' | 'e1rm' | 'volume' | 'reps' | 'duration' | 'distance' | 'pace' | 'rounds'

export interface SetValues {
  reps?: number | null
  weightKg?: number | null
  addedLoadKg?: number | null
  durationSec?: number | null
  distanceM?: number | null
  rounds?: number | null
}

export interface Metric {
  type: PrType
  value: number
  /** Load the value was achieved under (only for load-dependent types). */
  load: number
  /** lower is better (pace) */
  lowerBetter: boolean
}

const MIN_PACE_DISTANCE_M = 1000

export function setMetrics(mt: MeasurementType, s: SetValues): Metric[] {
  const out: Metric[] = []
  const m = (type: PrType, value: number, load = 0, lowerBetter = false) => {
    if (Number.isFinite(value) && value > 0) out.push({ type, value, load, lowerBetter })
  }
  const reps = s.reps ?? 0
  const w = s.weightKg ?? 0
  const add = s.addedLoadKg ?? 0
  switch (mt) {
    case 'weight_and_reps':
      if (reps >= 1) {
        m('weight', w)
        m('e1rm', w * (1 + reps / 30)) // Epley; equals w at 1 rep
        m('volume', w * reps)
      }
      break
    case 'bodyweight_reps':
      m('reps', reps, Math.max(add, 0))
      if (reps >= 1) m('weight', add)
      break
    case 'duration_only':
      m('duration', s.durationSec ?? 0)
      break
    case 'duration_and_weight':
      m('duration', s.durationSec ?? 0, w)
      m('weight', w)
      break
    case 'distance_and_duration': {
      const d = s.distanceM ?? 0
      const t = s.durationSec ?? 0
      m('distance', d)
      if (d >= MIN_PACE_DISTANCE_M && t > 0) m('pace', (t / d) * 1000, 0, true) // seconds per km
      break
    }
  }
  m('rounds', s.rounds ?? 0)
  return out
}

export interface Pr {
  type: PrType
  value: number
  previousValue: number
  /** index into the candidate list that produced it */
  index: number
}

const better = (m: { value: number; lowerBetter: boolean }, than: number) => (m.lowerBetter ? m.value < than : m.value > than)

/** Compare the candidate sets of one session against prior sets' metrics. */
export function detectPrs(candidates: Metric[][], prior: Metric[][], firstIsPR = false): Pr[] {
  const priorFlat = prior.flat()
  const out = new Map<PrType, Pr>()
  candidates.forEach((ms, index) => {
    for (const c of ms) {
      const peers = priorFlat.filter((p) => p.type === c.type && p.load >= c.load)
      const hasAny = priorFlat.some((p) => p.type === c.type)
      let prev: number
      if (peers.length) {
        prev = peers.reduce((a, p) => (c.lowerBetter ? Math.min(a, p.value) : Math.max(a, p.value)), peers[0].value)
        if (!better(c, prev)) continue
      } else if (hasAny) {
        // prior sets exist but none at this load or heavier: a heavier load is itself new territory, not a PR for the load-dependent metric
        continue
      } else if (firstIsPR) {
        prev = 0
      } else continue
      const cur = out.get(c.type)
      if (!cur || better(c, cur.value) || (c.value === cur.value && false)) out.set(c.type, { type: c.type, value: c.value, previousValue: prev, index })
    }
  })
  return [...out.values()]
}

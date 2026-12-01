// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// From a chosen pool move to a prescription: reps, hold, RIR, rest, starting load (docs/COACH.md 4.1, 4.4).
import type {
  Archetype, Assessment, Level, MoveState, Pattern, Performance, PlannedExercise, PoolMove, Role,
} from '../types'
import { repRange, restSeconds, targetRir, DELOAD_RIR_ADD } from '../rules/goals'
import { resolveMove } from './select'

export type WeekIdx = 0 | 1 | 2 | 3

export interface BuildOpts {
  archetype: Archetype
  level: Level
  role: Role
  careful: boolean
  week: WeekIdx
  sets: number
  assessment: Assessment
  pool: readonly PoolMove[]
  history: readonly Performance[]
  moveState?: MoveState
  rirAdd?: number                       // readiness: more reps in reserve
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor((s.length - 1) / 2)]! : undefined
}

export function roundDownTo(kg: number, step: number): number {
  return Math.max(step, Math.floor(kg / step + 1e-9) * step)
}

/** RIR for a week of the block: one spare rep early, the goal's target mid-block, one closer late, easier in the deload. */
export function rirForWeek(base: number, week: WeekIdx, careful: boolean): number {
  let r = base
  if (week === 0) r = base + 1
  else if (week === 2) r = Math.max(1, base - 1)
  else if (week === 3) r = Math.min(5, base + DELOAD_RIR_ADD)
  return careful ? Math.max(r, 3) : r
}

/** The rep range the user last trained this move at, from their logged performances. */
export function lastPlannedReps(history: readonly Performance[], moveId: string): [number, number] | undefined {
  let best: Performance | undefined
  for (const p of history) if (p.moveId === moveId && p.planned.role !== 'warmup' && p.planned.reps && (!best || p.at > best.at)) best = p
  return best?.planned.reps ? [best.planned.reps[0], best.planned.reps[1]] : undefined
}

export function lastLoadFor(history: readonly Performance[], moveId: string): number | undefined {
  let best: Performance | undefined
  for (const p of history) if (p.moveId === moveId && (!best || p.at > best.at)) best = p
  return best ? median(best.sets.map((s) => s.loadKg).filter((x): x is number => x != null && x > 0)) : undefined
}

export function startingLoad(move: PoolMove, o: BuildOpts, reps: [number, number], rir: number): number | 'calibrate' | undefined {
  if (move.measure !== 'load_reps' && move.measure !== 'added_load_reps') return undefined
  const st = o.moveState?.loadKg
  if (typeof st === 'number' && st > 0) return st
  if (st === 'calibrate') return 'calibrate'
  const hist = lastLoadFor(o.history, move.id)
  if (hist != null) return hist
  if (move.measure === 'added_load_reps') return undefined
  for (const b of o.assessment.benchmarks) {
    if (b.loadKg == null) continue
    const m = resolveMove(o.pool, b.moveId)
    if (!m || m.id !== move.id) continue
    const e1 = b.loadKg * (1 + (b.reps ?? 5) / 30)               // the benchmark is a known set (default: a 5RM)
    const mid = (reps[0] + reps[1]) / 2
    return roundDownTo(e1 / (1 + (mid + rir) / 30), move.increment ?? 2.5)
  }
  return 'calibrate'
}

function defaultHold(move: PoolMove, role: Role, level: Level): number {
  const skill = role === 'skill' || move.skill
  const table: Record<Level, number> = skill ? { beginner: 10, intermediate: 15, advanced: 20 } : { beginner: 20, intermediate: 30, advanced: 45 }
  return table[level]
}

export function buildExercise(move: PoolMove, o: BuildOpts): PlannedExercise {
  const { role, level } = o
  const base = targetRir(o.archetype, role, level, o.careful)
  const rir = Math.min(5, rirForWeek(base, o.week, o.careful) + (o.rirAdd ?? 0))
  const item: PlannedExercise = {
    moveId: move.id, role, sets: Math.max(1, Math.min(o.sets, move.maxSets ?? Infinity)), rir, restSec: restSeconds(o.archetype, role),
  }
  if (move.catalogId) item.catalogId = move.catalogId
  if (move.ladder) item.ladder = { ...move.ladder }
  if (move.cue) item.cue = move.cue
  if (move.unilateral) item.unilateral = true

  if (move.measure === 'hold') {
    let hold = o.moveState?.holdSec
    if (hold == null) {
      const bm = o.assessment.benchmarks.find((b) => b.holdSec != null && resolveMove(o.pool, b.moveId)?.id === move.id)
      hold = bm?.holdSec != null ? Math.max(5, Math.round((bm.holdSec * 0.7) / 5) * 5) : defaultHold(move, role, level)
    }
    item.holdSec = hold
  } else if (move.measure === 'duration' || move.measure === 'distance') {
    item.holdSec = move.measure === 'distance' ? 60 : role === 'conditioning' ? 30 : 40
    item.restSec = role === 'conditioning' ? 30 : 15
  } else {
    const own = o.moveState?.repsByRole?.[role] ?? o.moveState?.reps ?? lastPlannedReps(o.history, move.id)
    // a skill rung (a lever row, a Nordic) is a few good reps wherever it sits in the day, never an accessory 8-15
    const reps = own ?? repRange(o.archetype, move.skill && role === 'accessory' ? 'skill' : role, level)
    item.reps = [reps[0], reps[1]]
    // A bodyweight benchmark is a max set. Work below it by the reps in reserve, so the range starts where the user can hit it.
    const bm = move.measure === 'reps' && !own ? o.assessment.benchmarks.find((b) => b.reps != null && b.loadKg == null && resolveMove(o.pool, b.moveId)?.id === move.id) : undefined
    if (bm?.reps != null) {
      const top = Math.max(3, Math.min(reps[1], bm.reps - rir))
      item.reps = [Math.max(1, Math.min(reps[0], top - 1)), top]
      // the benchmark leaves only so many reps in reserve: promising more than that is a target nobody can hit
      if (bm.reps - top < item.rir - 1) item.rir = Math.max(1, bm.reps - top)
    }
    if (move.repCap) item.reps = [Math.max(1, Math.min(item.reps[0], move.repCap - 1)), Math.min(item.reps[1], move.repCap)]
    const load = startingLoad(move, o, item.reps, base)
    if (load !== undefined) item.loadKg = load
  }
  if (role === 'conditioning') item.rir = 4
  // bodyweight work does not need loaded-lift rests: two minutes is plenty and a 45-minute day cannot afford more
  if (role === 'main' && item.loadKg === undefined && item.holdSec === undefined) item.restSec = Math.min(item.restSec, 120)
  if (o.week === 3) item.deload = true
  return item
}

const WARM_CUE = 'Light warm-up sets. Stop well short of effort.'
const RAMP_CUE = 'Ramp up: each set a little heavier, fewer reps. Stop well short of effort.'
const LOAD_STEP = 2.5

/** A lift of the day and what its warm-up needs to know about it. */
export interface WarmLift { item: PlannedExercise; pattern: Pattern; easier?: PoolMove }

function baseWarm(of: PlannedExercise, over: Partial<PlannedExercise>, via?: PoolMove): PlannedExercise {
  const w: PlannedExercise = { moveId: via?.id ?? of.moveId, role: 'warmup', sets: 1, rir: 5, restSec: 45, cue: WARM_CUE, ...over }
  if (via) { if (via.catalogId) w.catalogId = via.catalogId; if (via.ladder) w.ladder = { ...via.ladder } }
  else { if (of.catalogId) w.catalogId = of.catalogId; if (of.ladder) w.ladder = { ...of.ladder } }
  if (of.unilateral && !via) w.unilateral = true
  else if (via?.unilateral) w.unilateral = true
  return w
}

/**
 * Warm-up sets for one lift (docs/COACH.md 4.1): a loaded lift ramps through lighter weights with falling reps; a
 * bodyweight lift warms up on the rung below it, or on the same move at about half of the working reps; a hold at half
 * of the working hold. `full` is the first lift of the day, `short` any later lift of another pattern.
 */
export function rampFor(lift: WarmLift, kind: 'full' | 'short'): PlannedExercise[] {
  const { item, easier } = lift
  const full = kind === 'full'
  if (item.holdSec != null) {
    const hold = Math.max(5, Math.round((item.holdSec * 0.5) / 5) * 5)
    return [baseWarm(item, { sets: full ? 2 : 1, holdSec: hold, restSec: 30 }, easier)]
  }
  if (typeof item.loadKg === 'number' && item.loadKg > 0) {
    const w = item.loadKg
    const steps: [number, number][] = w >= 40
      ? (full ? [[0.4, 8], [0.6, 5], [0.8, 3]] : [[0.6, 5], [0.8, 2]])
      : w >= 15 ? (full ? [[0.5, 6], [0.75, 3]] : [[0.75, 3]]) : [[0.6, 5]]
    if (full && w >= 100) steps.push([0.9, 1])
    const out: PlannedExercise[] = []
    let prev = 0
    for (const [pct, reps] of steps) {
      const kg = Math.floor((w * pct) / LOAD_STEP + 1e-9) * LOAD_STEP
      if (kg <= prev || kg >= w || kg <= 0) continue
      prev = kg
      out.push(baseWarm(item, { reps: [reps, reps], loadKg: kg, restSec: kg / w >= 0.75 ? 60 : 45, cue: RAMP_CUE, ...(item.unilateral ? { unilateral: true } : {}) }))
    }
    if (out.length) return out
    // too light to ramp: one set at half
    const half = Math.floor((w * 0.5) / LOAD_STEP) * LOAD_STEP
    return [baseWarm(item, { reps: [5, 5], ...(half > 0 ? { loadKg: half } : {}), cue: RAMP_CUE })]
  }
  if (item.loadKg === 'calibrate') {
    return [baseWarm(item, { sets: full ? 2 : 1, reps: [6, 8], loadKg: 'calibrate', restSec: 30 })]
  }
  const hi = item.reps?.[1] ?? 8
  // the rung below takes about 80% of the working reps; the same move about half, never fewer than two
  const w = Math.max(easier ? 3 : 2, Math.min(8, Math.round(hi * (easier ? 0.8 : 0.5))))
  return [baseWarm(item, { sets: full ? 2 : 1, reps: [Math.max(1, w - 1), w], restSec: 30 }, easier)]
}

/**
 * Warm-ups for a day's lifts, by index of the lift they come before. The first skill or main lift gets the full ramp;
 * a later lift of another pattern gets a short one (a lift that starts cold is how people get hurt). At most three.
 */
export function warmupRamps(lifts: readonly WarmLift[]): Map<number, PlannedExercise[]> {
  const out = new Map<number, PlannedExercise[]>()
  const warmed = new Set<Pattern>()
  lifts.forEach((l, i) => {
    if (l.item.role !== 'skill' && l.item.role !== 'main') return
    if (warmed.size >= 3 || warmed.has(l.pattern)) return
    out.set(i, rampFor(l, warmed.size === 0 ? 'full' : 'short'))
    warmed.add(l.pattern)
  })
  return out
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Choosing moves from the coach pool: equipment, limits, ladder rungs and balance (docs/COACH.md 4.3).
import type { Ladder } from '../../data/catalog/types'
import type {
  Archetype, Assessment, BodyArea, Equipment, Goal, Level, MuscleGroup, Pattern, PoolMove, Role,
} from '../types'
import type { Rng } from './rng'
import { carefulExcludedPatterns } from '../rules/careful'

export const BODYWEIGHT_EQUIPMENT = new Set<string>(['none', 'pullup_bar', 'rings', 'dip_bars', 'box', 'bench', 'bands', 'jump_rope'])
const ALL_EQUIPMENT: Equipment[] = [
  'none', 'pullup_bar', 'rings', 'dip_bars', 'bench', 'box', 'bands', 'jump_rope', 'dumbbells', 'kettlebell',
  'barbell', 'rack', 'cable', 'machines', 'treadmill', 'bike', 'rower',
]
const LEVEL_RANK: Record<Level, number> = { beginner: 0, intermediate: 1, advanced: 2 }
const LEVEL_FRACTION: Record<Level, number> = { beginner: 0.15, intermediate: 0.35, advanced: 0.8 }

export function expandEquipment(list: readonly (Equipment | string)[]): Set<string> {
  const out = new Set<string>(['none'])
  for (const e of list) {
    if (e === 'full_gym') ALL_EQUIPMENT.forEach((x) => out.add(x))
    else out.add(e)
  }
  return out
}

export interface Env {
  equipment: Set<string>
  avoid: Set<BodyArea>
  careful: Set<BodyArea>
  /** Patterns a `careful` limit takes out altogether (rules/careful.ts). */
  carefulPatterns: Set<Pattern>
  /** Moves the person never wants (assessment.avoidMoves). */
  avoidMoves: Set<string>
  levelOf: (p: Pattern) => Level
  ladderIndex: (move: PoolMove) => number          // position of a ladder rung, else 0
}

export function makeEnv(assessment: Assessment, ladders: readonly Ladder[], opts: {
  levels?: Partial<Record<Pattern, Level>>; extraAvoid?: Iterable<BodyArea>
} = {}): Env {
  const avoid = new Set<BodyArea>(assessment.limits.filter((l) => l.severity === 'avoid').map((l) => l.area))
  for (const a of opts.extraAvoid ?? []) avoid.add(a)
  const careful = new Set<BodyArea>(assessment.limits.filter((l) => l.severity === 'careful').map((l) => l.area))
  const byId = new Map(ladders.map((l) => [l.id, l]))
  return {
    equipment: expandEquipment(assessment.equipment),
    avoid,
    careful,
    carefulPatterns: carefulExcludedPatterns(careful),
    avoidMoves: new Set(assessment.avoidMoves ?? []),
    levelOf: (p) => opts.levels?.[p] ?? assessment.level,
    ladderIndex: (m) => {
      if (!m.ladder) return 0
      const i = byId.get(m.ladder.id)?.steps.findIndex((s) => s.key === m.ladder!.stepKey) ?? -1
      return i < 0 ? 0 : i
    },
  }
}

export const isBodyweight = (m: PoolMove): boolean =>
  (m.measure === 'reps' || m.measure === 'hold' || m.measure === 'duration') && m.equipment.every((e) => BODYWEIGHT_EQUIPMENT.has(e))

export function isUsable(m: PoolMove, env: Env, level: Level): boolean {
  if (!m.equipment.every((e) => e === 'none' || env.equipment.has(e))) return false
  if (m.stresses.some((s) => env.avoid.has(s))) return false
  if (env.carefulPatterns.has(m.pattern) || env.avoidMoves.has(m.id)) return false
  if (!m.ladder && m.minLevel && LEVEL_RANK[m.minLevel] > LEVEL_RANK[level]) return false
  return true
}
export const isCareful = (m: PoolMove, env: Env): boolean => m.stresses.some((s) => env.careful.has(s))

/** A ladder chain (all usable rungs of one ladder in one pattern, easiest first) or a standalone move. */
export interface Family { key: string; moves: PoolMove[]; ladderId?: string }

export function buildFamilies(pool: readonly PoolMove[], env: Env, pred: (m: PoolMove) => boolean): Family[] {
  const by = new Map<string, Family>()
  for (const m of pool) {
    if (!pred(m) || !isUsable(m, env, env.levelOf(m.pattern))) continue
    const key = m.ladder ? `${m.ladder.id}|${m.pattern}` : m.id
    const f = by.get(key) ?? { key, moves: [], ladderId: m.ladder?.id }
    f.moves.push(m)
    by.set(key, f)
  }
  const out = [...by.values()]
  for (const f of out) f.moves.sort((a, b) => env.ladderIndex(a) - env.ladderIndex(b))
  return out.sort((a, b) => (a.key < b.key ? -1 : 1))              // stable base order before seeded jitter
}

/** Pool ids of the moves an assessment has benchmarks for. */
export function benchmarkIds(pool: readonly PoolMove[], a: Assessment): Set<string> {
  const out = new Set<string>()
  for (const b of a.benchmarks) {
    const m = resolveMove(pool, b.moveId)
    if (m) out.add(m.id)
  }
  return out
}

export function resolveMove(pool: readonly PoolMove[], ref: string): PoolMove | undefined {
  return pool.find((m) => m.id === ref) ?? pool.find((m) => m.catalogId === ref) ?? pool.find((m) => m.ladder?.stepKey === ref)
}

export interface RungInput {
  level: Level
  role: Role
  repsHi: number
  assessment: Assessment
  pool: readonly PoolMove[]
  currentMoveId?: string                 // the rung the user is on now (from history or coach state)
  capMoveId?: string                     // goal skill target: never go above it
}

/** Choose the user's rung on a chain: current rung, else benchmark, else level. */
export function pickRung(f: Family, o: RungInput): PoolMove {
  let moves = f.moves
  if (o.capMoveId) {
    const i = moves.findIndex((m) => m.id === o.capMoveId)
    if (i >= 0) moves = moves.slice(0, i + 1)
  }
  const cur = o.currentMoveId ? moves.findIndex((m) => m.id === o.currentMoveId) : -1
  if (cur >= 0) return moves[cur]!
  const last = moves.length - 1
  let idx: number | undefined
  for (const b of o.assessment.benchmarks) {
    const mv = resolveMove(o.pool, b.moveId)
    const at = mv ? moves.findIndex((m) => m.id === mv.id) : -1
    if (at < 0) continue
    idx = at
    if (b.reps != null) {
      let n = b.reps
      while (n > o.repsHi * 1.5 && idx < last) { idx += 1; n *= 0.4 }
    } else if (b.holdSec != null) {
      if (b.holdSec >= 90) idx = Math.min(last, idx + 2)
      else if (b.holdSec >= 60) idx = Math.min(last, idx + 1)
    }
    break
  }
  if (idx === undefined) {
    // no benchmark: stay off skill rungs (handstand push-ups, muscle-ups) unless the level or the role asks for them
    const open = o.level !== 'advanced' && o.role !== 'skill' ? moves.filter((m) => !m.skill) : moves
    const use = open.length ? open : moves
    return use[Math.max(0, Math.min(use.length - 1, Math.round(LEVEL_FRACTION[o.level] * (use.length - 1))))]!
  }
  return moves[Math.max(0, Math.min(last, idx))]!
}

export interface Spec { pattern?: Pattern; group?: MuscleGroup; role: Role; ladderId?: string }

export interface ScoreCtx {
  archetype: Archetype
  goal: Goal
  tally: Record<MuscleGroup, number>
  target: Record<MuscleGroup, number>
  usedFamilies: Map<string, number>        // family key -> times chosen in the block
  templateFamilies: Set<string>            // families already in this template
  avoidMoves: Set<string>                  // rotated out
  benchmarkIds?: ReadonlySet<string>       // moves the user gave a benchmark for: their family is the one they train
  favourites?: ReadonlySet<string>         // moves the person likes: their family is picked first when it fits
  rng: Rng
}

export function scoreFamily(f: Family, rep: PoolMove, spec: Spec, level: Level, c: ScoreCtx): number {
  let s = 0
  const bw = isBodyweight(rep)
  const loaded = !bw && (rep.measure === 'load_reps')
  switch (c.archetype) {
    case 'calisthenics': s += bw ? 3 : -1; break
    case 'strength': s += loaded ? 2 + (rep.equipment.includes('barbell') ? 1 : 0) : 0; break
    case 'hypertrophy': s += loaded ? 2 + (rep.equipment.includes('dumbbells') || rep.equipment.includes('machines') || rep.equipment.includes('cable') ? 1 : 0) : 0.5; break
    case 'hybrid': s += loaded ? 1 : 0.5; break
    case 'endurance': s += bw ? 1 : 0; break
    case 'general': s += bw && level === 'beginner' ? 1 : 0.5; break
  }
  if (spec.role === 'main' || spec.role === 'skill') s += (level === 'beginner' ? -0.5 : 0.5) * rep.fatigue
  else if (spec.role === 'accessory') s -= Math.max(0, rep.fatigue - 2)
  if (rep.measure === 'load_reps' && f.moves.length === 1) s += 0.2
  if (rep.fallback) s -= 6
  for (const g of c.goal.emphasis ?? []) if (rep.primary.includes(g)) s += 1.5
  for (const g of rep.primary) {
    const t = c.target[g] || 1
    s += 0.5 * Math.max(0, (t - c.tally[g]) / t)
  }
  const used = c.usedFamilies.get(f.key) ?? 0
  s -= 2 * used
  if (c.templateFamilies.has(f.key)) s -= 4
  if (f.moves.some((m) => c.avoidMoves.has(m.id))) s -= 10
  if (f.moves.some((m) => c.benchmarkIds?.has(m.id))) s += 1.5
  if (f.moves.some((m) => c.favourites?.has(m.id))) s += 3
  s += c.rng.next() * 0.5
  return s
}

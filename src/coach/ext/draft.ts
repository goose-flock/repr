// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// "Draft a session". The model names the moves and their roles; the engine does the rest:
// sets, reps, rest, the warm-up ramps and the loads come from the same builders the generator uses, the session is fitted to
// the minutes, and every number the person typed is used as given. A typed load above the safe step from the person's best
// still makes a session, with a warning ("Above your usual jump"); the engine never produces such a jump itself.
import type { Ladder } from '../../data/catalog/types'
import type {
  Assessment, BodyArea, CoachState, Pattern, Performance, PlannedExercise, PoolMove, Program, Role, SessionPlan,
} from '../types'
import type { ChangeRequest, DraftFocus, DraftMove } from '../m2'
import { buildExercise, warmupRamps } from '../generate/exercise'
import { hashSeed, toHex } from '../generate/rng'
import { isCareful, isUsable, makeEnv } from '../generate/select'
import { estimateSeconds, fitToBudget, type FitEntry } from '../generate/time'
import { explain } from '../generate/text'
import { isSafeLoadJump } from '../rules/progress'
import { equipmentWords } from './describe'
import { bestsOf, fmtBest, type WeightUnit } from './preview'

export type DraftRequest = Extract<ChangeRequest, { kind: 'draft' }>

/** The patterns a guided workout trains for a focus (a rest day asked for "upper"). */
export const FOCUS_DRAFT_PATTERNS: Record<DraftFocus, Pattern[]> = {
  upper: ['h_push', 'v_push', 'h_pull', 'v_pull', 'core'],
  lower: ['squat', 'hinge', 'lunge', 'core'],
  full: ['squat', 'hinge', 'h_push', 'h_pull', 'v_pull', 'v_push', 'core'],
  push: ['h_push', 'v_push'],
  pull: ['h_pull', 'v_pull', 'core'],
  legs: ['squat', 'hinge', 'lunge', 'core'],
  core: ['core', 'carry'],
  conditioning: ['conditioning', 'core'],
}

export interface DraftInput {
  pool: readonly PoolMove[]
  ladders: readonly Ladder[]
  /** The program as the person has shaped it (overrides applied). */
  program: Program
  state: CoachState
  history: readonly Performance[]
  /** A time that is the same for the whole day, so the same request builds the same session. */
  now: number
  unit: WeightUnit
  /** Areas kept off today (an `avoid` exclusion from the state, "spare my shoulder today"). */
  spared: readonly BodyArea[]
}
export type DraftResult = { ok: true; plan: SessionPlan; warning?: string } | { ok: false; reason: string }

const PAIN_WINDOW_MS = 14 * 86_400_000
const ROLE_RANK = { skill: 0, main: 1, accessory: 2, conditioning: 3, warmup: 4 } as const
const LOWER: Pattern[] = ['squat', 'hinge', 'lunge']

const applyUser = (it: PlannedExercise, u: DraftMove['user']): void => {
  if (!u) return
  if (u.sets !== undefined) it.sets = Math.max(1, Math.min(10, Math.round(u.sets)))
  if (u.reps !== undefined) it.reps = [Math.round(u.reps), Math.round(u.reps)]
  if (u.loadKg !== undefined) it.loadKg = u.loadKg
}

/**
 * "Above your usual jump; best is ...": the first of `loads` that is a bigger step up from the person's best than the
 * coach allows for that lift. Drafts and plan_program anchors share it, so both warn the same way.
 */
export function jumpWarning(
  loads: readonly { moveId: string; loadKg?: number }[],
  i: { pool: readonly PoolMove[]; ladders: readonly Ladder[]; assessment: Assessment; levels?: CoachState['level']; spared?: readonly BodyArea[]; history: readonly Performance[]; unit: WeightUnit },
): string | undefined {
  const gen = makeEnv(i.assessment, i.ladders, { levels: i.levels, extraAvoid: i.spared ?? [] })
  const byId = new Map(i.pool.map((m) => [m.id, m]))
  const bests = bestsOf(i.history)
  for (const l of loads) {
    const best = bests.get(l.moveId)
    const mv = byId.get(l.moveId)
    if (l.loadKg === undefined || !best || !mv) continue
    const region = LOWER.includes(mv.pattern) ? 'lower' : 'upper'
    if (!isSafeLoadJump(best.loadKg, l.loadKg, mv.increment ?? 2.5, region, isCareful(mv, gen))) return `Above your usual jump; best is ${fmtBest(best, i.unit)}`
  }
  return undefined
}

export function buildDraft(req: DraftRequest, i: DraftInput): DraftResult {
  const a = i.program.assessment
  const fail = (reason: string): DraftResult => ({ ok: false, reason })
  const moves = req.moves ?? []
  if (!moves.length) return fail('Name at least one exercise.')
  const gen = makeEnv(a, i.ladders, { levels: i.state.level, extraAvoid: i.spared })
  const byId = new Map(i.pool.map((m) => [m.id, m]))
  const cs = req.constraints ?? []
  const readiness = cs.find((c): c is Extract<typeof c, { kind: 'readiness' }> => c.kind === 'readiness')?.readiness
  const without = cs.flatMap((c) => (c.kind === 'without' ? c.equipment : []))
  const spare = cs.find((c): c is Extract<typeof c, { kind: 'spare' }> => c.kind === 'spare')?.area
  const painful = new Set(Object.values(i.state.moves).filter((m) => m.painAt.length > 0 && Math.max(...m.painAt) >= i.now - PAIN_WINDOW_MS).map((m) => m.moveId))

  const seen = new Set<string>()
  for (const dm of moves) {
    const mv = byId.get(dm.moveId)
    if (!mv) return fail(`${dm.moveId} is not an exercise the coach knows.`)
    if (seen.has(mv.id)) return fail(`${mv.name} is in the list twice.`)
    seen.add(mv.id)
    if (!isUsable(mv, gen, gen.levelOf(mv.pattern)) || painful.has(mv.id)) return fail(`${mv.name} is not usable for you right now. Pick from the usable list.`)
    const missing = mv.equipment.filter((e) => without.includes(e))
    if (missing.length) return fail(`${mv.name} needs ${equipmentWords(missing)}, which is out today.`)
    if (spare && mv.stresses.includes(spare)) return fail(`${mv.name} loads the ${spare.replace('_', ' ')}, which is spared today.`)
    if (dm.user?.loadKg !== undefined && mv.measure !== 'load_reps' && mv.measure !== 'added_load_reps') return fail(`${mv.name} does not take a weight.`)
    if (dm.user?.reps !== undefined && (mv.measure === 'hold' || mv.measure === 'duration' || mv.measure === 'distance')) return fail(`${mv.name} is counted in seconds, not reps.`)
  }

  const budget = req.minutes
  const circuit = budget < 15
  const rirAdd = readiness === 2 || readiness === 1 ? 1 : 0
  const protectedIds = new Set(moves.filter((m) => m.user && Object.keys(m.user).length).map((m) => m.moveId))
  const built = moves.map((dm, index) => {
    const mv = byId.get(dm.moveId)!
    const role: Role = dm.role === 'finisher' ? 'accessory' : dm.role
    const item = buildExercise(mv, {
      archetype: i.program.goal.archetype, level: gen.levelOf(mv.pattern), role, careful: isCareful(mv, gen), week: 1,
      sets: Math.max(1, (role === 'main' || role === 'skill' ? 3 : 2) - (rirAdd ? 1 : 0)), assessment: a, pool: i.pool, history: i.history,
      moveState: i.state.moves[mv.id], rirAdd,
    })
    if (circuit) { item.group = 'circuit'; item.restSec = 20 }
    applyUser(item, dm.user)
    return { dm, mv, item, index, last: dm.role === 'finisher' }
  })
  built.sort((x, y) => ROLE_RANK[x.item.role] - ROLE_RANK[y.item.role] || Number(x.last) - Number(y.last) || x.index - y.index)

  let entries: FitEntry[] = built.map((b) => ({ item: b.item, pattern: b.mv.pattern, primary: b.mv.primary, stresses: b.mv.stresses, ref: b.mv }))
  if (!circuit && budget >= 20) {
    const ramps = warmupRamps(entries.map((e) => ({ item: e.item, pattern: e.pattern })))
    const withWarm: FitEntry[] = []
    entries.forEach((e, k) => {
      for (const w of ramps.get(k) ?? []) withWarm.push({ item: w, pattern: e.pattern, primary: [], stresses: e.stresses })
      withWarm.push(e)
    })
    entries = withWarm
  }
  const res = fitToBudget(entries, { budgetMin: budget, canDrop: (e) => !protectedIds.has(e.item.moveId) })
  const items = res.entries.map((e) => e.item)
  // the person's own numbers are used as given: a fit that cut a set from them does not stand
  for (const it of items) if (it.role !== 'warmup') applyUser(it, moves.find((m) => m.moveId === it.moveId)?.user)

  const warning = jumpWarning(moves.map((dm) => ({ moveId: dm.moveId, loadKg: dm.user?.loadKg })), { ...i, assessment: a, levels: i.state.level, spared: i.spared })

  const plan: SessionPlan = {
    id: `gen-${toHex(hashSeed(i.program.seed, i.now, 'draft', moves.map((m) => m.moveId).join()))}`, source: 'generated', budgetMin: budget,
    estMin: Math.ceil(estimateSeconds(items) / 60), items, explanation: explain('draft'),
  }
  return { ok: true, plan, ...(warning ? { warning } : {}) }
}

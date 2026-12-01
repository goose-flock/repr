// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Guided single-session generator (docs/COACH.md section 5): a workout with no program day. It picks the patterns furthest
// below this week's targets that were not trained hard in the last 48 h, uses the user's current rung and load, applies
// the goal's reps/RIR/rest, then fits the time. Deterministic given the seed and `now`.
import type { Ladder } from '../../data/catalog/types'
import type {
  Assessment, CheckIn, CoachState, Goal, MuscleGroup, Pattern, Performance, PlannedExercise, PoolMove, SessionPlan,
} from '../types'
import { groupLandmarks, MUSCLE_GROUPS, PATTERN_GROUPS } from '../rules/goals'
import { hashSeed, makeRng, toHex } from './rng'
import { benchmarkIds, buildFamilies, isCareful, makeEnv, pickRung, scoreFamily, type Env, type Family, type ScoreCtx, type Spec } from './select'
import { buildExercise, warmupRamps } from './exercise'
import { estimateSeconds, fitToBudget, type FitEntry } from './time'
import { explain, joinNames } from './text'
import { latestRung } from './program'

export interface GenerateContext {
  pool: readonly PoolMove[]
  ladders: readonly Ladder[]
  seed: number
  now?: number                            // ms; defaults to the check-in time, else 0
  history?: readonly Performance[]        // recent performances: last-48h filter and current rungs
  avoid?: readonly string[]               // moves to steer away from (tomorrow's lead lift), a soft penalty
  /** only these patterns (a draft's focus, a retyped day, an away week). Too few usable ones and the usual set comes back. */
  patterns?: readonly Pattern[]
}

const HOUR = 3600 * 1000
const STRENGTH_PATTERNS: Pattern[] = ['squat', 'hinge', 'lunge', 'h_push', 'v_push', 'h_pull', 'v_pull', 'core']
const LOWER: Pattern[] = ['squat', 'hinge', 'lunge']
const PUSH: Pattern[] = ['h_push', 'v_push']
const PULL: Pattern[] = ['h_pull', 'v_pull']
const PAIN_WINDOW_MS = 14 * 24 * HOUR

const zeroGroups = (): Record<MuscleGroup, number> => Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, 0])) as Record<MuscleGroup, number>

export function generateSession(
  goal: Goal, assessment: Assessment, state: CoachState, before: CheckIn | undefined, ctx: GenerateContext,
): SessionPlan {
  const now = ctx.now ?? before?.at ?? 0
  const arch = goal.archetype
  const history = ctx.history ?? []
  const rng = makeRng(hashSeed(ctx.seed, 'session', now))
  const exclusions = state.exclusions.filter((e) => e.until == null || e.until > now).map((e) => e.area)
  const env = makeEnv(assessment, ctx.ladders, { levels: state.level, extraAvoid: exclusions })
  const budget = Math.max(5, Math.min(assessment.minutesPerSession, before?.timeAvailableMin ?? Infinity))
  const shortened = budget < assessment.minutesPerSession
  const readiness = before?.readiness
  const sore = new Set<MuscleGroup>(before?.soreness ?? [])
  const painful = new Set(Object.values(state.moves)
    .filter((m) => m.painAt.length > 0 && Math.max(...m.painAt) >= now - PAIN_WINDOW_MS).map((m) => m.moveId))
  const usable = (m: PoolMove) => !painful.has(m.id)
  const id = (tag: string) => `gen-${toHex(hashSeed(ctx.seed, now, tag, budget))}`

  // readiness 1: recovery instead of lifting (4.5), when the pool has mobility work
  if (readiness === 1) {
    const rec = recoverySession(ctx, env, usable, budget, rng.shuffle.bind(rng), id('recovery'))
    if (rec) return rec
  }

  const target = zeroGroups()
  const done = zeroGroups()
  const emph = (goal.emphasis ?? []).slice(0, 2)
  for (const g of MUSCLE_GROUPS) {
    target[g] = state.weeklySets?.[g]?.target || groupLandmarks(arch, assessment.level, g, emph.includes(g)).start
    done[g] = state.weeklySets?.[g]?.done ?? 0
  }
  const recent = new Set<Pattern>()
  for (const p of history) {
    if (p.at < now - 48 * HOUR || p.at > now) continue
    const m = ctx.pool.find((x) => x.id === p.moveId)
    if (m && (m.fatigue >= 2 || p.planned.role === 'main' || p.planned.role === 'skill')) recent.add(m.pattern)
  }

  // candidate patterns with at least one usable family
  const familiesOf = (pattern: Pattern): Family[] => buildFamilies(ctx.pool, env, (m) => m.pattern === pattern && usable(m))
  const deficit = (p: Pattern): number => {
    const gs = PATTERN_GROUPS[p].primary
    return gs.length ? gs.reduce((a, g) => a + Math.max(0, target[g] - done[g]) / Math.max(1, target[g]), 0) / gs.length : 0
  }
  const universe = (): readonly Pattern[] => (ctx.patterns?.length ? ctx.patterns : STRENGTH_PATTERNS)
  let universeOf = universe().filter((p) => familiesOf(p).length > 0)
  if (ctx.patterns?.length && universeOf.length < 2) universeOf = STRENGTH_PATTERNS.filter((p) => familiesOf(p).length > 0)
  const cand = universeOf
    .map((p) => ({ p, d: deficit(p) + rng.next() * 0.05 }))
    .sort((a, b) => b.d - a.d)
  const isSore = (p: Pattern) => PATTERN_GROUPS[p].primary.length > 0 && PATTERN_GROUPS[p].primary.every((g) => sore.has(g))
  // Patterns trained hard in the last 48 h stay out. Only when too few are left to build a session do the ones trained
  // longest ago come back, and then as light accessory work.
  const lastHit = new Map<Pattern, number>()
  for (const p of history) {
    if (p.at < now - 48 * HOUR || p.at > now) continue
    const m = ctx.pool.find((x) => x.id === p.moveId)
    if (m && (m.fatigue >= 2 || p.planned.role === 'main' || p.planned.role === 'skill')) lastHit.set(m.pattern, Math.max(lastHit.get(m.pattern) ?? 0, p.at))
  }
  let ordered = cand.map((c) => c.p).filter((p) => !recent.has(p) && !isSore(p))
  const light = new Set<Pattern>()
  if (ordered.length < 2) {
    const back = cand.map((c) => c.p).filter((p) => !ordered.includes(p) && !isSore(p))
      .sort((a, b) => (lastHit.get(a) ?? 0) - (lastHit.get(b) ?? 0))
    for (const p of back) { if (ordered.length >= 2) break; ordered.push(p); light.add(p) }
  }
  if (ordered.length < 2) ordered = cand.map((c) => c.p)

  // circuit under 15 minutes
  const circuit = budget < 15
  const itemsFor = (b: number): number => (b < 15 ? Math.min(4, Math.max(2, Math.floor(b / 3))) : Math.max(2, Math.min(7, Math.floor((b - 5) / 6.5))))
  const nItems = itemsFor(budget)
  const chosen = pickPatterns(ordered, nItems, goal.archetype)

  // skill work first when the goal has one and the session is long enough
  const skillMove = goal.skill
    ? ctx.pool.find((m) => m.ladder?.id === goal.skill!.ladderId && m.ladder?.stepKey === goal.skill!.stepKey)
    : undefined
  const withSkill = !!skillMove && !circuit && budget >= 30 && !recent.has(skillMove.pattern) && familiesOf(skillMove.pattern).length > 0 && usable(skillMove)

  const usedFamilies = new Map<string, number>()
  const templateFamilies = new Set<string>()
  const tally = { ...done }
  const score: ScoreCtx = {
    archetype: arch, goal, tally, target, usedFamilies, templateFamilies, avoidMoves: new Set(ctx.avoid ?? []), rng, benchmarkIds: benchmarkIds(ctx.pool, assessment),
    ...(assessment.favourites?.length ? { favourites: new Set(assessment.favourites) } : {}),
  }
  const rirAdd = readiness === 2 ? 1 : 0
  const entries: FitEntry[] = []
  const mainCount = nItems >= 5 ? 3 : 2
  const easierOf = new Map<string, PoolMove>()
  const mkEntry = (move: PoolMove, role: Spec['role'], sets: number, family: Family): FitEntry => {
    const sorePenalty = move.primary.some((g) => sore.has(g)) ? 1 : 0
    const item = buildExercise(move, {
      archetype: arch, level: env.levelOf(move.pattern), role, careful: isCareful(move, env), week: 1,
      sets: Math.max(1, sets - (readiness === 2 ? 1 : 0) - sorePenalty), assessment, pool: ctx.pool, history,
      moveState: state.moves[move.id], rirAdd,
    })
    if (circuit) { item.group = 'circuit'; item.restSec = 20 }
    for (const g of move.primary) tally[g] += item.sets
    usedFamilies.set(family.key, (usedFamilies.get(family.key) ?? 0) + 1)
    templateFamilies.add(family.key)
    const at = family.moves.findIndex((m) => m.id === move.id)
    if (at > 0) easierOf.set(move.id, family.moves[at - 1]!)
    return { item, pattern: move.pattern, primary: move.primary, stresses: move.stresses, ref: move }
  }
  const pick = (pattern: Pattern, role: Spec['role'], skill = false): FitEntry | undefined => {
    const fams = familiesOf(pattern).filter((f) => !skill || f.ladderId === goal.skill!.ladderId)
    let best: { f: Family; m: PoolMove; s: number } | undefined
    for (const f of fams) {
      const m = pickRung(f, {
        level: env.levelOf(pattern), role, repsHi: role === 'skill' ? 5 : role === 'main' ? 8 : 12, assessment, pool: ctx.pool,
        currentMoveId: currentRung(f, state, history), capMoveId: skill ? skillMove?.id : undefined,
      })
      const s = scoreFamily(f, m, { pattern, role }, env.levelOf(pattern), score)
      if (!best || s > best.s) best = { f, m, s }
    }
    if (!best) return undefined
    const sets = circuit ? 2 : role === 'main' ? 3 : role === 'skill' ? 3 : 2
    return mkEntry(best.m, role, sets, best.f)
  }

  if (withSkill) { const e = pick(skillMove!.pattern, 'skill', true); if (e) entries.push(e) }
  chosen.slice(0, withSkill ? nItems - 1 : nItems).forEach((p, i) => {
    const role = p === 'conditioning' ? 'conditioning' : p === 'core' || circuit || light.has(p) ? 'accessory' : i < mainCount ? 'main' : 'accessory'
    const e = pick(p, role)
    if (e) entries.push(e)
  })
  // order: skill, mains (hardest first), accessories; the circuit keeps its order
  if (!circuit) {
    const rank = { skill: 0, main: 1, accessory: 2, conditioning: 3, warmup: 4 } as const
    entries.sort((a, b) => rank[a.item.role] - rank[b.item.role] ||
      (a.item.role === 'main' ? (b.ref as PoolMove).fatigue - (a.ref as PoolMove).fatigue : 0))
    if (budget >= 20) {
      const ramps = warmupRamps(entries.map((e) => ({ item: e.item, pattern: e.pattern, easier: easierOf.get((e.ref as PoolMove).id) })))
      const withWarm: FitEntry[] = []
      entries.forEach((e, i) => {
        for (const w of ramps.get(i) ?? []) withWarm.push({ item: w, pattern: e.pattern, primary: [], stresses: e.stresses })
        withWarm.push(e)
      })
      entries.splice(0, entries.length, ...withWarm)
    }
  }

  const res = fitToBudget(entries, { budgetMin: Math.floor(budget) })
  const items = res.entries.map((e) => e.item)
  const plan: SessionPlan = {
    id: id(chosen.join()), source: 'generated', budgetMin: Math.floor(budget),
    estMin: Math.ceil(estimateSeconds(items) / 60), items,
  }
  const fullN = itemsFor(assessment.minutesPerSession)
  const picked = new Set(items.filter((it) => it.role !== 'warmup').map((it) => it.moveId)).size
  const cut = [
    shortened && picked < fullN ? `${picked} exercise${picked === 1 ? '' : 's'} instead of ${fullN}` : '',
    res.dropped.filter((e) => e.ref).length ? `dropped ${joinNames(res.dropped.filter((e) => e.ref).slice(0, 2).map((e) => (e.ref as PoolMove).name))}` : '',
    res.setsCut ? `cut ${res.setsCut} set${res.setsCut > 1 ? 's' : ''}` : '',
  ].filter(Boolean).join(', ')
  if (readiness === 2) plan.explanation = explain('readiness_low', { readiness: 2 })
  else if (sore.size) plan.explanation = explain('soreness', { groups: joinNames([...sore]) })
  else if (shortened || cut) plan.explanation = explain('time_short', { budget: Math.floor(budget), cut: cut || 'planned for the time you have' })
  return plan
}

/** Greedy pick by deficit with limits: at most 2 lower-body patterns, 1 of squat/lunge, push and pull within 1 of each other. */
function pickPatterns(ordered: Pattern[], n: number, arch: Goal['archetype']): Pattern[] {
  const out: Pattern[] = []
  const ok = (p: Pattern, strict: boolean): boolean => {
    if (!strict) return true
    if (LOWER.includes(p) && out.filter((x) => LOWER.includes(x)).length >= 2) return false
    if ((p === 'squat' || p === 'lunge') && out.some((x) => x === 'squat' || x === 'lunge')) return false
    const push = out.filter((x) => PUSH.includes(x)).length
    const pull = out.filter((x) => PULL.includes(x)).length
    if (PUSH.includes(p) && push > pull) return false
    if (PULL.includes(p) && pull > push + 1) return false
    return true
  }
  for (const strict of [true, false]) {
    for (const p of ordered) {
      if (out.length >= n) break
      if (!out.includes(p) && ok(p, strict)) out.push(p)
    }
  }
  if (n >= 4 && !out.includes('core') && ordered.includes('core') && arch !== 'endurance') out[out.length - 1] = 'core'
  return out
}

function currentRung(f: Family, state: CoachState, history: readonly Performance[]): string | undefined {
  const fromHistory = latestRung(history, f)
  if (fromHistory) return fromHistory
  if (f.moves.length < 2) return undefined
  const withState = f.moves.filter((m) => state.moves[m.id])
  return withState.length ? withState[withState.length - 1]!.id : undefined      // the highest rung the coach has state for
}

function recoverySession(
  ctx: GenerateContext, env: Env, usable: (m: PoolMove) => boolean, budget: number,
  shuffle: <T>(xs: readonly T[]) => T[], id: string,
): SessionPlan | undefined {
  const mob = ctx.pool.filter((m) => m.pattern === 'mobility' && usable(m) && !isCareful(m, env) && m.equipment.every((e) => e === 'none' || env.equipment.has(e)))
  if (mob.length < 2) return undefined
  const minutes = Math.floor(Math.min(20, budget))
  const items: PlannedExercise[] = shuffle(mob).slice(0, 6).map((m) => ({
    moveId: m.id, role: 'accessory' as const, sets: 2, holdSec: 40, rir: 5, restSec: 15,
    ...(m.catalogId ? { catalogId: m.catalogId } : {}), ...(m.cue ? { cue: m.cue } : {}), ...(m.unilateral ? { unilateral: true } : {}),
  }))
  const entries: FitEntry[] = items.map((item) => ({ item, pattern: 'mobility' as const, primary: [], stresses: [] }))
  const res = fitToBudget(entries, { budgetMin: minutes })
  const out = res.entries.map((e) => e.item)
  return {
    id, source: 'generated', budgetMin: minutes, estMin: Math.ceil(estimateSeconds(out) / 60), items: out,
    explanation: explain('recovery', { minutes }),
  }
}

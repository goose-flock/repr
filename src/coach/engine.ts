// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The coach engine (docs/COACH.md section 3): the seven entry points, pure, wired from the modules.
//   generate/  builds blocks, days and guided sessions        adapt/  turns logs and taps into changes
//   rules/     the numbers both of them use                    pool.ts / ladders.ts  what the engine may prescribe
// Everything here is a function of its arguments: the same goal, assessment, logs and seed give the same plans.
// Nothing is mutated (the simulator hands in frozen inputs), and nothing reads a clock: `now` comes from the caller or
// from the newest log entry.
import type { Ladder } from '../data/catalog/types'
import type {
  Adaptation, Assessment, Block, CheckIn, CoachState, Explanation, FatigueSignal, Goal, Level, MoveState, MuscleGroup,
  Pattern, Performance, PlannedExercise, PoolMove, Program, RunPlan, RunResult, SessionPlan,
} from './types'
import { COACH_LADDERS } from './ladders'
import { POOL } from './pool'
import {
  adaptToday, adaptWeek as adaptWeekly, makeEnv,
  type AdaptEnv, type AdaptOpts, type MoveInfo,
} from './adapt'
import { assessFatigue, fatigueEventsFrom, mergeSignals, triggerLabel } from './adapt/fatigue'
import { explain as explainAdapt } from './adapt/explain'
import { evaluateSession } from './adapt/session'
import { isDeloadPerf } from './adapt/move'
import { adaptWeek as weekPass } from './adapt/week'
import {
  carryFromBlock, createProgram as generateProgram, estimateMinutes as estimateMinutesOf, fitToBudget, generateBlock,
  generateSession as generateGuided,
} from './generate'
import type { FitEntry } from './generate/time'
import { buildExercise, warmupRamps, type WeekIdx } from './generate/exercise'
import { buildFamilies, isCareful, isUsable, makeEnv as makeGenEnv } from './generate/select'
import { hashSeed } from './generate/rng'
import { explain as explainGenerated } from './generate/text'
import {
  DELOAD_RIR_ADD, DELOAD_SET_FACTOR, MUSCLE_GROUPS, groupLandmarks, levelFromHold, levelFromLadder, levelFromRelativeLoad,
  nextBlockStart,
} from './rules/goals'

export const DAY_MS = 86_400_000
export const WEEK_MS = 7 * DAY_MS
const HOUR_MS = 3_600_000
const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced']
const PATTERNS: Pattern[] = [
  'squat', 'hinge', 'lunge', 'h_push', 'v_push', 'h_pull', 'v_pull', 'core', 'carry', 'jump', 'conditioning', 'mobility',
]
const LOWER_PATTERNS: Pattern[] = ['squat', 'hinge', 'lunge', 'jump']

export type TodayPlan = SessionPlan | RunPlan | { rest: Explanation }

/**
 * Minutes east of UTC: a fixed number, or a function of the instant so daylight saving time is followed (the app passes
 * `deviceUtcOffset`, the phone's own zone). Weekdays and week boundaries are local calendar days in this offset.
 */
export type UtcOffset = number | ((t: number) => number)

export interface EngineConfig {
  pool?: readonly PoolMove[]
  ladders?: readonly Ladder[]
  /** Minutes east of UTC, fixed or per instant (DST). Default 0 (UTC): the simulator and the engine tests run in UTC. */
  utcOffsetMin?: UtcOffset
}

/** The phone's own zone, DST included: what the app passes as `utcOffsetMin`. */
export const deviceUtcOffset = (t: number): number => -new Date(t).getTimezoneOffset()

export interface CreateProgramInput {
  goal: Goal
  assessment: Assessment
  history: Performance[]
  pool?: readonly PoolMove[]
  ladders?: readonly Ladder[]
  seed: number
  startedAt?: number
}

export interface GuidedOpts { seed?: number; now?: number; history?: readonly Performance[]; avoid?: readonly string[]; patterns?: readonly Pattern[] }

export interface Engine {
  /** The pool this engine programs from. */
  readonly pool: readonly PoolMove[]
  /** The ladders it programs from; optional so test doubles need not carry them. */
  readonly ladders?: readonly Ladder[]
  createProgram(i: CreateProgramInput): Program
  deriveState(program: Program, history: Performance[], runs: RunResult[], checkIns: CheckIn[]): CoachState
  planToday(program: Program, state: CoachState, before?: CheckIn, now?: number): TodayPlan
  generateSession(goal: Goal, assessment: Assessment, state: CoachState, before?: CheckIn, opts?: GuidedOpts): SessionPlan
  adaptAfterSession(program: Program, state: CoachState, perf: Performance[], checkIns: CheckIn[]): Adaptation[]
  adaptWeek(program: Program, state: CoachState): Adaptation[]
  nextBlock(program: Program, state: CoachState): Block
  estimateMinutes(plan: SessionPlan): number
}

// ---- small helpers -------------------------------------------------------------------------------------------------

const creditOf = (m: PoolMove, sets: number, into: Record<MuscleGroup, number>) => {
  for (const g of m.primary) into[g] += sets
  for (const g of m.secondary) into[g] += sets * 0.5
}
const zeroGroups = (): Record<MuscleGroup, number> => Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, 0])) as Record<MuscleGroup, number>
const upLevel = (l: Level): Level => LEVELS[Math.min(2, LEVELS.indexOf(l) + 1)]!
const maxLevel = (a: Level, b: Level): Level => (LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b)

export function infoOfPool(m: PoolMove): MoveInfo {
  const hold = m.measure === 'hold'
  return {
    id: m.id, name: m.name.toLowerCase(), pattern: m.pattern,
    measure: hold ? 'hold' : m.measure === 'duration' || m.measure === 'distance' ? 'duration'
      : m.measure === 'load_reps' || m.measure === 'added_load_reps' ? 'load' : 'bodyweight',
    region: LOWER_PATTERNS.includes(m.pattern) ? 'lower' : 'upper',
    incrementKg: m.increment ?? 2.5, stresses: m.stresses, fatigueCost: m.fatigue, primary: m.primary, secondary: m.secondary,
    ...(m.ladder ? { ladder: { ...m.ladder } } : {}),
    ...(hold ? { holdTargetSec: m.skill ? 30 : 60, startHoldSec: m.skill ? 10 : 20 } : {}),
    canAddLoad: false, equipment: m.equipment,
  }
}

/** Rungs of one ladder that are about equally hard: moving between them is not a climb. */
const SAME_LEVEL: [string, string][] = [['ring-pull-up', 'pull-up']]

export type OffsetFn = (t: number) => number
export const offsetFn = (o: UtcOffset | undefined): OffsetFn => (typeof o === 'function' ? o : () => o ?? 0)

/** The local calendar day number of `t` (days since 1970-01-01 in the offset in force at `t`). */
export const localDay = (t: number, off: OffsetFn): number => Math.floor((t + off(t) * 60_000) / DAY_MS)

/** Monday 00:00 local time on or before `t`. With DST the offset is read at that Monday, not at `t`. */
export function weekStartOf(t: number, off: OffsetFn): number {
  const day = localDay(t, off)
  const weekday = (day + 3) % 7                                  // 1970-01-01 was a Thursday; 0 = Monday
  const wall = (day - weekday) * DAY_MS                          // Monday 00:00 on the wall clock, as if it were UTC
  const guess = wall - off(t) * 60_000
  return wall - off(guess) * 60_000
}
export const weekdayOf = (t: number, off: OffsetFn): number => (localDay(t, off) + 3) % 7
/** Calendar weeks from the week that starts at `origin` (a local Monday 00:00) to the week that holds `t`; negative before it. */
export const weekIndex = (origin: number, t: number, off: OffsetFn): number => Math.floor((localDay(t, off) - localDay(origin, off)) / 7)
/** Local Monday 00:00 of week `w` counted from `origin`. Not origin + w x 7 days, which is an hour off across a DST change. */
export const weekStartAt = (origin: number, w: number, off: OffsetFn): number => weekStartOf(origin + w * WEEK_MS + 3 * DAY_MS, off)

/**
 * The program week (0-based, local calendar weeks from the Monday the program starts on) that `now` falls in. The API
 * layer (index.ts) uses it to decide when to add a block, so it counts weeks exactly as planToday does.
 */
export function programWeekOf(startedAt: number, now: number, offset?: UtcOffset): number {
  const off = offsetFn(offset)
  return Math.max(0, weekIndex(weekStartOf(startedAt, off), now, off))
}

// ---- the engine ----------------------------------------------------------------------------------------------------

/** Planned run minutes of an absolute week (the last block repeats if the program has not been extended yet). */
function plannedRunMinutes(program: Program, w: number): number {
  const b = program.blocks[Math.min(Math.floor(w / 4), program.blocks.length - 1)]!
  const wk = b.weeks[w % 4]
  return wk ? wk.days.reduce((a, d) => a + (d.run?.durationSec ?? 0), 0) / 60 : 0
}

/** What a performance is compared on: the role, load, rung, reps in reserve and sets, so a lighter or longer session is not a "drop". */
const meanKey = (p: Performance): { mean: number; key: string } | undefined =>
  p.planned.reps && p.sets.length && !isDeloadPerf(p) && !p.planned.reduced
    ? {
      mean: p.sets.reduce((a, x) => a + (x.reps ?? 0), 0) / p.sets.length,
      key: `${p.planned.role}|${typeof p.planned.loadKg === 'number' ? p.planned.loadKg : ''}|${p.planned.ladder?.stepKey ?? ''}|${p.planned.rir}|${p.planned.sets}`,
    }
    : undefined

/** Moves that did fewer reps per set than last time at the same weight, rung, effort and sets (down 5% or more). */
function dropCount(moves: Record<string, MoveState>, perf: readonly Performance[]): number {
  let n = 0
  for (const p of perf) {
    const now = meanKey(p)
    const before = moves[p.moveId]?.lastMean
    if (now && before && before.key === now.key && now.mean < before.mean * 0.95) n++
  }
  return n
}

/** Back on a rung after a failed climb: the same rung with a wider rep range, so the next attempt is made from more reps. */
function widened(r: MoveState['repsByRole']): MoveState['repsByRole'] {
  if (!r) return undefined
  return Object.fromEntries(Object.entries(r).map(([role, [lo, hi]]) => [role, [Math.min(lo + 1, 19), Math.min(hi + 2, 20)]])) as MoveState['repsByRole']
}

/** A run day sits in a reactive deload when the middle of that day falls inside a seven-day window that began at one of `reactiveAts`. */
export function inReactiveWindow(dayStart: number, reactiveAts: readonly number[]): boolean {
  const mid = dayStart + DAY_MS / 2
  return reactiveAts.some((t) => mid >= t && mid < t + WEEK_MS)
}

/**
 * Share of each week's planned run minutes the engine prescribes before any reactive deload (4.8). A loading week never
 * plans more than 10% above the best of the last four weeks as prescribed (reactive deload weeks included), and the
 * week after a too-hard or painful run holds that volume instead of growing.
 */
export function runFactors(program: Program, holds: readonly number[], upTo: number, reactiveAts: readonly number[] = [], offMin: UtcOffset = 0): number[] {
  const out: number[] = []
  const prescribed: number[] = []
  const held = new Set(holds)
  const off = offsetFn(offMin)
  const origin = weekStartOf(program.startedAt, off)
  for (let w = 0; w <= upTo; w++) {
    const b = program.blocks[Math.min(Math.floor(w / 4), program.blocks.length - 1)]!
    const week = b.weeks[w % 4]
    const planned = plannedRunMinutes(program, w)
    const deload = week?.kind === 'deload'
    const peak = Math.max(0, ...prescribed.slice(-4))
    let factor = 1
    if (!deload && planned > 0 && peak > 0) factor = Math.min(planned, held.has(w) ? peak : peak * 1.1) / planned
    out.push(factor)
    let mins = 0
    for (const d of week?.days ?? []) {
      if (!d.run) continue
      const dayStart = weekStartAt(origin, w, off) + d.weekday * DAY_MS
      mins += (d.run.durationSec / 60) * factor * (!deload && inReactiveWindow(dayStart, reactiveAts) ? 0.7 : 1)
    }
    prescribed.push(mins)
  }
  return out
}

export function createEngine(cfg: EngineConfig = {}): Engine {
  const pool = cfg.pool ?? POOL
  const ladders = cfg.ladders ?? COACH_LADDERS
  const off = offsetFn(cfg.utcOffsetMin)
  const byId = new Map(pool.map((m) => [m.id, m]))
  const infos = pool.map(infoOfPool)
  const ladderIndex = (m: PoolMove): number => (m.ladder ? ladders.find((l) => l.id === m.ladder!.id)?.steps.findIndex((s) => s.key === m.ladder!.stepKey) ?? -1 : -1)
  const poolMove = (id: string): PoolMove | undefined => byId.get(id)
  const rungMove = (ladderId: string, stepKey: string, pattern?: Pattern): PoolMove | undefined =>
    pool.find((m) => m.ladder?.id === ladderId && m.ladder.stepKey === stepKey && (!pattern || m.pattern === pattern))

  // Per-assessment move knowledge, built once per assessment. Ladder steps skip rungs the user cannot do.
  const envCache = new Map<string, { gen: ReturnType<typeof makeGenEnv>; adapt: AdaptEnv }>()
  function envFor(a: Assessment) {
    const key = JSON.stringify([a.equipment, a.limits, a.level])
    const hit = envCache.get(key)
    if (hit) return hit
    const gen = makeGenEnv(a, ladders)
    const usable = (m: PoolMove) => isUsable(m, gen, a.level)
    const base = makeEnv(infos, ladders as Ladder[], { allow: (i) => { const m = poolMove(i.id); return !!m && usable(m) } })
    const chainOf = (m: PoolMove): PoolMove[] => pool
      .filter((x) => x.ladder?.id === m.ladder?.id && x.pattern === m.pattern && usable(x))
      .sort((x, y) => ladderIndex(x) - ladderIndex(y))
    const adapt: AdaptEnv = {
      ...base,
      ladderStep(ladderId, stepKey, delta) {
        const cur = rungMove(ladderId, stepKey)
        if (!cur) return undefined
        const chain = chainOf(cur)
        const here = ladderIndex(cur)
        const next = delta > 0 ? chain.find((x) => ladderIndex(x) > here) : [...chain].reverse().find((x) => ladderIndex(x) < here)
        return next?.ladder?.stepKey
      },
    }
    const out = { gen, adapt }
    envCache.set(key, out)
    return out
  }

  /** Which pool move carries a slot's training now: follow `supersededBy` along rung changes. */
  function currentMoveId(state: Pick<CoachState, 'moves'>, id: string): string {
    const seen = new Set<string>()
    let cur = id
    while (!seen.has(cur)) {
      seen.add(cur)
      const next = state.moves[cur]?.supersededBy
      if (!next || !byId.has(next)) break
      cur = next
    }
    return cur
  }

  /** The state the block builder may continue from: heads of rung chains only. */
  function buildStates(state: Pick<CoachState, 'moves'>): Record<string, MoveState> {
    const out: Record<string, MoveState> = {}
    // `reps` is whatever range the move was first logged with, in whichever role; the per-role ranges are what carry over
    for (const [id, ms] of Object.entries(state.moves)) if (!ms.supersededBy) out[id] = { ...ms, reps: undefined } as unknown as MoveState
    return out
  }

  /** A history the generators can read: the newest performance of every move the state knows, with its load. */
  function historyFrom(state: Pick<CoachState, 'moves'>): Performance[] {
    const out: Performance[] = []
    for (const [id, ms] of Object.entries(state.moves)) {
      if (ms.supersededBy || !ms.lastAt) continue
      const m = byId.get(id)
      const planned: PlannedExercise = { moveId: id, role: 'main', sets: 1, rir: 2, restSec: 60 }
      out.push({
        sessionId: `state-${id}`, at: ms.lastAt, moveId: id, planned,
        sets: [{ ...(typeof ms.loadKg === 'number' ? { loadKg: ms.loadKg } : {}), ...(m?.measure === 'hold' && ms.holdSec ? { holdSec: ms.holdSec } : {}) }],
      })
    }
    return out
  }

  // -- creating a program ---------------------------------------------------------------------------------------------

  function createProgram(i: CreateProgramInput): Program {
    const at = Math.max(0, ...i.assessment.benchmarks.map((b) => b.at))
    const startedAt = i.startedAt ?? (weekStartOf(at, off) < at ? weekStartAt(weekStartOf(at, off), 1, off) : weekStartOf(at, off))
    return generateProgram({
      goal: i.goal, assessment: i.assessment, history: i.history, pool: i.pool ?? pool, ladders: i.ladders ?? ladders,
      seed: i.seed, startedAt, startWeekday: weekdayOf(startedAt, off),
    })
  }

  // -- deriveState ---------------------------------------------------------------------------------------------------

  function deriveState(program: Program, history: Performance[], runs: RunResult[], checkIns: CheckIn[]): CoachState {
    const { adapt: env } = envFor(program.assessment)
    const block = program.blocks[program.blocks.length - 1]!
    const origin = weekStartOf(program.startedAt, off)
    const sorted = [...history].sort((a, b) => a.at - b.at || (a.sessionId < b.sessionId ? -1 : 1))
    const cks = [...checkIns].sort((a, b) => a.at - b.at)
    const lastAt = Math.max(0, ...sorted.map((p) => p.at), ...cks.map((c) => c.at), ...runs.map((r) => r.at))

    let moves: Record<string, MoveState> = {}
    let exclusions: CoachState['exclusions'] = []
    let signals: FatigueSignal[] = []
    let reactiveDeloadAt: number | undefined
    const level = Object.fromEntries(PATTERNS.map((p) => [p, block.levelAtStart])) as Record<Pattern, Level>
    const shell = (): CoachState => ({
      moves, weeklySets: {} as CoachState['weeklySets'], fatigue: { signals, reactiveDeloadAt }, run: { weeklyMinTarget: 0, lastWeekMin: 0 }, exclusions, level,
    })

    // 1. fold sessions in order, with the same function the user's adaptations came from
    const sessions: { id: string; at: number; perf: Performance[] }[] = []
    const index = new Map<string, number>()
    for (const p of sorted) {
      let k = index.get(p.sessionId)
      if (k === undefined) { k = sessions.length; index.set(p.sessionId, k); sessions.push({ id: p.sessionId, at: p.at, perf: [] }) }
      sessions[k]!.perf.push(p)
    }
    let lastSessionAt: number | undefined
    const recentSets: number[] = []
    for (const s of sessions) {
      const now = Math.max(...s.perf.map((p) => p.at))
      // taps for this session may come a moment after its last set
      const window = cks.filter((c) => c.sessionId === s.id || (c.at <= now && now - c.at < WEEK_MS))
      const ev = evaluateSession(program, shell(), s.perf, window, { env, now })
      const moves0 = moves
      const next = { ...moves }
      for (const p of s.perf) {
        const st = ev.moves[p.moveId]
        if (!st) continue
        const prevRung = poolMove(p.moveId)?.ladder
        const role = p.planned.role
        const changed = ev.adaptations.some((a) => a.kind === 'reps' && a.moveId === p.moveId)
        const byRole = { ...(moves[p.moveId]?.repsByRole ?? {}) }
        if (changed) byRole[role] = st.reps
        else if (!byRole[role] && p.planned.reps) byRole[role] = [...p.planned.reps]
        const mk = meanKey(p)
        const upd: MoveState = { ...st, lastAt: p.at, repsByRole: byRole, ...(mk ? { lastMean: mk } : {}) }
        next[p.moveId] = upd
        if (prevRung && st.ladder && st.ladder.stepKey !== prevRung.stepKey) {
          const target = rungMove(st.ladder.id, st.ladder.stepKey, poolMove(p.moveId)!.pattern)
          if (target && target.id !== p.moveId) {
            // a harder rung starts below the old range: one rung up costs several reps, and a start the athlete can hit keeps progress going
            const climbed = ladderIndex(target) > ladderIndex(poolMove(p.moveId)!)
            const lowered = Object.fromEntries(Object.entries(byRole).map(([r, [lo, hi]]) => [r, [Math.max(1, Math.round(lo * 0.5)), Math.max(Math.max(1, Math.round(lo * 0.5)) + 2, Math.round(hi * 0.55))]])) as MoveState['repsByRole']
            // rungs about as hard as each other (the ring pull-up and the bar pull-up) cost no reps
            const sameLevel = SAME_LEVEL.some(([a, b]) => (a === p.moveId && b === target.id) || (b === p.moveId && a === target.id))
            next[p.moveId] = { ...upd, supersededBy: target.id }
            next[target.id] = { ...upd, moveId: target.id, ladder: { ...target.ladder! }, repsByRole: sameLevel ? (moves[target.id]?.repsByRole ?? byRole) : climbed ? (moves[target.id]?.repsByRole ?? lowered) : widened(moves[target.id]?.repsByRole), supersededBy: undefined, scores: [], topStreak: 0, easyStreak: 0 }
          }
        } else if (upd.supersededBy) {
          // an earlier rung change moved on; this move is the head again (for example after stepping back)
          next[p.moveId] = { ...upd, supersededBy: undefined }
        }
      }
      moves = next
      // performance drop (4.7): two or more moves with fewer reps per set than last time at the same weight and rung
      if (dropCount(moves0, s.perf) >= 2) signals = mergeSignals(signals, [{ kind: 'perf_drop', at: now }])
      exclusions = [...exclusions, ...ev.exclusions.filter((e) => !exclusions.some((x) => x.area === e.area && x.until === e.until))]
      lastSessionAt = now
      recentSets.push(s.perf.filter((p) => p.planned.role !== 'warmup').reduce((n, p) => n + p.sets.length, 0))
    }

    // 2. fatigue events from check-ins on days without a session too, then the reactive deload they caused
    // A run's own feel (check-ins right after a runr report) answers to 4.8, which holds the run volume; it is not a hard strength session.
    const fromRun = (c: CheckIn) => c.scope === 'session' && runs.some((r) => c.at >= r.at && c.at - r.at <= 3 * HOUR_MS)
    const cksTrained = cks.filter((c) => !fromRun(c))
    for (const c of cksTrained) {
      const win = cksTrained.filter((x) => x.at <= c.at && c.at - x.at < WEEK_MS)
      signals = mergeSignals(signals, fatigueEventsFrom(win).filter((e) => e.at === c.at))
    }
    signals = [...signals].sort((a, b) => a.at - b.at)
    const reactiveHistory: number[] = []
    for (const t of [...new Set(signals.map((s) => s.at))].sort((a, b) => a - b)) {
      const a = assessFatigue(signals.filter((s) => s.at <= t), t, reactiveDeloadAt)
      if (a.level < 2) continue
      // while two kinds of signal are still active inside the week, the deload goes on: the week is not working as a rest
      reactiveDeloadAt = t
      reactiveHistory.push(t)
    }

    // 3. weekly passes since the block started: set targets (and what they grew by)
    const blockStartWeek = block.index * 4
    const curWeek = Math.max(0, weekIndex(origin, lastAt, off))
    const doneByWeek: Record<MuscleGroup, number>[] = []
    for (let w = 0; w <= curWeek; w++) doneByWeek.push(zeroGroups())
    for (const p of sorted) {
      const w = weekIndex(origin, p.at, off)
      const m = poolMove(p.moveId)
      if (m && w >= 0 && w < doneByWeek.length && p.planned.role !== 'warmup') creditOf(m, p.sets.length, doneByWeek[w]!)
    }
    const targets = zeroGroups()
    for (const g of MUSCLE_GROUPS) targets[g] = block.weeklySetTargets[g]
    const doneHistory: Partial<Record<MuscleGroup, number[]>> = {}
    const state0 = (w: number): CoachState => ({
      ...shell(),
      weeklySets: Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, { target: targets[g], done: doneByWeek[w]![g] }])) as CoachState['weeklySets'],
      weeklyDoneHistory: Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, doneByWeek.slice(Math.max(blockStartWeek, 0), w + 1).map((d) => d[g])])),
    })
    for (let w = Math.max(0, blockStartWeek); w < curWeek; w++) {
      const start = weekStartAt(origin, w, off)
      const end = weekStartAt(origin, w + 1, off)
      const adaptations = weekPass(program, state0(w), {
        env, now: end - 1,
        checkIns: cks.filter((c) => c.at >= start && c.at < end), runs: runs.filter((r) => r.at >= start && r.at < end),
      })
      for (const a of adaptations) if (a.kind === 'sets' && MUSCLE_GROUPS.includes(a.target as MuscleGroup)) targets[a.target as MuscleGroup] = a.to
    }
    const bump: Partial<Record<MuscleGroup, number>> = {}
    for (const g of MUSCLE_GROUPS) if (targets[g] > block.weeklySetTargets[g]) bump[g] = targets[g] - block.weeklySetTargets[g]
    for (const g of MUSCLE_GROUPS) doneHistory[g] = doneByWeek.slice(Math.max(blockStartWeek, 0), curWeek + 1).map((d) => d[g])
    const weeklySets = Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, { target: targets[g], done: doneByWeek[curWeek]![g] }])) as CoachState['weeklySets']

    // 4. runs: a week after a too-hard or painful run holds its volume instead of growing
    const inWeek = (w: number) => runs.filter((r) => r.at >= weekStartAt(origin, w, off) && r.at < weekStartAt(origin, w + 1, off))
    const runHold: number[] = []
    for (let w = 1; w <= curWeek + 1; w++) if (inWeek(w - 1).some((r) => r.feel === 'too_hard' || r.feel === 'pain')) runHold.push(w)
    const factors = runFactors(program, runHold, curWeek + 1, reactiveHistory, off)
    const planned = plannedRunMinutes(program, curWeek)
    const run = {
      weeklyMinTarget: Math.round(planned * (factors[curWeek] ?? 1)),
      lastWeekMin: Math.round(inWeek(curWeek).reduce((a, r) => a + r.durationSec / 60, 0)),
    }

    // 5. levels only go up, one step per block at most
    const est = estimateLevels(program, moves)
    for (const p of PATTERNS) level[p] = est[p] ?? block.levelAtStart

    return {
      moves, weeklySets, fatigue: { signals, ...(reactiveDeloadAt !== undefined ? { reactiveDeloadAt } : {}) }, run, exclusions, level,
      weeklyDoneHistory: doneHistory, now: lastAt, ...(lastSessionAt !== undefined ? { lastSessionAt } : {}),
      recent: { checkIns: cks.filter((c) => lastAt - c.at < WEEK_MS), runs: runs.filter((r) => lastAt - r.at < WEEK_MS) },
      ...(Object.keys(bump).length ? { setBump: bump } : {}),
      ...(runHold.length ? { runHold } : {}),
      ...(reactiveHistory.length ? { reactiveHistory } : {}),
      ...(recentSets.length ? { recentSets: recentSets.slice(-3) } : {}),
    }
  }

  /** Per-pattern level from where the user stands (rung and reps, relative load, hold), never below the block's. */
  function estimateLevels(program: Program, moves: Record<string, MoveState>): Partial<Record<Pattern, Level>> {
    const prev = program.blocks[program.blocks.length - 1]!.levelAtStart
    const bw = program.assessment.bodyweightKg
    const best: Partial<Record<Pattern, Level>> = {}
    const raise = (p: Pattern, l: Level) => { best[p] = maxLevel(best[p] ?? prev, l) }
    for (const [id, ms] of Object.entries(moves)) {
      if (ms.supersededBy) continue
      const m = poolMove(id)
      if (!m) continue
      const score = ms.scores?.[ms.scores.length - 1]
      if (m.ladder) {
        const chain = pool.filter((x) => x.ladder?.id === m.ladder!.id && x.pattern === m.pattern).sort((a, b) => ladderIndex(a) - ladderIndex(b))
        const reps = m.measure === 'hold' ? 0 : score ?? ms.reps?.[1] ?? 0
        if (m.measure === 'hold') raise(m.pattern, levelFromHold(m.id, ms.holdSec ?? 0))
        else raise(m.pattern, levelFromLadder(chain.findIndex((x) => x.id === m.id), chain.length, reps))
      } else if (typeof ms.loadKg === 'number' && bw && score) {
        raise(m.pattern, levelFromRelativeLoad(m.pattern, score / bw))
      }
    }
    const out: Partial<Record<Pattern, Level>> = {}
    for (const p of PATTERNS) out[p] = (best[p] && LEVELS.indexOf(best[p]!) > LEVELS.indexOf(prev)) ? upLevel(prev) : prev
    return out
  }

  // -- planToday -----------------------------------------------------------------------------------------------------

  const restExplanation = (): Explanation => ({
    code: 'recovery', params: {}, text: 'Rest day: this is when training turns into progress.',
  })

  function blockWeek(program: Program, now: number) {
    const origin = weekStartOf(program.startedAt, off)
    const weekNo = Math.max(0, weekIndex(origin, now, off))
    const bi = Math.min(Math.floor(weekNo / 4), program.blocks.length - 1)
    const block = program.blocks[bi]!
    const week = block.weeks[weekNo % 4]!
    return { origin, weekNo, bi, block, week }
  }

  function planToday(program: Program, state: CoachState, before?: CheckIn, nowArg?: number): TodayPlan {
    const now = nowArg ?? before?.at ?? Math.max(program.startedAt, state.now ?? 0)
    const a = program.assessment
    const { adapt: env, gen } = envFor(a)
    const { weekNo, bi, block, week } = blockWeek(program, now)
    const weekday = weekdayOf(now, off)
    const day = week.days.find((d) => d.weekday === weekday)
    if (!day || day.type === 'rest') return { rest: restExplanation() }
    const ready = before?.readiness
    const reactiveAt = state.fatigue.reactiveDeloadAt
    const reactive = reactiveAt !== undefined && now >= reactiveAt && now < reactiveAt + WEEK_MS

    if (day.type === 'run' && day.run) {
      if (ready === 1) return { kind: 'recovery', durationSec: 1200, zone: 1 }
      const hold = runFactors(program, state.runHold ?? [], weekNo, state.reactiveHistory ?? [], off)[weekNo] ?? 1
      const dayStart = weekStartAt(weekStartOf(program.startedAt, off), weekNo, off) + weekday * DAY_MS
      const reactiveRun = week.kind !== 'deload' && inReactiveWindow(dayStart, state.reactiveHistory ?? [])
      // Readiness 2 keeps the minutes but takes the intensity out: a hard run becomes an easy one.
      // The week after a run that felt too hard (or hurt) is not a week for another hard one either.
      const hardKind = day.run.kind === 'tempo' || day.run.kind === 'intervals' || day.run.kind === 'long'
      const base: RunPlan = (ready === 2 || (state.runHold ?? []).includes(weekNo)) && hardKind
        ? { kind: 'easy', durationSec: day.run.durationSec, zone: 2 } : { ...day.run }
      const f = hold * (reactiveRun ? 0.7 : 1)
      if (f >= 0.999) return base
      return { ...base, durationSec: Math.max(600, Math.round((base.durationSec * f) / 60) * 60) }
    }
    if (!day.session) return { rest: restExplanation() }

    const budget = Math.max(5, Math.min(a.minutesPerSession, before?.timeAvailableMin ?? Infinity))
    if (ready === 1) {
      return generateSessionFor(program.goal, a, state, before, { seed: program.seed, now })
    }
    const sessionId = `${program.id}-b${bi}-w${weekNo}-d${weekday}`
    const level = (p: Pattern): Level => state.level[p] ?? block.levelAtStart
    const activeExcl = state.exclusions.filter((e) => e.until === undefined || e.until > now).map((e) => e.area)
    const recentPain = (ms: MoveState | undefined) => (ms ? ms.painAt.some((t) => now - t < 14 * DAY_MS && t <= now) : false)

    // 1. today's items from the block, overlaid with where the user stands now
    const week0 = (weekNo % 4) as WeekIdx
    const items: PlannedExercise[] = []
    const used = new Set<string>()
    const slotItems = day.session.items.filter((it) => it.role !== 'warmup')
    const warm = day.session.items.find((it) => it.role === 'warmup')
    for (const it of slotItems) {
      let id = currentMoveId(state, it.moveId)
      let ms = state.moves[id]
      let mv = poolMove(id)
      if (!mv) { items.push({ ...it }); used.add(it.moveId); continue }
      // pain or an excluded area: another move for now, else the slot sits out
      if (recentPain(state.moves[it.moveId]) || recentPain(ms) || mv.stresses.some((s) => activeExcl.includes(s))) {
        const info = infoOfPool(mv)
        const area = mv.stresses.find((s) => activeExcl.includes(s)) ?? ms?.painAreas?.[ms.painAreas.length - 1] ?? state.moves[it.moveId]?.painAreas?.slice(-1)[0] ?? info.stresses[0]
        const alt = area ? env.alternatives(id, area).find((c) => {
          const m = poolMove(c)
          return m && !used.has(c) && !day.session!.items.some((x) => x.moveId === c) && !m.stresses.some((s) => activeExcl.includes(s)) && !recentPain(state.moves[c])
        }) : undefined
        if (!alt) continue
        id = alt; mv = poolMove(alt)!; ms = state.moves[alt]
      }
      const built = buildExercise(mv, {
        archetype: program.goal.archetype, level: level(mv.pattern), role: it.role, careful: isCareful(mv, gen), week: week0, sets: it.sets,
        assessment: a, pool, history: [], ...(ms ? { moveState: { ...ms, reps: undefined } as unknown as MoveState } : {}),
      })
      const merged: PlannedExercise = { ...built, sets: it.sets, rir: it.rir, restSec: it.restSec }
      if (it.group) merged.group = it.group
      if (id === it.moveId) {
        if (it.cue && !merged.cue) merged.cue = it.cue
        if (it.reps && !ms?.repsByRole?.[it.role]) merged.reps = it.reps  // the block's range stands until the user's own range is known
        if (it.loadKg !== undefined && (ms?.loadKg === undefined || ms.loadKg === 'calibrate') && it.loadKg !== 'calibrate') merged.loadKg = it.loadKg
      }
      used.add(id)
      items.push(merged)
    }

    // 2. growth the weekly pass asked for: one more set on the first day of the week that trains the group
    const bumps = state.setBump ?? {}
    for (const g of MUSCLE_GROUPS) {
      if (!(bumps[g]! > 0) || week.kind === 'deload' || reactive) continue
      const firstDay = week.days.find((d) => d.type === 'strength' && d.session?.items.some((x) => x.role !== 'warmup' && poolMove(x.moveId)?.primary.includes(g)))
      if (firstDay?.weekday !== weekday) continue
      const target = items.filter((x) => x.role !== 'warmup' && poolMove(x.moveId)?.primary.includes(g)).sort((x, y) => (x.role === 'main' ? 0 : 1) - (y.role === 'main' ? 0 : 1))[0]
      if (target && target.sets < 5) target.sets += 1
    }

    // 3. warm-ups follow the lifts: a ramp before the first, a short one before a later lift of another pattern
    if (warm) {
      const lifts = items.map((x) => {
        const mv = poolMove(x.moveId)
        let easier: PoolMove | undefined
        if (mv?.ladder && (x.role === 'skill' || x.role === 'main')) {
          const chain = buildFamilies(pool, gen, (m) => m.ladder?.id === mv.ladder!.id && m.pattern === mv.pattern).find((f) => f.moves.some((m) => m.id === mv.id))?.moves ?? []
          const at = chain.findIndex((m) => m.id === mv.id)
          easier = at > 0 ? chain[at - 1] : undefined
        }
        return { item: x, pattern: mv?.pattern ?? ('core' as Pattern), easier }
      })
      const ramps = warmupRamps(lifts)
      const withWarm: PlannedExercise[] = []
      items.forEach((x, i) => { withWarm.push(...(ramps.get(i) ?? []), x) })
      items.splice(0, items.length, ...withWarm)
    }

    // 4. today's state: reactive deload, a signal waiting for a lighter session, readiness, soreness
    let plan: SessionPlan = { id: sessionId, source: 'program', budgetMin: budget, estMin: 0, items }
    let explanation: Explanation | undefined = day.explanation
    const fatigue = assessFatigue(state.fatigue.signals, now, reactiveAt)
    if (reactive && week.kind !== 'deload') {
      plan = { ...plan, items: capToRecent(plan.items.map((it) => (it.role === 'warmup' ? it : deloaded(it))), state.recentSets) }
      explanation = { code: 'deload_reactive', params: {}, text: 'Deload week after two fatigue signals: fewer sets, easier effort, same weights.' }
    } else if (fatigue.level === 1 && !fatigue.alreadyDeloading && week.kind !== 'deload' && (state.lastSessionAt ?? -1) < Math.max(...state.fatigue.signals.map((s) => s.at))) {
      const r = adaptToday(plan, { at: now, scope: 'before', soreness: [], readiness: 2, source: 'tap' }, state, { env })
      plan = r.plan
      explanation = r.explanation ?? explanation
    }
    const trimmed = before ? { ...before, timeAvailableMin: undefined } : undefined
    const today = adaptToday(plan, trimmed, state, { env })
    plan = today.plan
    if (today.explanation) explanation = today.explanation

    // 5. fit the minutes, once, with the same estimator the program used
    const entries: FitEntry[] = plan.items.map((it) => {
      const m = poolMove(it.moveId)
      return { item: { ...it }, pattern: m?.pattern ?? 'core', primary: m?.primary ?? [], stresses: m?.stresses ?? [] }
    })
    let finalItems = plan.items
    if (estimateMinutesOf({ items: finalItems }) > budget) {
      const fit = fitToBudget(entries, { budgetMin: budget })
      finalItems = fit.entries.map((e) => e.item)
      if (before?.timeAvailableMin !== undefined && before.timeAvailableMin < a.minutesPerSession) {
        explanation = explainGenerated('time_short', { budget, cut: describeCut(fit.dropped.length, fit.setsCut, fit.paired) })
      }
    }
    const out: SessionPlan = { id: sessionId, source: 'program', budgetMin: budget, estMin: estimateMinutesOf({ items: finalItems }), items: finalItems }
    if (explanation) out.explanation = explanation
    return out
  }

  const describeCut = (dropped: number, sets: number, paired: number): string => {
    const parts: string[] = []
    if (dropped) parts.push(`dropped ${dropped} exercise${dropped > 1 ? 's' : ''}`)
    if (sets) parts.push(`cut ${sets} set${sets > 1 ? 's' : ''}`)
    if (paired) parts.push('paired accessories as supersets')
    return parts.join(', ') || 'shortened the rests'
  }

  /** A reactive deload week: sets x0.6 at every level (something already went wrong, so beginners get no softer cut), reps in reserve +2, loads held. */
  function deloaded(it: PlannedExercise): PlannedExercise {
    return { ...it, sets: Math.max(1, Math.round(it.sets * DELOAD_SET_FACTOR.intermediate)), rir: Math.min(5, it.rir + DELOAD_RIR_ADD), deload: true }
  }

  /** A deload never asks for more than three quarters of the sets the user has actually been doing. */
  function capToRecent(items: PlannedExercise[], recent?: readonly number[]): PlannedExercise[] {
    const peak = Math.max(0, ...(recent ?? []))
    if (!peak) return items
    const limit = Math.max(1, Math.floor(peak * 0.75))
    const out = items.map((it) => ({ ...it }))
    const total = () => out.reduce((n, it) => n + (it.role === 'warmup' ? 0 : it.sets), 0)
    for (let guard = 0; guard < 60 && total() > limit; guard++) {
      const cand = out.filter((it) => it.role !== 'warmup' && it.sets > 1).sort((a, b) => (a.role === 'accessory' ? 0 : 1) - (b.role === 'accessory' ? 0 : 1) || b.sets - a.sets)[0]
      if (!cand) break
      cand.sets -= 1
    }
    return out
  }

  // -- guided sessions -----------------------------------------------------------------------------------------------

  function generateSessionFor(goal: Goal, a: Assessment, state: CoachState, before: CheckIn | undefined, o: GuidedOpts = {}): SessionPlan {
    const seed = o.seed ?? hashSeed(JSON.stringify(goal), JSON.stringify(a))
    const now = o.now ?? before?.at ?? state.now ?? 0
    const moves: Record<string, MoveState> = {}
    Object.assign(moves, buildStates(state))
    return generateGuided(goal, a, { ...state, moves }, before, {
      pool, ladders, seed, now, history: o.history ?? historyFrom(state), ...(o.avoid ? { avoid: o.avoid } : {}), ...(o.patterns ? { patterns: o.patterns } : {}),
    })
  }

  // -- adaptation ----------------------------------------------------------------------------------------------------

  const optsFor = (program: Program, now?: number): AdaptOpts => ({ env: envFor(program.assessment).adapt, ...(now !== undefined ? { now } : {}) })

  function adaptAfterSession(program: Program, state: CoachState, perf: Performance[], checkIns: CheckIn[]): Adaptation[] {
    const now = Math.max(0, ...perf.map((p) => p.at), ...checkIns.map((c) => c.at))
    const window = checkIns.filter((c) => now - c.at < WEEK_MS)
    if (perf.length === 0) return []          // a run: its feel holds the run volume (deriveState), nothing else changes
    const ev = evaluateSession(program, state, perf, window, { ...optsFor(program, now) })
    // Fatigue is judged with the signals the state is built from, so what the user is told matches what the plan will do.
    const out: Adaptation[] = ev.adaptations.filter((a) => a.kind !== 'deload')
    const fresh = fatigueEventsFrom(window)
    if (dropCount(state.moves, perf) >= 2) fresh.push({ kind: 'perf_drop', at: now })
    const a = assessFatigue(mergeSignals(state.fatigue.signals, fresh), now, state.fatigue.reactiveDeloadAt)
    if (!a.alreadyDeloading && a.level >= 1) {
      const labels = a.triggers.map(triggerLabel)
      const change: Adaptation = a.level >= 2
        ? { scope: 'next_week', kind: 'deload', range: 'week', explanation: explainAdapt('deload_reactive', { signals: labels.join(' and ') }) } as Adaptation
        : { scope: 'next_session', kind: 'deload', range: 'session', explanation: explainAdapt('deload_session', { signal: labels[0]! }) } as Adaptation
      out.push(change)
    }
    return out
  }

  function adaptWeek(program: Program, state: CoachState): Adaptation[] {
    const now = state.now ?? 0
    return adaptWeekly(program, state, { ...optsFor(program, now), checkIns: state.recent?.checkIns ?? [], runs: state.recent?.runs ?? [] })
  }

  // -- the next block ------------------------------------------------------------------------------------------------

  function nextBlock(program: Program, state: CoachState): Block {
    const prev = program.blocks[program.blocks.length - 1]!
    const a = program.assessment
    const carry = carryFromBlock(prev, program.seed)
    // mains and kept accessories continue on the rung the user is on now
    const keep: Record<string, string> = {}
    for (const [slotId, moveId] of Object.entries(carry.keep ?? {})) keep[slotId] = currentMoveId(state, moveId)
    // week-1 targets of the new block: last loading week minus two (unchanged after a reactive deload)
    const week3 = zeroGroups()
    for (const d of prev.weeks[2]?.days ?? []) for (const it of d.session?.items ?? []) {
      const m = poolMove(it.moveId)
      if (m && it.role !== 'warmup') creditOf(m, it.sets, week3)
    }
    const blockStartAt = weekStartAt(weekStartOf(program.startedAt, off), prev.index * 4, off)
    const hadReactive = state.fatigue.reactiveDeloadAt !== undefined && state.fatigue.reactiveDeloadAt >= blockStartAt
    const startSets: Partial<Record<MuscleGroup, number>> = {}
    const emph = program.goal.emphasis ?? []
    for (const g of MUSCLE_GROUPS) {
      const lm = groupLandmarks(program.goal.archetype, prev.levelAtStart, g, emph.includes(g))
      const bump = state.setBump?.[g] ?? 0
      startSets[g] = Math.min(lm.cap, nextBlockStart(prev.weeklySetTargets[g], Math.round(week3[g]) + bump, hadReactive) + (hadReactive ? 0 : bump > 0 ? 0 : 0))
    }
    const levels: Partial<Record<Pattern, Level>> = {}
    for (const p of PATTERNS) if (state.level[p]) levels[p] = state.level[p]
    const patterns = PATTERNS.filter((p) => ['squat', 'hinge', 'lunge', 'h_push', 'v_push', 'h_pull', 'v_pull', 'core'].includes(p))
    const raised = patterns.filter((p) => LEVELS.indexOf(levels[p] ?? prev.levelAtStart) > LEVELS.indexOf(prev.levelAtStart)).length
    const levelAtStart = raised >= Math.ceil(patterns.length / 2) ? upLevel(prev.levelAtStart) : prev.levelAtStart
    return generateBlock({
      goal: program.goal, assessment: a, history: historyFrom(state), pool, ladders, seed: program.seed, programId: program.id,
      moveStates: buildStates(state),
    }, prev.index + 1, { ...carry, keep, levelAtStart, levels, startSets })
  }

  return {
    pool,
    ladders,
    createProgram,
    deriveState,
    planToday,
    generateSession: generateSessionFor,
    adaptAfterSession,
    adaptWeek,
    nextBlock,
    estimateMinutes: (plan) => estimateMinutesOf(plan),
  }
}


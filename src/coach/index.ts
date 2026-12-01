// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The coach's public API (docs/COACH.md section 3, README-coach.md for a worked example).
//
//   const coach = createCoach(repos, { utcOffsetMin: deviceUtcOffset })   // repos = createRepos(db) from src/data
//   await coach.plan(goal, assessment)                       // build and save a program, first 4-week block
//   const today = await coach.nextSession()                  // today's session, run or rest day (+ a sentence why)
//   const sessionId = await coach.startSession(today.plan)   // open it in the session repo
//   ... the user logs sets with repos.sessions ...
//   const r = await coach.adapt(sessionId, { scope: 'session', feel: 'too_easy' })   // what changes next time, and why
//
// The coach never writes sets, reps or loads on its own: the deterministic engine in engine.ts does. The program is
// stored on the `program` row (source 'coach', JSON in `description`); the plan of every session it hands out is stored
// on that session's own row (`session.coach_plan`), which only the device that ran the session writes. State is rebuilt
// from those rows and the check-ins, so last-write-wins sync of the program row cannot drop another device's sessions.
// Units and runs are metric, as in the data layer.
//
// The coach is free: it runs on the device and costs nothing to run, so nothing here checks a plan or Honk.
// Only the hosted model edges of COACH.md section 6 are part of Honk; they are not wired.
import type { CheckIn as StoredCheckIn, CheckInInput, Repos, Session } from '../data/repo'
import type {
  Adaptation, Assessment, CheckIn, CoachState, Explanation, Goal, Performance, PlannedExercise, PoolMove, Program, RunPlan,
  RunResult, SessionPlan,
} from './types'
import { createEngine, programWeekOf, type Engine, type EngineConfig, type TodayPlan, type UtcOffset } from './engine'
import { hashSeed } from './generate/rng'
import { COACH_LADDERS } from './ladders'
import { applyOverrides, overrideExclusions, type Override } from './ext/overrides'
import { excusalOf, isExcused, NO_EXCUSAL, parseCause, type CauseMark, type Excusal } from './ext/checkin'

export * from './types'
export { createEngine, deviceUtcOffset, type Engine, type EngineConfig, type TodayPlan, type UtcOffset } from './engine'
export { COACH_LADDERS } from './ladders'
export { POOL, POOL_BY_ID } from './pool'

/** The slice of the data layer the coach uses; `createRepos(db)` satisfies it. */
export type CoachRepos = Pick<Repos, 'programs' | 'sessions' | 'checkIns' | 'exercises'>

export interface CoachOptions extends Omit<EngineConfig, 'utcOffsetMin'> {
  /**
   * The user's time zone as minutes east of UTC, fixed or per instant. Required: "today" and the Monday a week starts on
   * are local. The app passes `deviceUtcOffset` (the phone's zone, daylight saving included); tests pass 0.
   */
  utcOffsetMin: UtcOffset
  /** Clock in epoch ms. Defaults to Date.now. */
  now?: () => number
  /** Replace the engine (tests, or a pool with more moves). */
  engine?: Engine
  /** Runs reported back by runr, newest data wins. The data layer has no run table yet, so the app supplies them. */
  runs?: () => Promise<RunResult[]>
}

export type NextSession =
  | { kind: 'session'; plan: SessionPlan; explanation?: Explanation }
  | { kind: 'run'; run: RunPlan; explanation?: Explanation }
  | { kind: 'rest'; explanation: Explanation }

/** A check-in as the app collects it. `at` defaults to now and `source` to 'tap'. */
export type CheckInTap = Omit<CheckIn, 'at' | 'soreness' | 'source'> & Partial<Pick<CheckIn, 'at' | 'soreness' | 'source'>>

export interface AdaptResult {
  adaptations: Adaptation[]
  /** The sentences to show, one per change, in order. */
  sentences: string[]
  /** What the plan looks like for the next session after this one. */
  state: CoachState
}

export interface Coach {
  /** Build a program for a goal and an assessment, save it as the active coach program, and return it. */
  plan(goal: Goal, assessment: Assessment, opts?: { seed?: number }): Promise<Program>
  /** Today's session, run or rest day. Extends the program by a block when the last one is over. */
  nextSession(opts?: { before?: CheckInTap; now?: number }): Promise<NextSession>
  /** A guided workout with no program day: the patterns furthest below this week's targets. */
  guidedSession(opts?: { before?: CheckInTap; now?: number }): Promise<SessionPlan>
  /** Open a planned session in the session repo (exercises and prefilled sets). Returns the session id. */
  startSession(plan: SessionPlan): Promise<string>
  /** Record a tap for a session and return what changes next time. Call it after the user finishes a session or an exercise. */
  adapt(sessionId: string, checkIn?: CheckInTap): Promise<AdaptResult>
  /** The weekly pass: set targets, reactive deload, excluded areas. Call it once a week (the app does when the week turns). */
  adaptWeek(): Promise<Adaptation[]>
  /** The saved program, if any. */
  program(): Promise<Program | null>
}

export interface Record_ {
  v: 1
  program: Program
  /** What the user changed on top of the generated program (ext/overrides.ts). Old builds ignore the field. */
  overrides?: Override[]
  /**
   * Legacy, read only: before plans moved onto the session rows, every handed-out plan (by plan id) and the session ->
   * plan links lived here. Kept so records written by earlier builds still find their sessions; never added to.
   */
  plans?: Record<string, SessionPlan>
  links?: Record<string, string>
}

/** The coach plan a session was started from, if the coach handed it out. */
function planOf(s: Session | null | undefined): SessionPlan | undefined {
  if (!s?.coachPlan) return undefined
  try {
    const plan = JSON.parse(s.coachPlan) as SessionPlan
    return plan && Array.isArray(plan.items) ? plan : undefined
  } catch { return undefined }
}

export function createCoach(repos: CoachRepos, opts: CoachOptions): Coach {
  return createCoachCore(repos, opts).coach
}

/** The coach and the pieces the app coach layer (m2.ts) builds on. Not part of the public API. */
export interface CoachCore {
  coach: Coach
  engine: Engine
  pool: readonly PoolMove[]
  clock: () => number
  load(): Promise<{ id: string; rec: Record_ } | null>
  save(rec: Record_, id?: string): Promise<string>
  ensureBlock(id: string, rec: Record_, now: number): Promise<Record_>
  /** The program with the user's overrides applied, as of `now`. */
  effective(rec: Record_, now: number): Program
  stateOf(rec: Record_, now?: number, skip?: (c: CheckIn) => boolean): Promise<{ state: CoachState; history: Performance[]; checkIns: CheckIn[]; runs: RunResult[]; program: Program }>
  logs(rec: Record_, excludeSession?: string): Promise<{ history: Performance[]; checkIns: CheckIn[] }>
  coachedSessions(rec: Record_): Promise<Map<string, { s: Session; plan: SessionPlan }>>
  ensureExercise(it: PlannedExercise): Promise<string>
  moveFor(exerciseId: string): PoolMove | undefined
  exerciseIdOf(it: PlannedExercise): string
  planOf(s: Session | null | undefined): SessionPlan | undefined
}

export function createCoachCore(repos: CoachRepos, opts: CoachOptions): CoachCore {
  const engine = opts.engine ?? createEngine(opts)
  const clock = opts.now ?? (() => Date.now())
  const pool: readonly PoolMove[] = opts.pool ?? engine.pool
  // Several rungs can share one catalog entry (the three rope rungs show the same jump-rope demo): only a catalog id that
  // names one move identifies it; the others are logged under their ladder step.
  const catalogCount = new Map<string, number>()
  for (const m of pool) if (m.catalogId) catalogCount.set(m.catalogId, (catalogCount.get(m.catalogId) ?? 0) + 1)
  const byCatalog = new Map(pool.filter((m) => m.catalogId && catalogCount.get(m.catalogId) === 1).map((m) => [m.catalogId!, m]))
  const byId = new Map(pool.map((m) => [m.id, m]))
  const byStep = new Map(pool.filter((m) => m.ladder).map((m) => [m.ladder!.stepKey, m]))

  // ---- storage ------------------------------------------------------------------------------------------------------

  const recordOf = (p: { source?: string; description?: string } | null): Record_ | null => {
    if (p?.source !== 'coach' || !p.description) return null
    try {
      const rec = JSON.parse(p.description) as Record_
      return rec?.v === 1 && rec.program ? rec : null
    } catch { return null }
  }

  /**
   * The coach program: the active program when it is a coach program, else the most recently updated coach program that
   * is not archived (the user may have switched to a manual program for a while). Never by list order: programs.list()
   * sorts by name and every coach row is called 'Coach program'.
   */
  async function load(): Promise<{ id: string; rec: Record_ } | null> {
    const active = await repos.programs.active()
    const rec = recordOf(active)
    if (active && rec) return { id: active.id, rec }
    let best: { id: string; rec: Record_; updatedAt: number } | null = null
    for (const row of await repos.programs.list()) {
      if (row.status === 'archived') continue
      const p = await repos.programs.get(row.id)
      const r = recordOf(p)
      if (p && r && (!best || p.updatedAt > best.updatedAt)) best = { id: p.id, rec: r, updatedAt: p.updatedAt }
    }
    return best && { id: best.id, rec: best.rec }
  }

  async function save(rec: Record_, id?: string): Promise<string> {
    const saved = await repos.programs.save({
      ...(id ? { id } : {}), name: 'Coach program', goal: rec.program.goal.archetype, level: rec.program.assessment.level,
      source: 'coach', description: JSON.stringify(rec), weeks: [],
    })
    if (!id) await repos.programs.activate(saved.id)
    return saved.id
  }

  // ---- the data layer as the engine's logs ------------------------------------------------------------------------

  /** A pool move for a data-layer exercise: by catalog id, by ladder step ('step:<key>'), or by pool id. */
  function moveFor(exerciseId: string): PoolMove | undefined {
    if (exerciseId.startsWith('step:')) return byStep.get(exerciseId.slice(5))
    return byCatalog.get(exerciseId) ?? byId.get(exerciseId)
  }
  const exerciseIdOf = (it: PlannedExercise): string =>
    it.catalogId && catalogCount.get(it.catalogId) === 1 ? it.catalogId : it.ladder ? `step:${it.ladder.stepKey}` : it.moveId

  /** A pool move the catalog does not have (most ladder rungs) becomes a built-in exercise the first time it is logged. */
  async function ensureExercise(it: PlannedExercise): Promise<string> {
    const id = exerciseIdOf(it)
    if (await repos.exercises.get(id)) return id
    const m = byId.get(it.moveId)
    await repos.exercises.save({
      id, name: m?.name ?? it.moveId, source: 'built-in', category: m?.pattern === 'conditioning' ? 'cardio' : 'strength',
      measurementType: m?.measure === 'hold' || m?.measure === 'duration' ? 'duration_only' : m?.measure === 'load_reps' ? 'weight_and_reps' : 'bodyweight_reps',
      muscleTargets: m?.primary ?? [], secondaryMuscleTargets: m?.secondary ?? [], metadata: { coachMove: it.moveId },
    })
    return id
  }

  function performancesOf(s: Session, plan: SessionPlan, excused: Excusal = NO_EXCUSAL): Performance[] {
    const out: Performance[] = []
    for (const e of s.exercises) {
      const move = moveFor(e.exerciseId)
      const planned = move && plan.items.find((i) => i.moveId === move.id && i.role !== 'warmup')
      if (!move || !planned) continue
      const sets = e.sets.filter((x) => x.kind === 'work' && x.completedAt !== undefined).map((x) => ({
        ...(x.reps !== undefined ? { reps: x.reps } : {}),
        ...((x.weightKg ?? x.addedLoadKg) !== undefined ? { loadKg: (x.weightKg ?? x.addedLoadKg)! } : {}),
        ...(planned.holdSec !== undefined && x.durationSec !== undefined ? { holdSec: x.durationSec } : {}),
        ...(x.rpe !== undefined ? { rpe: x.rpe } : {}),
      }))
      if (!sets.length) continue
      // a bad day excuses the session (or the move): a miss on it is not counted (a lighter session says nothing about progress)
      out.push({ sessionId: s.id, at: s.completedAt ?? s.startedAt, moveId: move.id, planned: isExcused(excused, s.id, move.id) ? { ...planned, reduced: true } : planned, sets })
    }
    return out
  }

  /** Every session the coach handed out with its plan: from the session rows, plus links an earlier build kept in the record. */
  async function coachedSessions(rec: Record_): Promise<Map<string, { s: Session; plan: SessionPlan }>> {
    const out = new Map<string, { s: Session; plan: SessionPlan }>()
    for (const s of await repos.sessions.coached()) {
      const plan = planOf(s)
      if (plan) out.set(s.id, { s, plan })
    }
    for (const [sid, planId] of Object.entries(rec.links ?? {})) {
      if (out.has(sid)) continue
      const plan = rec.plans?.[planId]
      const s = plan ? await repos.sessions.get(sid) : null
      if (s && plan) out.set(sid, { s, plan })
    }
    return out
  }

  /** The causes the person gave for a hard session (ext/checkin.ts), read from the cause rows among the check-ins. */
  async function causeMarks(): Promise<{ marks: CauseMark[]; excused: Excusal; ids: Set<string> }> {
    const stored = await repos.checkIns.list({ limit: 1_000_000 })
    const marks: CauseMark[] = []
    const ids = new Set<string>()
    for (const c of stored) { const m = parseCause(c); if (m) { marks.push(m); ids.add(c.id) } }
    return { marks, excused: excusalOf(marks), ids }
  }

  async function logs(rec: Record_, excludeSession?: string): Promise<{ history: Performance[]; checkIns: CheckIn[] }> {
    const history: Performance[] = []
    const exerciseMove = new Map<string, string>()          // data-layer session exercise id -> pool move id
    const coached = await coachedSessions(rec)
    // All of them: a fixed cap would make derived state (pain flags, fatigue history) change as check-ins age out.
    const stored = await repos.checkIns.list({ limit: 1_000_000 })
    const marks = await causeMarks()
    for (const [sid, { s, plan }] of coached) {
      for (const e of s.exercises) { const m = moveFor(e.exerciseId); if (m) exerciseMove.set(e.id, m.id) }
      if (sid !== excludeSession && s.completedAt !== undefined) history.push(...performancesOf(s, plan, marks.excused))
    }
    // A cause row is not a tap; a session that was excused as a bad day does not count its "too hard" as fatigue.
    const checkIns = stored
      .filter((c) => !marks.ids.has(c.id) && (!c.sessionId || coached.has(c.sessionId)))
      .filter((c) => !(c.scope === 'session' && c.feel === 'too_hard' && c.sessionId && marks.excused.sessions.has(c.sessionId)))
      .map((c) => fromStored(c, exerciseMove))
    return { history, checkIns }
  }

  function fromStored(c: StoredCheckIn, exerciseMove: ReadonlyMap<string, string>): CheckIn {
    return {
      at: c.at, scope: c.scope, ...(c.sessionId ? { sessionId: c.sessionId } : {}),
      ...(c.sessionExerciseId && exerciseMove.get(c.sessionExerciseId) ? { moveId: exerciseMove.get(c.sessionExerciseId)! } : {}),
      ...(c.feel ? { feel: c.feel } : {}), ...(c.painArea ? { painArea: c.painArea as CheckIn['painArea'] } : {}),
      soreness: c.soreness as CheckIn['soreness'], ...(c.readiness ? { readiness: c.readiness as CheckIn['readiness'] } : {}),
      ...(c.timeAvailableMin ? { timeAvailableMin: c.timeAvailableMin } : {}), source: 'tap',
    }
  }

  const ladders = engine.ladders ?? COACH_LADDERS
  const effective = (rec: Record_, now: number): Program => applyOverrides(rec.program, rec.overrides, now, { pool, ladders })

  /** State from the logs. With `now`, the program is the one the user has shaped (overrides) and avoid-limits from them are exclusions. */
  async function stateOf(rec: Record_, now?: number, skip?: (c: CheckIn) => boolean): Promise<{ state: CoachState; history: Performance[]; checkIns: CheckIn[]; runs: RunResult[]; program: Program }> {
    const all = await logs(rec)
    const history = all.history
    const checkIns = skip ? all.checkIns.filter((c) => !skip(c)) : all.checkIns
    const runs = (await opts.runs?.()) ?? []
    const program = now === undefined ? rec.program : effective(rec, now)
    const state = engine.deriveState(program, history, runs, checkIns)
    if (now !== undefined && rec.overrides?.length) {
      const extra = overrideExclusions(rec.overrides, now).filter((e) => !state.exclusions.some((x) => x.area === e.area && x.until === e.until))
      if (extra.length) state.exclusions = [...state.exclusions, ...extra]
    }
    return { state, history, checkIns, runs, program }
  }

  async function ensureBlock(id: string, rec: Record_, now: number): Promise<Record_> {
    // Weeks counted exactly as the engine counts them (local calendar weeks from the Monday the program starts on), so a
    // program started mid-week gets its next block on the right Monday instead of replaying block 0.
    const week = programWeekOf(rec.program.startedAt, now, opts.utcOffsetMin)
    if (Math.floor(week / 4) < rec.program.blocks.length) return rec
    const { state } = await stateOf(rec)
    let program = rec.program
    const st = state
    let grew = false
    while (Math.floor(week / 4) >= program.blocks.length) {
      program = { ...program, blocks: [...program.blocks, engine.nextBlock(program, st)] }
      grew = true
    }
    if (!grew) return rec
    const next = { ...rec, program }
    await save(next, id)
    return next
  }

  // ---- the API --------------------------------------------------------------------------------------------------------

  const toCheckIn = (t: CheckInTap, at: number): CheckIn => ({ at, soreness: [], source: 'tap', ...t })

  const coach: Coach = {
    async plan(goal, assessment, o = {}) {
      const existing = await load()
      const history = existing ? (await logs(existing.rec)).history : []
      const seed = o.seed ?? hashSeed(JSON.stringify(goal), JSON.stringify(assessment))
      const program = engine.createProgram({ goal, assessment, history, seed, startedAt: clock() })
      // Legacy links travel to the new record so sessions from before still count; new sessions carry their own plan.
      const rec: Record_ = {
        v: 1, program, ...(existing?.rec.plans ? { plans: existing.rec.plans } : {}), ...(existing?.rec.links ? { links: existing.rec.links } : {}),
      }
      await save(rec)
      // A new plan replaces the old one: archive it, so it can never be loaded again in place of the new one.
      if (existing) await repos.programs.archive(existing.id)
      return program
    },

    async nextSession(o = {}) {
      const found = await load()
      if (!found) throw new Error('No coach program yet: call plan(goal, assessment) first')
      const now = o.now ?? clock()
      const rec = await ensureBlock(found.id, found.rec, now)
      const { state, program } = await stateOf(rec, now)
      const before = o.before ? toCheckIn(o.before, now) : undefined
      const today: TodayPlan = engine.planToday(program, state, before, now)
      if ('rest' in today) return { kind: 'rest', explanation: today.rest }
      if (!('items' in today)) return { kind: 'run', run: today }
      return { kind: 'session', plan: today, ...(today.explanation ? { explanation: today.explanation } : {}) }
    },

    async guidedSession(o = {}) {
      const found = await load()
      if (!found) throw new Error('No coach program yet: call plan(goal, assessment) first')
      const now = o.now ?? clock()
      const { state, history, program } = await stateOf(found.rec, now)
      const before = o.before ? toCheckIn(o.before, now) : undefined
      return engine.generateSession(program.goal, program.assessment, state, before, { seed: program.seed, now, history })
    },

    async startSession(plan) {
      const found = await load()
      if (!found) throw new Error('No coach program yet: call plan(goal, assessment) first')
      const s = await repos.sessions.start({ name: sessionName(plan, byId), startedAt: clock(), coachPlan: JSON.stringify(plan) })
      for (const [i, it] of plan.items.filter((x) => x.role !== 'warmup').entries()) {
        const target = {
          ...(it.reps ? { reps: it.reps[0] } : {}),
          ...(typeof it.loadKg === 'number' ? { weightKg: it.loadKg } : {}),
          ...(it.holdSec !== undefined ? { durationSec: it.holdSec } : {}),
        }
        await repos.sessions.addExercise(s.id, await ensureExercise(it), { sets: it.sets, target, restSec: it.restSec, position: i })
      }
      return s.id
    },

    async adapt(sessionId, tap) {
      const found = await load()
      if (!found) throw new Error('No coach program yet: call plan(goal, assessment) first')
      const rec = found.rec
      const epr = effective(rec, clock())
      const s = await repos.sessions.get(sessionId)
      const legacyId = rec.links?.[sessionId]
      const plan = planOf(s) ?? (legacyId ? rec.plans?.[legacyId] : undefined)
      if (!plan) throw new Error(`Session ${sessionId} was not started from a coach plan`)
      if (!s) throw new Error(`No such session ${sessionId}`)
      // The state the plan was made from: everything before this session.
      const before = await logs(rec, sessionId)
      const runs = (await opts.runs?.()) ?? []
      const state = engine.deriveState(epr, before.history.filter((p) => p.at < (s.completedAt ?? Infinity)), runs, before.checkIns)
      let stored: CheckInInput | undefined
      if (tap) {
        const at = clock()
        const ex = tap.moveId ? s.exercises.find((e) => moveFor(e.exerciseId)?.id === tap.moveId) : undefined
        stored = {
          scope: tap.scope, sessionId, ...(ex ? { sessionExerciseId: ex.id } : {}), ...(tap.feel ? { feel: tap.feel } : {}),
          ...(tap.painArea ? { painArea: tap.painArea } : {}), soreness: tap.soreness ?? [], ...(tap.readiness ? { readiness: tap.readiness } : {}),
          ...(tap.timeAvailableMin ? { timeAvailableMin: tap.timeAvailableMin } : {}), at: tap.at ?? at,
        }
        await repos.checkIns.add(stored)
      }
      const after = await logs(rec)
      const perf = performancesOf(s, plan, (await causeMarks()).excused)
      const mine = after.checkIns.filter((c) => c.sessionId === sessionId || c.scope === 'before')
      const adaptations = engine.adaptAfterSession(epr, state, perf, mine)
      const next = engine.deriveState(epr, [...before.history, ...perf], runs, after.checkIns)
      return { adaptations, sentences: [...new Set(adaptations.map((a) => a.explanation.text))], state: next }
    },

    async adaptWeek() {
      const found = await load()
      if (!found) return []
      const { state, program } = await stateOf(found.rec, clock())
      return engine.adaptWeek(program, state)
    },

    async program() {
      const found = await load()
      return found ? effective(found.rec, clock()) : null
    },
  }
  return {
    coach, engine, pool, clock, load, save, ensureBlock, effective, stateOf, logs, coachedSessions, ensureExercise, moveFor, exerciseIdOf,
    planOf,
  }
}

function sessionName(plan: SessionPlan, byId: ReadonlyMap<string, PoolMove>): string {
  const lead = plan.items.find((i) => i.role === 'skill' || i.role === 'main')
  const name = lead ? byId.get(lead.moveId)?.name : undefined
  return plan.source === 'generated' ? 'Guided workout' : name ? `${name} day` : 'Workout'
}

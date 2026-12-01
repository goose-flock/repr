// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Contract and implementation for the app coach. Every screen and the Goosie
// chat talk to the coach through CoachM2 and nothing else, so screens and the chat depend only on this interface.
//
// Fields may be added, never renamed or removed: the screens and the chat code against these types.
//
// Free: all of this runs on the phone and is deterministic. Nothing here checks a plan or Honk.
import type { KvRepo, Repos } from '../data/repo'
import {
  createCoachCore, type CheckInTap, type Coach, type CoachOptions, type CoachRepos, type NextSession,
} from './index'
import type {
  Adaptation, Assessment, BodyArea, CheckIn, CoachState, Equipment, Explanation, Goal, MuscleGroup, Performance, PlannedExercise,
  DayPlan, Pattern, Program, RunPlan, RunResult, SessionPlan, WeekPlan,
} from './types'
import { coachRef } from '../flock/refs'
import { COACH_LADDERS } from './ladders'
import { DAY_MS, WEEK_MS, offsetFn, weekStartAt, weekStartOf, localDay } from './engine'
import { hashSeed } from './generate/rng'
import { estimateMinutes } from './generate/time'
import { explain } from './generate/text'
import { applyOverrides, buildReplacement, endOfLocalDay, limitsAt, type NewOverride, type Override } from './ext/overrides'
import { rankSwaps } from './ext/swap'
import {
  WEEKDAYS, areaWord, dayMinutes, dayTitle, equipmentWords, focusOf, nextPlanned, runMinutes, runName, weekLines, weekPosition,
} from './ext/describe'
import { buildDraft, FOCUS_DRAFT_PATTERNS, jumpWarning } from './ext/draft'
import { activeAway, awayDays, capDumbbells, missingEquipment } from './ext/away'
import { planRetype } from './ext/retype'
import { carefulAreas, carefulExcludedPatterns, carefulSentence } from './rules/careful'
import { bestsOf, dateWords, nextDay, previewSession, programTitle, weekPreview, weekRows, type Best, type WeightUnit } from './ext/preview'
import { CAUSES, EXCUSING, SESSION_EXCUSED, causeNote, excusedSentence, parseCause } from './ext/checkin'
import { buildFamilies, makeEnv, pickRung } from './generate/select'
import { latestRung } from './generate/program'

// ---- the contract ---------------------------------------------------------------------------------------------------

/** A one-tap alternative for today, or the same thing asked in chat. Today only: the program does not change. */
export type TodayConstraint =
  | { kind: 'minutes'; minutes: number }                       // "short on time"
  | { kind: 'without'; equipment: Equipment[] }                // "no rings today"
  | { kind: 'readiness'; readiness: 1 | 2 | 3 | 4 | 5 }        // "feeling beat up" = 2
  | { kind: 'sore'; groups: MuscleGroup[] }
  | { kind: 'spare'; area: BodyArea }                          // keep load off this area today

export interface TodayView {
  /** The day with today's constraints applied: a session, a run or rest. */
  day: NextSession
  /** Always one sentence (at most 140 characters) saying why this is today's plan. */
  why: string
  /** One sentence per change the constraints made, in order. */
  changes: string[]
  constraints: TodayConstraint[]
  blockIndex: number
  /** 0..3 inside the block. */
  weekIndex: number
  weekKind: 'loading' | 'deload'
  /** Today's coached session, if one was started today (open or finished). */
  sessionId?: string
  done: boolean
  /** After a finished session: what changes next time, one sentence each. */
  doneSentences: string[]
  /** The next planned day after today (rest and done states show it as one line). */
  next?: { weekday: number; daysAhead: number; kind: 'session' | 'run'; title: string; minutes?: number }
  /** Today's plan is a guided workout made on request (rest day "train anyway", a run swapped for strength). */
  generated?: boolean
  /** moves of today's session whose planned load equals the person's best (a gold egg on the row). */
  prMoves?: string[]
}

export interface SwapOption {
  moveId: string
  name: string
  /** One sentence: why this one fits (same pattern, your equipment, spares the area ...). */
  reason: string
  catalogId?: string
}

export type DraftFocus = 'upper' | 'lower' | 'full' | 'push' | 'pull' | 'legs' | 'core' | 'conditioning'
export interface DraftMove {
  moveId: string
  role: 'main' | 'accessory' | 'finisher' | 'skill'
  /** Numbers the person typed (checked by the tool layer); kg. */
  user?: { sets?: number; reps?: number; loadKg?: number }
}
export interface Anchor { moveId: string; reps: number; loadKg?: number }
export type CheckinCause = 'bad_day' | 'sleep' | 'stress' | 'ill' | 'too_heavy' | 'too_light'
export type RetypeFocus = 'upper' | 'lower' | 'full' | 'push' | 'pull' | 'legs'

export interface ProposalRow {
  name: string
  /** Engine figure in the person's units: "4 × 5", "+7.5 KG", "26 KG". */
  figure?: string
  /** The load equals the person's best: gold egg. */
  pr?: boolean
  /** Small orange note, e.g. "swapped from ring dip". */
  note?: string
  moveId?: string
}
export interface WeekPreviewDay { weekday: number; title: string; kind: 'session' | 'run' | 'rest'; minutes?: number; inRunr?: boolean }

/** What the user or the chat asks to change. Nothing here can carry sets, reps, loads or rest: the engine sets those. */
export type ChangeRequest =
  | { kind: 'today'; constraints: TodayConstraint[] }
  | { kind: 'swap'; moveId: string; toMoveId: string; scope: 'today' | 'block'; because?: SwapBecause; area?: BodyArea; exclude?: string[] }
  | { kind: 'schedule'; daysPerWeek?: Assessment['daysPerWeek']; preferredDays?: number[]; minutesPerSession?: number }
  | { kind: 'move_day'; from: number; to: number }             // weekdays of the current week, 0 = Monday
  | { kind: 'skip_day'; weekday: number }
  | { kind: 'limit'; area: BodyArea; severity: 'avoid' | 'careful' | 'clear'; weeks?: number }
  | { kind: 'equipment'; equipment: Equipment[] }
  | { kind: 'replan'; goal?: Goal; assessment?: Partial<Assessment>; favourites?: string[]; avoidMoves?: string[]; anchors?: Anchor[] }
  | { kind: 'draft'; focus: DraftFocus; minutes: number; moves?: DraftMove[]; constraints?: TodayConstraint[] }
  | { kind: 'retype_day'; weekday: number; focus: RetypeFocus }
  | { kind: 'away'; from: string; to: string; equipment: Equipment[]; dumbbellMaxKg?: number }
  | { kind: 'checkin'; sessionId: string; moveId?: string; readiness?: 1 | 2 | 3 | 4 | 5; cause: CheckinCause }
  | { kind: 'deload_week' }

export interface ChangeProposal {
  id: string
  request: ChangeRequest
  /** One sentence from the engine's templates. */
  summary: string
  /** Preview lines, plain words, numbers in the user's units. */
  before: string[]
  after: string[]
  scope: 'today' | 'week' | 'block' | 'program'
  /** The program revision this was computed against; apply() refuses a stale proposal and returns a fresh one. */
  basedOn: string
  /** "TODAY · PROPOSED", "WEEK · PROPOSED", "NEXT WEEK · PROPOSED", "PROGRAM · PROPOSED", "2 WEEKS · PROPOSED" */
  label?: string
  /** "Upper, 48 min", "Hybrid strength, 4 weeks" */
  title?: string
  rows?: ProposalRow[]
  week?: WeekPreviewDay[]
  /** "Your lifts are a starting guess. Week 1 checks them." */
  note?: string
  /** A typed number above the safe step: the button reads "Apply anyway". */
  warning?: string
  /** record_checkin: one "OK" pill. */
  confirmOnly?: boolean
}

export type ProposeResult = { ok: true; proposal: ChangeProposal } | { ok: false; reason: string }
export type ApplyResult = { ok: true; sentences: string[] } | { ok: false; reason: string; fresh?: ChangeProposal }

export interface HistorySummary {
  weeks: number
  sessionsDone: number
  sessionsPlanned: number
  runsDone: number
  moves: { moveId: string; name: string; last: string; best: string; trend: 'up' | 'flat' | 'down' }[]
  checkIns: { at: number; scope: 'before' | 'exercise' | 'session'; text: string }[]
  /** The adaptation sentences of the period, newest first. */
  changes: string[]
  /** the runs of the last 14 days, newest first, at most 10; `from` says which app logged it. */
  runs?: { date: string; kind: string; km: number; minutes: number; feel?: string; from: 'runr' | 'repr' }[]
}

export interface WeekTurn {
  /** The week that just ended, counted from the program start (0-based). */
  week: number
  done: number
  planned: number
  runsDone: number
  sentences: string[]
  adaptations: Adaptation[]
  /** True when the week that ended was the last of a block: Today opens the block review. */
  blockEnded: boolean
  /** Runs planned in the week that ended. */
  runsPlanned?: number
}

export interface BlockReview {
  blockIndex: number
  moves: { moveId: string; name: string; from: string; to: string }[]
  sessionsDone: number
  sessionsPlanned: number
  /** What the next block changes, one sentence each. */
  next: string[]
}

/**
 * A run the coach counts: reported by hand ("I ran it") or by runr (src/flock/receive.ts). `ref` names the day it answers
 * ("coach:2026-11-21"); `origin` is set only for a run from another app. A run from runr replaces a hand-logged run for the
 * same `ref` day, and the same `origin` twice is counted once.
 */
export interface RunReport {
  at: number; durationSec: number; distanceM?: number; feel?: 'too_easy' | 'right' | 'too_hard' | 'pain'; planned?: RunPlan
  ref?: string
  origin?: { source: string; externalId: string }
}

/**
 * What Repr tells runr (Today's next run day and that Monday week's run days). Added for the runr hand-over.
 * `why` is Today's sentence and is only present when `date` is today.
 */
export interface RunHandoff {
  /** The next run day not yet done: today, or a later day. YYYY-MM-DD, local. */
  date: string
  ref: string
  run: RunPlan
  why?: string
  /** Every planned run day of the Monday week that holds `date` (rest and strength days left out), today's with today's changes. */
  week: { date: string; run: RunPlan }[]
}

export type SwapBecause = 'equipment' | 'pain' | 'preference' | 'too_hard' | 'too_easy'

export interface SwapQueryOptions {
  scope?: 'today' | 'block'
  because?: SwapBecause
  /** the body area that hurts (for `because: 'pain'`), the equipment ruled out, and moves already in the session. */
  area?: BodyArea
  without?: Equipment[]
  exclude?: string[]
}

export type SwapInSessionResult = { ok: true; sentence: string; sessionExerciseId: string } | { ok: false; reason: string }

export interface CoachM2 extends Coach {
  today(o?: { now?: number }): Promise<TodayView>
  /** A workout when nothing is planned (rest day "train anyway", program over), fitted to the constraints. */
  generate(o?: { constraints?: TodayConstraint[]; now?: number }): Promise<{ plan: SessionPlan; why: string }>
  /** 2 to 4 engine-approved replacements for a move. */
  swapOptions(moveId: string, o?: SwapQueryOptions): Promise<SwapOption[]>
  /** Validate a change and preview it. Writes nothing. */
  propose(req: ChangeRequest): Promise<ProposeResult>
  /** Write a proposal the user accepted. Re-validates first. */
  apply(p: ChangeProposal): Promise<ApplyResult>
  /** Undo the last applied change if it was applied within the last 5 minutes. */
  undo(proposalId: string): Promise<boolean>
  /** Runs adaptWeek once per week that turned since the last call (marker in kv `coach.weekTurn`); null when none did. */
  weekTurn(o?: { now?: number }): Promise<WeekTurn | null>
  blockReview(blockIndex: number): Promise<BlockReview>
  historySummary(o?: { weeks?: number }): Promise<HistorySummary>
  /** Engine sentences only; the chat may quote them, never invent its own reasons. */
  explain(about: { kind: 'today' } | { kind: 'week' } | { kind: 'move'; moveId: string } | { kind: 'program' }): Promise<string[]>
  reportRun(r: RunReport): Promise<void>
  /** The run day to hand to runr, or null when no coach program or no run day is left. Reads only; writes nothing. */
  runHandoff(o?: { now?: number }): Promise<RunHandoff | null>
  /** Record a before-session tap without starting a session (readiness on Today). */
  checkInBefore(tap: Omit<CheckInTap, 'scope'>): Promise<void>
  /** The program, or null; same as program() but typed for screens that only need to know it exists. */
  hasProgram(): Promise<boolean>
  /**
   * Replace an exercise of a running coached session with one of `swapOptions` (scope today), or for the rest
   * of the block (scope block, also stored as an override). The session's own plan is updated so the swapped-in move counts.
   */
  swapInSession(sessionId: string, moveId: string, toMoveId: string, o?: { scope?: 'today' | 'block'; because?: SwapBecause; area?: BodyArea }): Promise<SwapInSessionResult>
  usableMoves(o?: { now?: number }): Promise<{ pattern: Pattern; ids: string[] }[]>
  /** A Finish chip: the person's own tap, applied at once. The engine's sentences for next time. */
  recordCheckin(c: { sessionId: string; moveId?: string; readiness?: 1 | 2 | 3 | 4 | 5; cause: CheckinCause }): Promise<{ sentences: string[] }>
  /** A logged exercise id (catalog id, `step:` key) as the pool move id the tools take; a pool id stays as it is. */
  poolMoveId(id: string): string
}

/** `profile` is optional: with it the coach words its figures in the person's weight unit, without it in kg. */
export type CoachM2Repos = CoachRepos & { kv: KvRepo; profile?: Pick<Repos['profile'], 'getSettings'> }

export class NoProgram extends Error {
  constructor() {
    super('No coach program yet: set up the coach first')
    this.name = 'NoProgram'
  }
}

// ---- kv keys --------------------------------------------------------------------------------

export const KV_TODAY = 'coach.today'
export const KV_WEEK_TURN = 'coach.weekTurn'
export const KV_RUNS = 'coach.runs'
export const KV_LAST_APPLY = 'coach.lastApply'
/** Limits agreed while there is no program yet (the interview); the first program takes them in. */
export const KV_PENDING_LIMITS = 'coach.pendingLimits'

/** Today-only state: expires at local midnight and never changes the program. */
export interface TodayState {
  date: string
  constraints: TodayConstraint[]
  /** A guided workout stands in for the day (rest day "train anyway", "strength instead" on a run day). */
  generated?: boolean
  /** Swaps for today only: `moveId` becomes `toMoveId`. */
  swaps?: { moveId: string; toMoveId: string }[]
  /** a session the model composed, built by the engine; it stands for the day. Old values have none. */
  draft?: { plan: SessionPlan }
  /** what a guided workout on a rest day should train (draft_session without moves). */
  draftFocus?: DraftFocus
}

interface PendingLimit { area: BodyArea; severity: 'avoid' | 'careful'; until?: number }
interface CheckinRestore { id: string; restore: { scope: 'before' | 'exercise' | 'session'; sessionId?: string; sessionExerciseId?: string; feel?: 'too_easy' | 'right' | 'too_hard' | 'pain'; notes?: string } }

type UndoSpec =
  | { type: 'today'; prev: TodayState | null }
  | { type: 'override'; overrideId: string }
  | { type: 'plan'; oldId: string; newId: string }
  | { type: 'first'; newId: string }
  | { type: 'pending_limit'; prev: PendingLimit[] }
  | { type: 'checkin'; rows: CheckinRestore[] }
interface LastApply { id: string; at: number; spec: UndoSpec }

const UNDO_MS = 5 * 60_000
const CONSTRAINT_CODES = new Set(['readiness_low', 'readiness_very_low', 'soreness', 'time_short'])
const STATE_CODES = new Set(['deload_reactive', 'deload_session', 'recovery'])
const EQUIPMENT: Equipment[] = [
  'none', 'pullup_bar', 'rings', 'dip_bars', 'bench', 'box', 'bands', 'jump_rope', 'dumbbells', 'kettlebell', 'barbell', 'rack', 'cable',
  'machines', 'treadmill', 'bike', 'rower',
]
const GROUPS: MuscleGroup[] = ['chest', 'back', 'delts', 'biceps', 'triceps', 'quads', 'hamstrings', 'glutes', 'calves', 'abs']
const AREAS: BodyArea[] = ['neck', 'shoulder', 'elbow', 'wrist', 'lower_back', 'hip', 'knee', 'ankle']
const RUN_WHY: Record<RunPlan['kind'], string> = {
  easy: 'keeps your base growing without costing leg days', long: 'the biggest base builder of your week',
  tempo: 'comfortably hard, to learn to hold a pace', intervals: 'short hard efforts for speed', recovery: 'very easy, to keep the legs moving',
  run_walk: 'builds running time with walking breaks',
}

const sets = (items: readonly PlannedExercise[]): number => items.filter((i) => i.role !== 'warmup').reduce((n, i) => n + i.sets, 0)
const nameOf = (pool: ReadonlyMap<string, { name: string }>, id: string): string => pool.get(id)?.name ?? id

/** Merge today's one-tap constraints: a new one of the same kind replaces the old, equipment adds up. */
export function mergeConstraints(old: readonly TodayConstraint[], add: readonly TodayConstraint[]): TodayConstraint[] {
  const out = [...old]
  for (const c of add) {
    const i = out.findIndex((x) => x.kind === c.kind)
    if (i < 0) out.push(c)
    else if (c.kind === 'without' && out[i]!.kind === 'without') out[i] = { kind: 'without', equipment: [...new Set([...(out[i] as { equipment: Equipment[] }).equipment, ...c.equipment])] }
    else out[i] = c
  }
  return out
}

function validateConstraints(cs: readonly TodayConstraint[]): string | undefined {
  for (const c of cs) {
    if (c.kind === 'minutes' && !(Number.isFinite(c.minutes) && c.minutes >= 10 && c.minutes <= 180)) return 'Pick between 10 and 180 minutes.'
    if (c.kind === 'without' && (!c.equipment.length || c.equipment.some((e) => !EQUIPMENT.includes(e) || e === 'none'))) return 'That is not equipment the coach knows.'
    if (c.kind === 'readiness' && ![1, 2, 3, 4, 5].includes(c.readiness)) return 'Readiness goes from 1 to 5.'
    if (c.kind === 'sore' && (!c.groups.length || c.groups.some((g) => !GROUPS.includes(g)))) return 'That is not a muscle group the coach knows.'
    if (c.kind === 'spare' && !AREAS.includes(c.area)) return 'That is not a body area the coach knows.'
  }
  return undefined
}

// ---- the app coach ---------------------------------------------------------------------------------------------

/** The app coach. Runs on the phone, deterministic, free. */
export function createCoachM2(repos: CoachM2Repos, opts: CoachOptions): CoachM2 {
  const runsOf: () => Promise<RunResult[]> = opts.runs ?? (() => repos.kv.get<RunResult[]>(KV_RUNS, []))
  const core = createCoachCore(repos, { ...opts, runs: runsOf })
  const { engine, pool, clock, coach: base } = core
  const ladders = engine.ladders ?? COACH_LADDERS
  const off = offsetFn(opts.utcOffsetMin)
  const byId = new Map(pool.map((m) => [m.id, m]))
  const oenv = { pool, ladders }
  const unitOf = async (): Promise<WeightUnit> => {
    try { return (await repos.profile?.getSettings())?.weightUnit === 'lb' ? 'lb' : 'kg' } catch { return 'kg' }
  }
  const readPending = async (now: number): Promise<PendingLimit[]> =>
    (await repos.kv.get<PendingLimit[]>(KV_PENDING_LIMITS, [])).filter((l) => l.until === undefined || l.until > now)

  const dateOf = (t: number): string => new Date(t + off(t) * 60_000).toISOString().slice(0, 10)
  const dayStartOf = (t: number): number => localDay(t, off) * DAY_MS - off(t) * 60_000
  const emptyToday = (now: number): TodayState => ({ date: dateOf(now), constraints: [] })
  const readToday = async (now: number): Promise<TodayState> => {
    const v = await repos.kv.get<TodayState | null>(KV_TODAY, null)
    return v && v.date === dateOf(now) ? v : emptyToday(now)
  }

  async function loadRec(now: number) {
    const found = await core.load()
    if (!found) throw new NoProgram()
    const rec = await core.ensureBlock(found.id, found.rec, now)
    return { id: found.id, rec }
  }

  /** The program revision a proposal is computed against. */
  async function revisionOf(id: string, rec: { overrides?: Override[] }, now: number): Promise<string> {
    const row = await repos.programs.get(id)
    return `${row?.updatedAt ?? 0}:${rec.overrides?.length ?? 0}:${dateOf(now)}`
  }

  function beforeFrom(cs: readonly TodayConstraint[], now: number): CheckIn | undefined {
    let readiness: CheckIn['readiness']
    let soreness: MuscleGroup[] = []
    let minutes: number | undefined
    for (const c of cs) {
      if (c.kind === 'readiness') readiness = c.readiness
      else if (c.kind === 'sore') soreness = c.groups
      else if (c.kind === 'minutes') minutes = c.minutes
    }
    if (readiness === undefined && !soreness.length && minutes === undefined) return undefined
    return { at: now, scope: 'before', soreness, source: 'tap', ...(readiness !== undefined ? { readiness } : {}), ...(minutes !== undefined ? { timeAvailableMin: minutes } : {}) }
  }

  // -- applying "no ..." and swaps to a plan ----------------------------------------------------------------------------

  interface Ctx { program: Program; state: CoachState; weekIndex: 0 | 1 | 2 | 3 }
  const levelFn = (c: Ctx) => (p: Pattern) => c.state.level[p] ?? c.program.assessment.level

  function withoutPass(plan: SessionPlan, without: readonly Equipment[], c: Ctx): { plan: SessionPlan; sentences: string[] } {
    const needs = (id: string) => (byId.get(id)?.equipment ?? []).filter((e) => without.includes(e))
    if (!plan.items.some((it) => needs(it.moveId).length)) return { plan, sentences: [] }
    const used = new Set(plan.items.map((i) => i.moveId))
    const out: PlannedExercise[] = []
    const sentences: string[] = []
    const gone = new Set<string>()
    for (const it of plan.items) {
      const mv = byId.get(it.moveId)
      const hit = needs(it.moveId)
      if (!mv || !hit.length) { out.push(it); continue }
      gone.add(it.moveId)
      if (it.role === 'warmup') continue
      const best = rankSwaps({ ...oenv, assessment: c.program.assessment, level: levelFn(c) }, { moveId: mv.id, because: 'equipment', without, exclude: used, limit: 1 })[0]
      const eq = equipmentWords(hit)
      if (best) {
        used.add(best.move.id)
        out.push(buildReplacement(best.move, it, c.program, oenv, { level: levelFn(c)(best.move.pattern), week: c.weekIndex, state: c.state }))
        sentences.push(explain('without_swap', { equipment: eq, from: mv.name.toLowerCase(), to: best.move.name.toLowerCase() }).text)
      } else {
        sentences.push(explain('without_drop', { equipment: eq, from: mv.name.toLowerCase() }).text)
      }
    }
    const items = out.filter((it) => !(it.role === 'warmup' && gone.has(it.moveId)))
    return { plan: { ...plan, items, estMin: estimateMinutes({ items }) }, sentences }
  }

  function swapsPass(plan: SessionPlan, swaps: readonly { moveId: string; toMoveId: string }[], c: Ctx): { plan: SessionPlan; sentences: string[] } {
    if (!swaps.length) return { plan, sentences: [] }
    let items = plan.items
    const sentences: string[] = []
    for (const s of swaps) {
      const to = byId.get(s.toMoveId)
      const from = byId.get(s.moveId)
      if (!to || !from || !items.some((i) => i.moveId === s.moveId && i.role !== 'warmup')) continue
      items = items.filter((i) => !(i.role === 'warmup' && i.moveId === s.moveId)).map((i) => (i.moveId === s.moveId && i.role !== 'warmup'
        ? buildReplacement(to, i, c.program, oenv, { level: levelFn(c)(to.pattern), week: c.weekIndex, state: c.state }) : i))
      sentences.push(explain('swap_today', { from: from.name.toLowerCase(), to: to.name.toLowerCase() }).text)
    }
    return { plan: { ...plan, items, estMin: estimateMinutes({ items }) }, sentences }
  }

  // -- today ------------------------------------------------------------------------------------------------------------

  interface Composed {
    day: NextSession
    why: string
    changes: string[]
    pos: ReturnType<typeof weekPosition>
    program: Program
    sessionId?: string
    done: boolean
    doneSentences: string[]
    generated: boolean
    /** The person's best set per move, for the gold eggs. */
    bests: ReadonlyMap<string, Best>
  }

  const rungIndex = (m: { ladder?: { id: string; stepKey: string } }): number =>
    m.ladder ? ladders.find((l) => l.id === m.ladder!.id)?.steps.findIndex((s) => s.key === m.ladder!.stepKey) ?? -1 : -1

  /** "ring rows move up a rung", "bench press goes to 62.5 kg": the one change that matters in a planned day, or nothing. */
  function progressPhrase(plan: SessionPlan, history: readonly Performance[]): string {
    const lead = plan.items.find((i) => i.role === 'skill' || i.role === 'main')
    const mv = lead && byId.get(lead.moveId)
    if (!lead || !mv) return ''
    const name = mv.name.toLowerCase()
    const mine = history.filter((p) => p.moveId === lead.moveId).sort((a, b) => b.at - a.at)[0]
    if (!mine) {
      const sameLadder = mv.ladder ? history.filter((p) => byId.get(p.moveId)?.ladder?.id === mv.ladder!.id && byId.get(p.moveId)?.pattern === mv.pattern).sort((a, b) => b.at - a.at)[0] : undefined
      const prev = sameLadder && byId.get(sameLadder.moveId)
      if (prev && rungIndex(mv) > rungIndex(prev)) return `${name} moves up a rung`
      return ''
    }
    const was = mine.planned
    if (typeof lead.loadKg === 'number' && typeof was.loadKg === 'number' && lead.loadKg > was.loadKg) return `${name} goes to ${lead.loadKg} kg`
    if (lead.reps && was.reps && lead.reps[1] > was.reps[1]) return `${name} aims for ${lead.reps[1]} reps`
    if (lead.holdSec && was.holdSec && lead.holdSec > was.holdSec) return `${name} holds for ${lead.holdSec} s`
    return ''
  }

  async function compose(now: number, tdy: TodayState, o: { ignoreDone?: boolean } = {}): Promise<Composed> {
    const { id, rec } = await loadRec(now)
    void id
    const dayStart = dayStartOf(now)
    const isTodaysBefore = (c: CheckIn) => c.scope === 'before' && !c.sessionId && c.at >= dayStart
    const { state, program, history, runs } = await core.stateOf(rec, now, isTodaysBefore)
    const bests = bestsOf(history)
    const spare = tdy.constraints.find((c): c is Extract<TodayConstraint, { kind: 'spare' }> => c.kind === 'spare')
    if (spare) state.exclusions = [...state.exclusions, { area: spare.area, until: endOfLocalDay(now, off(now)) }]
    const pos = weekPosition(program, now, opts.utcOffsetMin)
    const planned = pos.week?.days.find((d) => d.weekday === pos.weekday)
    const c: Ctx = { program, state, weekIndex: pos.weekIndex }
    const weekKind = pos.week?.kind ?? 'loading'

    // a coached session that was started today stands for the day, open or finished
    if (!o.ignoreDone) {
      let mine: { s: import('../data/repo').Session; plan: SessionPlan } | undefined
      for (const v of (await core.coachedSessions(rec)).values()) if (dateOf(v.s.startedAt) === dateOf(now)) mine = v
      if (mine) {
        const done = mine.s.completedAt !== undefined
        let sentences: string[] = []
        if (done) sentences = await base.adapt(mine.s.id).then((r) => r.sentences, () => [])
        const why = weekKind === 'deload' ? explain('deload_week', { week: pos.weekIndex + 1 }).text
          : (mine.plan.explanation && CONSTRAINT_CODES.has(mine.plan.explanation.code) ? mine.plan.explanation.text
            : explain('day_plan', { week: pos.weekIndex + 1, focus: focusOf(mine.plan.items), change: '' }).text)
        return { day: { kind: 'session', plan: mine.plan }, why, changes: [], pos, program, sessionId: mine.s.id, done, doneSentences: sentences, generated: mine.plan.source === 'generated', bests }
      }
    }

    const before = beforeFrom(tdy.constraints, now)
    // an engine sentence counts as today's taps only when it is not the sentence the plan says without them: a plan
    // already trimmed to its own time budget says "time_short" by itself, and 180 minutes or "without a rower" change nothing
    let baseline: Explanation | undefined
    let baselineRead = false
    const baselineText = (read: () => Explanation | undefined): string | undefined => {
      if (!baselineRead) { baseline = read(); baselineRead = true }
      return baseline?.text
    }
    const fromTaps = (e: Explanation | undefined, read: () => Explanation | undefined): boolean =>
      e !== undefined && before !== undefined && CONSTRAINT_CODES.has(e.code) && e.text !== baselineText(read)
    const without = tdy.constraints.find((x): x is Extract<TodayConstraint, { kind: 'without' }> => x.kind === 'without')
    const changes: string[] = []
    // away from home: the program's own days were rebuilt for the equipment; what the person's state would put back
    // (a ladder rung that needs rings) goes through the same "no ..." pass, and hotel dumbbells top out
    const away = activeAway(rec.overrides, dateOf(now))
    const post = (plan: SessionPlan): SessionPlan => {
      let p = plan
      if (without) { const r = withoutPass(p, without.equipment, c); p = r.plan; changes.push(...r.sentences) }
      if (tdy.swaps?.length) { const r = swapsPass(p, tdy.swaps, c); p = r.plan; changes.push(...r.sentences) }
      if (away) {
        const gone = missingEquipment(EQUIPMENT, away.equipment)
        if (gone.length) p = withoutPass(p, gone, c).plan
        if (away.dumbbellMaxKg) {
          const items = capDumbbells(p.items, away.dumbbellMaxKg, byId)
          if (items.some((it, k) => it !== p.items[k])) { p = { ...p, items }; changes.push(`Dumbbells are capped at ${away.dumbbellMaxKg} kg while you are away.`) }
        }
        changes.unshift(explain('away', { until: dateWords(away.to), equipment: equipmentWords(away.equipment.filter((e) => e !== 'none')) || 'what you have' }).text)
      }
      return p
    }
    // an old program can still plan work a careful limit takes out; the effective program already left it out
    const carefulNote = (): string | undefined => {
      const sentence = carefulSentence(carefulAreas(program.assessment.limits))
      if (!sentence) return undefined
      const raw = weekPosition(rec.program, now, opts.utcOffsetMin).week?.days.find((d) => d.weekday === pos.weekday)?.session
      const ex = carefulExcludedPatterns(carefulAreas(program.assessment.limits))
      return raw?.items.some((it) => it.role !== 'warmup' && ex.has(byId.get(it.moveId)?.pattern as Pattern)) ? sentence : undefined
    }
    const constraintExplanation = (e: Explanation | undefined, read: () => Explanation | undefined): void => {
      // only what today's taps caused: a plan that was already trimmed to its own time budget says "time_short" on its
      // own, and that is not a change the person asked for
      if (e && fromTaps(e, read)) changes.unshift(e.text)
    }
    if (spare) changes.push(explain('spare_area', { area: areaWord(spare.area) }).text)

    const generatedDay = (): Composed => {
      const stable = dayStart + DAY_MS - 1
      // tomorrow's lead lift stays out of today's guided workout: it would be the same lift two days running
      const nx = nextPlanned(program, pos.abs, pos.weekday)
      const lead = nx?.day.session?.items.find((i) => i.role === 'skill' || i.role === 'main')?.moveId
      const avoid = lead ? [lead] : []
      const patterns = tdy.draftFocus ? FOCUS_DRAFT_PATTERNS[tdy.draftFocus] : undefined
      let plan = engine.generateSession(program.goal, program.assessment, state, before, { seed: program.seed, now: stable, history, avoid, ...(patterns ? { patterns } : {}) })
      const unasked = (): Explanation | undefined => engine.generateSession(program.goal, program.assessment, state, undefined, { seed: program.seed, now: stable, history, avoid, ...(patterns ? { patterns } : {}) }).explanation
      constraintExplanation(plan.explanation, unasked)
      plan = post(plan)
      const why = plan.explanation && (fromTaps(plan.explanation, unasked) || STATE_CODES.has(plan.explanation.code)) ? plan.explanation.text
        : explain('generated', { focus: focusOf(plan.items) }).text
      return { day: { kind: 'session', plan }, why, changes, pos, program, done: false, doneSentences: [], generated: true, bests }
    }
    // a session the model composed and the engine built stands for the day as it is
    if (tdy.draft) {
      const plan = tdy.draft.plan
      return { day: { kind: 'session', plan }, why: plan.explanation?.text ?? explain('draft').text, changes, pos, program, done: false, doneSentences: [], generated: true, bests }
    }
    if (tdy.generated) return generatedDay()

    const today = engine.planToday(program, state, before, now)
    if ('rest' in today) {
      const recentDays = new Set<string>([...history.map((p) => dateOf(p.at)), ...runs.map((r) => dateOf(r.at))])
      let n = 0
      while (n < 2 && recentDays.has(dateOf(now - (n + 1) * DAY_MS))) n++
      const nx = nextPlanned(program, pos.abs, pos.weekday)
      const next = nx ? (nx.daysAhead === 1 ? 'tomorrow' : WEEKDAYS[nx.weekday]!) : undefined
      const why = explain('rest_day', { ...(n >= 2 ? { prev: 'two hard days' } : n === 1 ? { prev: "yesterday's session" } : {}), ...(next ? { next } : {}) }).text
      return { day: { kind: 'rest', explanation: today.rest }, why, changes, pos, program, done: false, doneSentences: [], generated: false, bests }
    }
    if (!('items' in today)) {
      const swapped = planned?.explanation && (planned.explanation.code === 'run_swapped' || planned.explanation.code === 'run_downgraded')
      let run = today
      const cap = tdy.constraints.find((x): x is Extract<TodayConstraint, { kind: 'minutes' }> => x.kind === 'minutes')
      if (cap && runMinutes(run) > cap.minutes) {
        run = { ...run, durationSec: Math.max(600, cap.minutes * 60) }
        changes.push(`The run is cut to ${runMinutes(run)} minutes to fit your time.`)
      }
      // a run reported today stands for the day, like a finished session does
      if (!o.ignoreDone && runs.some((r) => dateOf(r.at) === dateOf(now))) {
        return { day: { kind: 'run', run }, why: 'You ran today.', changes: [], pos, program, done: true, doneSentences: ['Run logged. The coach counts it toward this week.'], generated: false, bests }
      }
      const why = swapped ? planned!.explanation!.text
        : explain('run_day', { kind: runName(run), minutes: runMinutes(run), ...(run.modality ? {} : { zone: run.zone }), why: run.modality ? 'running is off the table while a limit is on' : RUN_WHY[run.kind] }).text
      return { day: { kind: 'run', run }, why, changes, pos, program, done: false, doneSentences: [], generated: false, bests }
    }
    const unasked = (): Explanation | undefined => {
      const t = engine.planToday(program, state, undefined, now)
      return 'items' in t ? t.explanation : undefined
    }
    constraintExplanation(today.explanation, unasked)
    const plan = post(today)
    const cn = carefulNote()
    if (cn) changes.push(cn)
    const code = today.explanation?.code
    const why = code && (fromTaps(today.explanation, unasked) || STATE_CODES.has(code)) ? today.explanation!.text
      : weekKind === 'deload' ? explain('deload_week', { week: pos.weekIndex + 1 }).text
        : explain('day_plan', { week: pos.weekIndex + 1, focus: focusOf(plan.items), change: progressPhrase(plan, history) }).text
    return { day: { kind: 'session', plan }, why, changes, pos, program, done: false, doneSentences: [], generated: false, bests }
  }

  async function nextLine(now: number, rec: import('./index').Record_, program: Program): Promise<TodayView['next']> {
    void rec
    const pos = weekPosition(program, now, opts.utcOffsetMin)
    const nx = nextPlanned(program, pos.abs, pos.weekday)
    if (!nx) return undefined
    return { weekday: nx.weekday, daysAhead: nx.daysAhead, kind: nx.day.session ? 'session' : 'run', title: dayTitle(nx.day), ...(dayMinutes(nx.day) ? { minutes: dayMinutes(nx.day) } : {}) }
  }

  async function view(now: number, tdy: TodayState): Promise<TodayView> {
    const c = await compose(now, tdy)
    const found = await core.load()
    const next = found ? await nextLine(now, found.rec, c.program) : undefined
    const prMoves = c.day.kind === 'session'
      ? c.day.plan.items.filter((it) => it.role !== 'warmup' && typeof it.loadKg === 'number' && Math.abs((c.bests.get(it.moveId)?.loadKg ?? -1) - it.loadKg) < 0.011).map((it) => it.moveId)
      : []
    return {
      ...(prMoves.length ? { prMoves } : {}),
      day: c.day, why: c.why, changes: c.changes, constraints: tdy.constraints, blockIndex: c.pos.blockIndex, weekIndex: c.pos.weekIndex,
      weekKind: c.pos.week?.kind ?? 'loading', ...(c.sessionId ? { sessionId: c.sessionId } : {}), done: c.done, doneSentences: c.doneSentences,
      ...(next ? { next } : {}), ...(c.generated ? { generated: true } : {}),
    }
  }

  // -- swap options -----------------------------------------------------------------------------------------------------

  async function swapOptions(moveId: string, o: SwapQueryOptions = {}) {
    const now = clock()
    const { rec } = await loadRec(now)
    const { state, program } = await core.stateOf(rec, now)
    let area = o.area
    if (o.because === 'pain' && !area) {
      const recent = (await repos.checkIns.list({ since: now - 3 * DAY_MS, limit: 20 })).find((c) => c.painArea)
      area = (recent?.painArea as BodyArea | undefined) ?? byId.get(moveId)?.stresses[0]
    }
    const ranked = rankSwaps({ ...oenv, assessment: program.assessment, level: levelFn({ program, state, weekIndex: 0 }) }, {
      moveId, ...(o.because ? { because: o.because } : {}), ...(area ? { area } : {}), ...(o.without ? { without: o.without } : {}), ...(o.exclude ? { exclude: new Set(o.exclude) } : {}),
    })
    return ranked.map((r): SwapOption => ({ moveId: r.move.id, name: r.move.name, reason: r.reason, ...(r.move.catalogId ? { catalogId: r.move.catalogId } : {}) }))
  }

  // -- propose / apply / undo -------------------------------------------------------------------------------------------

  const summaryLine = (v: TodayView): string[] => {
    if (v.day.kind === 'session') {
      const items = v.day.plan.items
      return [`${v.day.plan.estMin || estimateMinutes(v.day.plan)} min · ${sets(items)} sets · ${items.filter((i) => i.role !== 'warmup').length} exercises`]
    }
    return [v.day.kind === 'run' ? `${runName(v.day.run)} ${runMinutes(v.day.run)} min` : 'Rest']
  }

  type Plan = { proposal: Omit<ChangeProposal, 'id' | 'basedOn'>; write: (now: number) => Promise<UndoSpec | { replan: { goal: Goal; assessment: Assessment } }> }

  async function planChange(req: ChangeRequest, now: number): Promise<{ ok: true; plan: Plan; revision: string } | { ok: false; reason: string }> {
    if (!(await core.load())) return planWithoutProgram(req, now)
    const { id, rec } = await loadRec(now)
    const revision = await revisionOf(id, rec, now)
    const { program, state, history } = await core.stateOf(rec, now)
    const pos = weekPosition(program, now, opts.utcOffsetMin)
    const fail = (reason: string) => ({ ok: false as const, reason })
    const ok = (plan: Plan) => ({ ok: true as const, plan, revision })
    const unit = await unitOf()
    const bests = bestsOf(history)
    // the engine's note for an old program's careful limit is on every look at today: it is not a change the person asked for
    const carefulText = carefulSentence(carefulAreas(program.assessment.limits))
    const asked = (v: TodayView): string[] => v.changes.filter((x) => x !== carefulText)
    const todayCard = (v: TodayView, swappedFrom?: ReadonlyMap<string, string>) => v.day.kind === 'session'
      ? previewSession(v.day.plan, { unit, best: bests, ...(swappedFrom ? { swappedFrom } : {}) }) : undefined
    const weekCard = (week: WeekPlan | undefined) => ({ label: 'WEEK · PROPOSED', week: weekPreview(week), rows: weekRows(week) })
    const addOverride = (o: NewOverride): Plan['write'] => async () => {
      const ov = { ...o, id: `o_${hashSeed(JSON.stringify(o), rec.overrides?.length ?? 0, now).toString(36)}`, at: now } as Override
      await core.save({ ...rec, overrides: [...(rec.overrides ?? []), ov] }, id)
      return { type: 'override', overrideId: ov.id }
    }
    const withOverride = (o: NewOverride): Program => applyOverrides(rec.program, [...(rec.overrides ?? []), { ...o, id: 'preview', at: now } as Override], now, oenv)

    switch (req.kind) {
      case 'today': {
        const bad = validateConstraints(req.constraints)
        if (bad) return fail(bad)
        const cur = await readToday(now)
        const baseView = await view(now, cur)
        if (baseView.done) return fail('Today is done. The next session will take it from here.')
        const next: TodayState = { ...cur, constraints: mergeConstraints(cur.constraints, req.constraints) }
        // a rest day, or a run day asked for "strength instead" (no constraints), becomes a guided workout
        if (baseView.day.kind === 'rest' || (baseView.day.kind === 'run' && !req.constraints.length)) next.generated = true
        const after = await view(now, next)
        if (!asked(after).length && !after.generated && JSON.stringify(after.day) === JSON.stringify(baseView.day)) {
          const c0 = req.constraints[0]
          return fail(c0?.kind === 'without' ? `Nothing in today's plan needs ${equipmentWords(c0.equipment)}.` : c0?.kind === 'minutes' ? `Today is already ${baseView.day.kind === 'session' ? baseView.day.plan.estMin : 'under that many'} minutes or less.` : 'That would not change today.')
        }
        const card = todayCard(after)
        return ok({
          proposal: {
            request: req, summary: asked(after)[0] ?? after.why, before: summaryLine(baseView), after: summaryLine(after), scope: 'today', label: 'TODAY · PROPOSED',
            ...(card ? { title: card.title, rows: card.rows } : {}),
          },
          write: async () => {
            // "feeling beat up" is a check-in like the readiness eggs: store the row adapt reads, not just today's constraint
            const rd = req.constraints.find((c): c is Extract<TodayConstraint, { kind: 'readiness' }> => c.kind === 'readiness')
            const sr = req.constraints.find((c): c is Extract<TodayConstraint, { kind: 'sore' }> => c.kind === 'sore')
            if (rd || sr) await repos.checkIns.add({ scope: 'before', soreness: sr?.groups ?? [], at: now, ...(rd ? { readiness: rd.readiness } : {}) })
            await repos.kv.set(KV_TODAY, next); return { type: 'today', prev: cur.constraints.length || cur.generated || cur.swaps?.length ? cur : null } },
        })
      }
      case 'swap': {
        const options = await swapOptions(req.moveId, { scope: req.scope, ...(req.because ? { because: req.because } : {}), ...(req.area ? { area: req.area } : {}), ...(req.exclude ? { exclude: req.exclude } : {}) })
        if (!options.some((x) => x.moveId === req.toMoveId)) return fail('That is not a swap the coach offers for this exercise.')
        const from = byId.get(req.moveId)!
        const to = byId.get(req.toMoveId)!
        const sentence = explain(req.scope === 'today' ? 'swap_today' : 'swap_block', { from: from.name.toLowerCase(), to: to.name.toLowerCase() }).text
        if (req.scope === 'today') {
          const cur = await readToday(now)
          const next: TodayState = { ...cur, swaps: [...(cur.swaps ?? []).filter((s) => s.moveId !== req.moveId), { moveId: req.moveId, toMoveId: req.toMoveId }] }
          const card = todayCard(await view(now, next), new Map([[req.toMoveId, from.name]]))
          return ok({ proposal: { request: req, summary: sentence, before: [from.name], after: [to.name], scope: 'today', label: 'TODAY · PROPOSED', ...(card ? { title: card.title, rows: card.rows } : {}) },
            write: async () => { await repos.kv.set(KV_TODAY, next); return { type: 'today', prev: cur.swaps?.length || cur.constraints.length || cur.generated ? cur : null } } })
        }
        return ok({ proposal: { request: req, summary: sentence, before: [from.name], after: [to.name], scope: 'block', label: 'REST OF BLOCK · PROPOSED', rows: [{ name: to.name, moveId: to.id, note: `swapped from ${from.name.toLowerCase()}` }] },
          write: addOverride({ kind: 'swap', blockIndex: pos.blockIndex, fromWeek: pos.abs, moveId: req.moveId, toMoveId: req.toMoveId }) })
      }
      case 'move_day': {
        const week = pos.week
        const d = week?.days.find((x) => x.weekday === req.from)
        if (![req.from, req.to].every((n) => Number.isInteger(n) && n >= 0 && n <= 6) || req.from === req.to) return fail('Pick two different days of this week.')
        if (!d || d.type === 'rest' || !(d.session || d.run)) return fail(`${WEEKDAYS[req.from]} is a rest day, so there is nothing to move.`)
        if (req.to < pos.weekday || req.from < pos.weekday) return fail('That day has already passed this week.')
        const other = week!.days.find((x) => x.weekday === req.to)
        const heavy = (x?: { lowerBodyLoad: string }) => x?.lowerBodyLoad === 'heavy'
        const adj = (wd: number) => week!.days.some((x) => Math.abs(x.weekday - wd) === 1 && heavy(x) && x.weekday !== req.from)
        if (heavy(d) && adj(req.to)) return fail('Heavy leg days need a day between them.')
        if (heavy(other) && adj(req.from)) return fail('Heavy leg days need a day between them.')
        const moved = withOverride({ kind: 'move_day', week: pos.abs, from: req.from, to: req.to })
        const after = moved.blocks[pos.blockIndex]?.weeks[pos.weekIndex]
        return ok({
          proposal: { request: req, summary: explain('move_day', { from: WEEKDAYS[req.from]!, to: WEEKDAYS[req.to]! }).text, before: weekLines(week), after: weekLines(after), scope: 'week', ...weekCard(after) },
          write: addOverride({ kind: 'move_day', week: pos.abs, from: req.from, to: req.to }),
        })
      }
      case 'skip_day': {
        const d = pos.week?.days.find((x) => x.weekday === req.weekday)
        if (!Number.isInteger(req.weekday) || req.weekday < 0 || req.weekday > 6) return fail('Pick a day of this week.')
        if (!d || d.type === 'rest' || !(d.session || d.run)) return fail(`${WEEKDAYS[req.weekday] ?? 'That day'} is already a rest day.`)
        if (req.weekday < pos.weekday) return fail('That day has already passed this week.')
        const after = withOverride({ kind: 'skip_day', week: pos.abs, weekday: req.weekday }).blocks[pos.blockIndex]?.weeks[pos.weekIndex]
        return ok({
          proposal: { request: req, summary: explain('skip_day', { day: WEEKDAYS[req.weekday]! }).text, before: weekLines(pos.week), after: weekLines(after), scope: 'week', ...weekCard(after) },
          write: addOverride({ kind: 'skip_day', week: pos.abs, weekday: req.weekday }),
        })
      }
      case 'draft': {
        if (!(Number.isFinite(req.minutes) && req.minutes >= 10 && req.minutes <= 120)) return fail('Pick between 10 and 120 minutes.')
        const bad = validateConstraints(req.constraints ?? [])
        if (bad) return fail(bad)
        const cur = await readToday(now)
        const baseView = await view(now, cur)
        if (baseView.done) return fail('Today is done. The next session will take it from here.')
        const cs = mergeConstraints(cur.constraints, [{ kind: 'minutes', minutes: req.minutes }, ...(req.constraints ?? [])])
        let next: TodayState
        let warning: string | undefined
        if (req.moves?.length) {
          const spared = [...state.exclusions.filter((e) => e.until === undefined || e.until > now).map((e) => e.area)]
          const r = buildDraft(req, { pool, ladders, program, state, history, now: dayStartOf(now) + DAY_MS - 1, unit, spared })
          if (!r.ok) return fail(r.reason)
          warning = r.warning
          next = { ...cur, constraints: cs, generated: true, draft: { plan: r.plan } }
        } else {
          // no moves: today's planned session is reworked under the constraints; a rest or run day becomes a guided workout of that focus
          next = { ...cur, constraints: cs, ...(baseView.day.kind !== 'session' ? { generated: true, draftFocus: req.focus } : {}) }
        }
        const after = await view(now, next)
        if (!req.moves?.length && !asked(after).length && !after.generated && JSON.stringify(after.day) === JSON.stringify(baseView.day)) {
          return fail(`Today is already ${baseView.day.kind === 'session' ? baseView.day.plan.estMin : 'under that many'} minutes or less.`)
        }
        const card = todayCard(after)
        return ok({
          proposal: {
            request: req, summary: after.day.kind === 'session' && after.generated ? after.why : asked(after)[0] ?? after.why, before: summaryLine(baseView), after: summaryLine(after), scope: 'today',
            label: 'TODAY · PROPOSED', ...(card ? { title: card.title, rows: card.rows } : {}), ...(warning ? { warning } : {}),
          },
          write: async () => {
            const rd = (req.constraints ?? []).find((c): c is Extract<TodayConstraint, { kind: 'readiness' }> => c.kind === 'readiness')
            const sr = (req.constraints ?? []).find((c): c is Extract<TodayConstraint, { kind: 'sore' }> => c.kind === 'sore')
            if (rd || sr) await repos.checkIns.add({ scope: 'before', soreness: sr?.groups ?? [], at: now, ...(rd ? { readiness: rd.readiness } : {}) })
            await repos.kv.set(KV_TODAY, next)
            return { type: 'today', prev: cur.constraints.length || cur.generated || cur.swaps?.length || cur.draft ? cur : null }
          },
        })
      }
      case 'retype_day': {
        if (!Number.isInteger(req.weekday) || req.weekday < 0 || req.weekday > 6) return fail('Pick a day of the week.')
        // a day that already passed this week changes from next week on
        const fromWeek = pos.abs + (req.weekday < pos.weekday ? 1 : 0)
        const week = program.blocks[Math.floor(fromWeek / 4)]?.weeks[fromWeek % 4]
        const r = planRetype(week, req.weekday, req.focus, byId)
        if (!r.ok) return fail(r.reason)
        const o: NewOverride = { kind: 'retype', blockIndex: Math.floor(fromWeek / 4), fromWeek, weekday: req.weekday, focus: req.focus, ...(r.plan.trade ? { trade: r.plan.trade } : {}) }
        const after = withOverride(o).blocks[o.blockIndex]?.weeks[fromWeek % 4]
        return ok({
          proposal: { request: req, summary: r.plan.sentence, before: weekLines(week), after: weekLines(after), scope: 'block', ...weekCard(after), ...(fromWeek > pos.abs ? { label: 'NEXT WEEK · PROPOSED' } : {}) },
          write: addOverride(o),
        })
      }
      case 'away': {
        const ymd = /^\d{4}-\d{2}-\d{2}$/
        if (!ymd.test(req.from) || !ymd.test(req.to) || Number.isNaN(Date.parse(`${req.from}T12:00:00Z`)) || Number.isNaN(Date.parse(`${req.to}T12:00:00Z`))) return fail('Dates are YYYY-MM-DD.')
        const today = dateOf(now)
        if (req.to < req.from) return fail('The trip cannot end before it starts.')
        if (req.to < today) return fail('That trip is already over.')
        if ((Date.parse(`${req.to}T12:00:00Z`) - Date.parse(`${req.from}T12:00:00Z`)) / DAY_MS > 28) return fail('Away weeks are planned up to 4 weeks at a time.')
        if (!req.equipment.length || req.equipment.some((e) => !EQUIPMENT.includes(e))) return fail('That is not equipment the coach knows.')
        if (req.dumbbellMaxKg !== undefined && !(req.dumbbellMaxKg > 0 && req.dumbbellMaxKg <= 100)) return fail('Dumbbells go up to 100 kg here.')
        const from = req.from < today ? today : req.from
        const days = awayDays(program, from, req.to, opts.utcOffsetMin)
        if (!days.length) return fail('There is nothing to plan in that window.')
        const o: NewOverride = { kind: 'away', from, to: req.to, equipment: req.equipment, ...(req.dumbbellMaxKg !== undefined ? { dumbbellMaxKg: req.dumbbellMaxKg } : {}), days }
        const eff = withOverride(o)
        const weekAt = (p: Program, w: number) => p.blocks[Math.floor(w / 4)]?.weeks[w % 4]
        const first = days[0]!.week
        const sessionsChanged = days.filter((d) => weekAt(program, d.week)?.days.find((x) => x.weekday === d.weekday)?.session)
        if (!sessionsChanged.length) return fail('There are no strength sessions in that window, so nothing needs planning for the equipment.')
        // what changed: for each rebuilt session, the moves that are new there, set against the ones the program had
        const rows: ProposalRow[] = []
        for (const d of sessionsChanged) {
          const was = weekAt(program, d.week)?.days.find((x) => x.weekday === d.weekday)?.session
          const now_ = weekAt(eff, d.week)?.days.find((x) => x.weekday === d.weekday)?.session
          if (!was || !now_) continue
          const old = was.items.filter((i) => i.role !== 'warmup')
          const fresh = now_.items.filter((i) => i.role !== 'warmup')
          for (const it of fresh) {
            if (old.some((x) => x.moveId === it.moveId) || rows.some((r) => r.moveId === it.moveId)) continue
            const mv = byId.get(it.moveId)
            const twin = old.find((x) => byId.get(x.moveId)?.pattern === mv?.pattern && !fresh.some((y) => y.moveId === x.moveId))
            rows.push({ name: mv?.name ?? it.moveId, moveId: it.moveId, ...(twin ? { note: `swapped from ${nameOf(byId, twin.moveId).toLowerCase()}` } : {}) })
          }
        }
        const label = first > pos.abs ? 'NEXT WEEK · PROPOSED' : 'AWAY · PROPOSED'
        return ok({
          proposal: {
            request: req, summary: explain('away', { until: dateWords(req.to), equipment: equipmentWords(req.equipment.filter((e) => e !== 'none')) || 'what you have' }).text,
            before: weekLines(weekAt(program, first)), after: weekLines(weekAt(eff, first)), scope: 'week', ...weekCard(weekAt(eff, first)), label, rows: rows.slice(0, 6),
            note: `Your usual program comes back on ${dateWords(nextDay(req.to))}.`,
          },
          write: addOverride(o),
        })
      }
      case 'checkin': {
        // the Finish screen knows the logged exercise id (a catalog id or a ladder step); the engine speaks pool ids
        const c = req.moveId ? { ...req, moveId: poolMoveId(req.moveId) } : req
        const s = await repos.sessions.get(c.sessionId)
        const plan = core.planOf(s)
        if (!s || !plan) return fail('That session did not come from the coach.')
        const item = c.moveId ? plan.items.find((i) => i.moveId === c.moveId && i.role !== 'warmup') : undefined
        if (c.moveId && !item) return fail('That exercise is not in this session.')
        const name = c.moveId ? nameOf(byId, c.moveId) : 'the session'
        const summary = EXCUSING.has(c.cause)
          ? (item ? excusedSentence(c.cause, { name, item, move: byId.get(c.moveId!), unit }) : SESSION_EXCUSED(c.cause))
          : c.cause === 'too_heavy' ? `Noted: ${name} was too heavy. The coach's usual rules for a hard day stand.`
            : `Noted: ${name} was too light. The coach moves it up when you reach the top of the range.`
        return ok({
          proposal: { request: c, summary, before: [], after: [summary], scope: 'today', label: 'CHECK-IN · PROPOSED', confirmOnly: true },
          write: async () => ({ type: 'checkin', rows: await writeCheckin(c, s, now) }),
        })
      }
      case 'deload_week': {
        if (pos.week?.kind === 'deload') return fail('This is already an easy week.')
        const after = withOverride({ kind: 'deload', week: pos.abs }).blocks[pos.blockIndex]?.weeks[pos.weekIndex]
        const total = (w?: typeof pos.week) => (w?.days ?? []).reduce((n, d) => n + (d.session ? sets(d.session.items) : 0), 0)
        return ok({
          proposal: { request: req, summary: explain('week_deload', { week: pos.weekIndex + 1 }).text, before: [`${total(pos.week)} sets this week`], after: [`${total(after)} sets this week`], scope: 'week', ...weekCard(after) },
          write: addOverride({ kind: 'deload', week: pos.abs }),
        })
      }
      case 'limit': {
        if (!AREAS.includes(req.area)) return fail('That is not a body area the coach knows.')
        // no length given means until the user lifts it (Change the plan); the pain shortcut and the chat pass their own weeks
        const weeks = req.severity === 'clear' || req.weeks === undefined ? undefined : Math.round(req.weeks)
        if (weeks !== undefined && (weeks < 1 || weeks > 8)) return fail('A limit lasts 1 to 8 weeks.')
        const until = weeks === undefined ? undefined : now + weeks * WEEK_MS
        const was = limitsAt(rec.program.assessment.limits, rec.overrides ?? [], now).find((l) => l.area === req.area)
        const text = (s?: string) => `${areaWord(req.area)}: ${s ?? 'full training'}`
        return ok({
          proposal: {
            request: req,
            summary: req.severity === 'clear' ? explain('limit_clear', { area: areaWord(req.area) }).text : explain('limit_set', { area: areaWord(req.area), severity: req.severity, ...(weeks ? { weeks } : {}) }).text,
            before: [text(was ? (was.severity === 'avoid' ? 'nothing that loads it' : 'going easy') : undefined)],
            after: [text(req.severity === 'clear' ? undefined : req.severity === 'avoid' ? 'nothing that loads it' : 'going easy')], scope: 'program',
            label: weeks ? `${weeks} ${weeks === 1 ? 'WEEK' : 'WEEKS'} · PROPOSED` : 'LIMIT · PROPOSED',
          },
          write: addOverride({ kind: 'limit', area: req.area, severity: req.severity, ...(until !== undefined ? { until } : {}) }),
        })
      }
      case 'schedule':
      case 'equipment':
      case 'replan': {
        const goal: Goal = req.kind === 'replan' && req.goal ? req.goal : rec.program.goal
        const a0 = rec.program.assessment
        const patch: Partial<Assessment> = req.kind === 'schedule'
          ? { ...(req.daysPerWeek !== undefined ? { daysPerWeek: req.daysPerWeek } : {}), ...(req.preferredDays ? { preferredDays: req.preferredDays } : {}), ...(req.minutesPerSession !== undefined ? { minutesPerSession: req.minutesPerSession } : {}) }
          : req.kind === 'equipment' ? { equipment: req.equipment } : { ...(req.assessment ?? {}) }
        const iv = req.kind === 'replan' ? interviewFields(req, a0, now) : ({ ok: true, patch: {} } as const)
        if (!iv.ok) return fail(iv.reason)
        const assessment: Assessment = { ...a0, ...patch, benchmarks: patch.benchmarks ?? a0.benchmarks, ...iv.patch }
        const bad = validateAssessment(assessment)
        if (bad) return fail(bad)
        const made = await createPreview(goal, assessment, (await core.logs(rec)).history, now)
        if (!made.ok) return fail(made.reason)
        const summary = req.kind === 'schedule' ? explain('schedule', { days: assessment.daysPerWeek, minutes: assessment.minutesPerSession }).text
          : req.kind === 'equipment' ? explain('equipment_set', { equipment: equipmentWords(assessment.equipment.filter((e) => e !== 'none')) || 'no equipment' }).text
            : explain('replan', { weeks: 4 }).text
        const wk = made.preview.blocks[0]?.weeks[0]
        // an anchor above the person's best by more than the usual step still makes a program, with the same warning as a draft
        const warning = req.kind === 'replan' && req.anchors?.length
          ? jumpWarning(req.anchors.map((x) => ({ moveId: x.moveId, loadKg: x.loadKg })), { pool, ladders, assessment, levels: state.level, history, unit })
          : undefined
        return ok({
          proposal: {
            request: req, summary, before: weekLines(pos.week), after: weekLines(wk), scope: 'program', label: 'PROGRAM · PROPOSED', title: programTitle(goal.archetype),
            week: weekPreview(wk), rows: weekRows(wk), ...(req.kind === 'replan' && req.anchors?.length ? { note: ANCHOR_NOTE } : {}), ...(warning ? { warning } : {}),
          },
          write: async () => ({ replan: { goal, assessment } }),
        })
      }
    }
  }

  // ---- programs, interviews, limits before there is a program --------------------------------------------------------

  const ANCHOR_NOTE = 'Your lifts are a starting guess. Week 1 checks them.'

  function validateAssessment(a: Assessment): string | undefined {
    if (![2, 3, 4, 5, 6].includes(a.daysPerWeek)) return 'The coach plans 2 to 6 days a week.'
    if (!(a.minutesPerSession >= 15 && a.minutesPerSession <= 120)) return 'Sessions can be 15 to 120 minutes.'
    if (!a.equipment.length || a.equipment.some((e) => !EQUIPMENT.includes(e))) return 'That is not equipment the coach knows.'
    if (a.preferredDays?.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return 'Preferred days are Monday to Sunday.'
    return undefined
  }

  async function createPreview(goal: Goal, assessment: Assessment, history: Performance[], now: number): Promise<{ ok: true; preview: Program } | { ok: false; reason: string }> {
    try {
      return { ok: true, preview: engine.createProgram({ goal, assessment, history, seed: hashSeed(JSON.stringify(goal), JSON.stringify(assessment)), startedAt: now }) }
    } catch (e) {
      return { ok: false, reason: `That does not fit together: ${e instanceof Error ? e.message : 'try other answers'}.` }
    }
  }

  /** The interview fields of a plan_program request: liked and avoided moves, and the lifts the person gave as benchmarks. */
  function interviewFields(req: Extract<ChangeRequest, { kind: 'replan' }>, base: Assessment, now: number): { ok: true; patch: Partial<Assessment> } | { ok: false; reason: string } {
    const patch: Partial<Assessment> = {}
    const unknown = [...(req.favourites ?? []), ...(req.avoidMoves ?? []), ...(req.anchors ?? []).map((a) => a.moveId)].find((id) => !byId.has(id))
    if (unknown) return { ok: false, reason: `${unknown} is not an exercise the coach knows.` }
    if (req.favourites?.length) patch.favourites = [...new Set(req.favourites)]
    if (req.avoidMoves?.length) patch.avoidMoves = [...new Set(req.avoidMoves)]
    if (patch.favourites?.some((id) => patch.avoidMoves?.includes(id))) return { ok: false, reason: 'A move cannot be both liked and avoided.' }
    if (req.anchors?.length) {
      const bad = req.anchors.find((a) => !(Number.isInteger(a.reps) && a.reps >= 1 && a.reps <= 100) || (a.loadKg !== undefined && !(a.loadKg > 0 && a.loadKg <= 600)))
      if (bad) return { ok: false, reason: `The numbers for ${nameOf(byId, bad.moveId)} do not look right.` }
      const ids = new Set(req.anchors.map((a) => a.moveId))
      patch.benchmarks = [
        ...base.benchmarks.filter((b) => !ids.has(b.moveId)),
        ...req.anchors.map((a) => ({ moveId: a.moveId, reps: a.reps, ...(a.loadKg !== undefined ? { loadKg: a.loadKg } : {}), at: now })),
      ]
    }
    return { ok: true, patch }
  }

  /** Before there is a program: a limit is kept for the first program, and plan_program makes the first program. */
  async function planWithoutProgram(req: ChangeRequest, now: number): Promise<{ ok: true; plan: Plan; revision: string } | { ok: false; reason: string }> {
    const fail = (reason: string) => ({ ok: false as const, reason })
    const pending = await readPending(now)
    const revision = `none:${dateOf(now)}:${JSON.stringify(pending)}`
    if (req.kind === 'limit') {
      if (!AREAS.includes(req.area)) return fail('That is not a body area the coach knows.')
      if (req.severity === 'clear') return fail('There is no limit to clear yet.')
      const weeks = req.weeks === undefined ? undefined : Math.round(req.weeks)
      if (weeks !== undefined && (weeks < 1 || weeks > 8)) return fail('A limit lasts 1 to 8 weeks.')
      const until = weeks === undefined ? undefined : now + weeks * WEEK_MS
      const prev = await repos.kv.get<PendingLimit[]>(KV_PENDING_LIMITS, [])
      const text = (s?: string) => `${areaWord(req.area)}: ${s ?? 'full training'}`
      return { ok: true, revision, plan: {
        proposal: {
          request: req, summary: explain('limit_set', { area: areaWord(req.area), severity: req.severity, ...(weeks ? { weeks } : {}) }).text,
          before: [text()], after: [text(req.severity === 'avoid' ? 'nothing that loads it' : 'going easy')], scope: 'program',
          label: weeks ? `${weeks} ${weeks === 1 ? 'WEEK' : 'WEEKS'} · PROPOSED` : 'LIMIT · PROPOSED',
        },
        write: async () => {
          await repos.kv.set(KV_PENDING_LIMITS, [...prev.filter((l) => l.area !== req.area), { area: req.area, severity: req.severity, ...(until !== undefined ? { until } : {}) }])
          return { type: 'pending_limit', prev }
        },
      } }
    }
    if (req.kind !== 'replan') throw new NoProgram()
    const a = req.assessment ?? {}
    if (!req.goal || !a.level || !a.equipment?.length || !a.daysPerWeek || !a.minutesPerSession) {
      return fail('Setting up needs a goal, a level, equipment, days a week and minutes per session.')
    }
    const start: Assessment = {
      level: a.level, equipment: a.equipment, daysPerWeek: a.daysPerWeek, minutesPerSession: a.minutesPerSession,
      ...(a.preferredDays ? { preferredDays: a.preferredDays } : {}),
      limits: pending.filter((l) => l.until === undefined).map((l) => ({ area: l.area, severity: l.severity })), benchmarks: [],
    }
    const iv = interviewFields(req, start, now)
    if (!iv.ok) return fail(iv.reason)
    const assessment: Assessment = { ...start, ...iv.patch }
    const bad = validateAssessment(assessment)
    if (bad) return fail(bad)
    const goal = req.goal
    const made = await createPreview(goal, assessment, [], now)
    if (!made.ok) return fail(made.reason)
    const wk = made.preview.blocks[0]?.weeks[0]
    return { ok: true, revision, plan: {
      proposal: {
        request: req, summary: explain('replan', { weeks: 4 }).text, before: [], after: weekLines(wk), scope: 'program', label: 'PROGRAM · PROPOSED', title: programTitle(goal.archetype),
        week: weekPreview(wk), rows: weekRows(wk), ...(req.anchors?.length ? { note: ANCHOR_NOTE } : {}),
      },
      write: async () => ({ replan: { goal, assessment } }),
    } }
  }

  /** The rows a check-in writes: the cause, a too-easy tap for "too light", a readiness row; each with what Undo puts back. */
  /** A logged exercise id (catalog id, `step:` key) as the pool move id the plan uses; a pool id stays as it is. */
  const poolMoveId = (id: string): string => core.moveFor(id)?.id ?? id

  async function writeCheckin(c: { sessionId: string; moveId?: string; readiness?: 1 | 2 | 3 | 4 | 5; cause: CheckinCause }, s: import('../data/repo').Session, now: number): Promise<CheckinRestore[]> {
    const rows: CheckinRestore[] = []
    const cause = await repos.checkIns.add({ scope: 'before', sessionId: c.sessionId, soreness: [], notes: causeNote(c.cause, c.moveId), at: now })
    rows.push({ id: cause.id, restore: { scope: 'before', sessionId: c.sessionId, notes: 'cause:undone' } })
    if (c.cause === 'too_light') {
      const ex = c.moveId ? s.exercises.find((e) => core.moveFor(e.exerciseId)?.id === c.moveId) : undefined
      const scope = ex ? 'exercise' : 'session'
      const prev = (await repos.checkIns.list({ sessionId: c.sessionId })).find((x) => x.scope === scope && x.sessionExerciseId === ex?.id)
      const tap = await repos.checkIns.add({ ...(prev ? { id: prev.id } : {}), scope, sessionId: c.sessionId, ...(ex ? { sessionExerciseId: ex.id } : {}), feel: 'too_easy', at: now })
      rows.push({ id: tap.id, restore: { scope, sessionId: c.sessionId, ...(ex ? { sessionExerciseId: ex.id } : {}), ...(prev?.feel ? { feel: prev.feel } : {}) } })
    }
    if (c.readiness !== undefined) {
      const r = await repos.checkIns.add({ scope: 'before', soreness: [], readiness: c.readiness, at: now })
      rows.push({ id: r.id, restore: { scope: 'before', notes: 'cause:undone' } })
    }
    return rows
  }

  async function recordCheckin(c: { sessionId: string; moveId?: string; readiness?: 1 | 2 | 3 | 4 | 5; cause: CheckinCause }): Promise<{ sentences: string[] }> {
    if (!CAUSES.includes(c.cause)) throw new Error('That is not a reason the coach knows.')
    if (c.moveId) c = { ...c, moveId: poolMoveId(c.moveId) }
    const s = await repos.sessions.get(c.sessionId)
    const plan = core.planOf(s)
    if (!s || !plan) throw new Error('This session did not come from the coach.')
    const item = c.moveId ? plan.items.find((i) => i.moveId === c.moveId && i.role !== 'warmup') : undefined
    if (c.moveId && !item) throw new Error('That exercise is not in this session.')
    await writeCheckin(c, s, clock())
    if (EXCUSING.has(c.cause)) {
      return { sentences: [item ? excusedSentence(c.cause, { name: nameOf(byId, c.moveId!), item, move: byId.get(c.moveId!), unit: await unitOf() }) : SESSION_EXCUSED(c.cause)] }
    }
    // too heavy: the rules that were already there stand and speak; too light: the too-easy tap is in, the rules answer it
    const said = await base.adapt(c.sessionId).then((r) => r.sentences.slice(0, 2), () => [] as string[])
    if (said.length) return { sentences: said }
    const name = c.moveId ? nameOf(byId, c.moveId).toLowerCase() : 'it'
    return { sentences: [c.cause === 'too_heavy' ? `Noted. If ${name} misses again, its weight comes down.` : `Noted. ${name[0]!.toUpperCase()}${name.slice(1)} goes up when you reach the top of its range.`] }
  }

  // ---- the moves the model may name ---------------------------------------------------------------------------------

  const USABLE_PATTERNS: Pattern[] = ['squat', 'hinge', 'lunge', 'h_push', 'v_push', 'h_pull', 'v_pull', 'core', 'conditioning', 'carry', 'jump']

  async function usableMoves(o: { now?: number } = {}): Promise<{ pattern: Pattern; ids: string[] }[]> {
    const now = o.now ?? clock()
    const found = await core.load()
    if (!found) {
      // no program yet (the set-up interview): the main lifts, so the model can name an anchor
      const out: { pattern: Pattern; ids: string[] }[] = []
      for (const pattern of USABLE_PATTERNS.slice(0, 7)) {
        const ids = pool.filter((m) => m.pattern === pattern && !m.skill && !m.fallback && m.fatigue >= 2).slice(0, 5).map((m) => m.id)
        if (ids.length) out.push({ pattern, ids })
      }
      return out
    }
    const { rec } = await loadRec(now)
    const { state, program, history } = await core.stateOf(rec, now)
    const gen = makeEnv(program.assessment, ladders, { levels: state.level, extraAvoid: state.exclusions.filter((e) => e.until === undefined || e.until > now).map((e) => e.area) })
    const painful = new Set(Object.values(state.moves).filter((m) => m.painAt.length > 0 && Math.max(...m.painAt) >= now - 14 * DAY_MS).map((m) => m.moveId))
    const out: { pattern: Pattern; ids: string[] }[] = []
    for (const pattern of USABLE_PATTERNS) {
      const fams = buildFamilies(pool, gen, (m) => m.pattern === pattern && !painful.has(m.id))
      const solid = fams.filter((f) => f.moves.some((m) => !m.fallback))
      const ids: string[] = []
      for (const f of solid.length ? solid : fams) {
        if (f.moves.length > 1) {
          // a ladder: the rungs next to where the person is, not the whole climb
          const at = f.moves.findIndex((m) => m.id === pickRung(f, { level: gen.levelOf(pattern), role: 'main', repsHi: 8, assessment: program.assessment, pool, currentMoveId: latestRung(history, f) }).id)
          ids.push(...f.moves.slice(Math.max(0, at - 2), at + 3).map((m) => m.id))
        } else ids.push(f.moves[0]!.id)
      }
      if (ids.length) out.push({ pattern, ids })
    }
    return out
  }

  async function propose(req: ChangeRequest): Promise<ProposeResult> {
    const now = clock()
    try {
      const r = await planChange(req, now)
      if (!r.ok) return r
      return { ok: true, proposal: { id: `p_${hashSeed(JSON.stringify(req), r.revision).toString(36)}`, basedOn: r.revision, ...r.plan.proposal } }
    } catch (e) {
      if (e instanceof NoProgram) return { ok: false, reason: e.message }
      throw e
    }
  }

  async function apply(p: ChangeProposal): Promise<ApplyResult> {
    const now = clock()
    let r
    try { r = await planChange(p.request, now) } catch (e) {
      if (e instanceof NoProgram) return { ok: false, reason: e.message }
      throw e
    }
    if (!r.ok) return { ok: false, reason: r.reason }
    if (r.revision !== p.basedOn) {
      const fresh: ChangeProposal = { id: `p_${hashSeed(JSON.stringify(p.request), r.revision).toString(36)}`, basedOn: r.revision, ...r.plan.proposal }
      return { ok: false, reason: 'Your plan moved on.', fresh }
    }
    const before = await core.load()
    const written = await r.plan.write(now)
    let spec: UndoSpec
    if ('replan' in written) {
      await base.plan(written.replan.goal, written.replan.assessment)
      const fresh = (await core.load())!
      // a re-plan must never forget what the user told the coach about their body: limit overrides that are still in
      // force (including "clear") travel to the new record; block swaps, moved days and deloads belong to the old plan
      const keep: Override[] = (before?.rec.overrides ?? []).filter((o) => o.kind === 'limit' && (o.until === undefined || o.until > now))
      if (!before) {
        // the first program takes in the limits agreed during the interview: the open-ended ones are in its assessment, the timed ones become overrides
        for (const l of await readPending(now)) {
          if (l.until !== undefined) keep.push({ id: `o_${hashSeed(JSON.stringify(l), keep.length, now).toString(36)}`, at: now, kind: 'limit', area: l.area, severity: l.severity, until: l.until })
        }
        await repos.kv.remove(KV_PENDING_LIMITS)
      }
      if (keep.length) await core.save({ ...fresh.rec, overrides: keep }, fresh.id)
      spec = before ? { type: 'plan', oldId: before.id, newId: fresh.id } : { type: 'first', newId: fresh.id }
    } else spec = written
    await repos.kv.set(KV_LAST_APPLY, { id: p.id, at: now, spec } satisfies LastApply)
    return { ok: true, sentences: [r.plan.proposal.summary] }
  }

  async function undo(proposalId: string): Promise<boolean> {
    const last = await repos.kv.get<LastApply | null>(KV_LAST_APPLY, null)
    const now = clock()
    if (!last || last.id !== proposalId || now - last.at > UNDO_MS) return false
    const s = last.spec
    if (s.type === 'today') {
      if (s.prev) await repos.kv.set(KV_TODAY, s.prev)
      else await repos.kv.remove(KV_TODAY)
    } else if (s.type === 'override') {
      const found = await core.load()
      if (!found) return false
      await core.save({ ...found.rec, overrides: (found.rec.overrides ?? []).filter((o) => o.id !== s.overrideId) }, found.id)
    } else if (s.type === 'plan') {
      await repos.programs.activate(s.oldId)
      await repos.programs.archive(s.newId)
    } else if (s.type === 'first') {
      await repos.programs.archive(s.newId)
    } else if (s.type === 'pending_limit') {
      if (s.prev.length) await repos.kv.set(KV_PENDING_LIMITS, s.prev)
      else await repos.kv.remove(KV_PENDING_LIMITS)
    } else {
      for (const r of s.rows) await repos.checkIns.add({ id: r.id, ...r.restore })
    }
    await repos.kv.remove(KV_LAST_APPLY)
    return true
  }

  // -- swapping in a running session ------------------------------------------------------------------------------------

  async function swapInSession(sessionId: string, moveId: string, toMoveId: string, o: { scope?: 'today' | 'block'; because?: SwapBecause; area?: BodyArea } = {}): Promise<SwapInSessionResult> {
    const s = await repos.sessions.get(sessionId)
    const plan = core.planOf(s)
    if (!s || !plan) return { ok: false, reason: 'This session did not come from the coach.' }
    const now = clock()
    const { rec } = await loadRec(now)
    const { state, program } = await core.stateOf(rec, now)
    const options = await swapOptions(moveId, { ...(o.because ? { because: o.because } : {}), ...(o.area ? { area: o.area } : {}), exclude: plan.items.map((i) => i.moveId) })
    if (!options.some((x) => x.moveId === toMoveId)) return { ok: false, reason: 'That is not a swap the coach offers for this exercise.' }
    const to = byId.get(toMoveId)!
    const from = byId.get(moveId)!
    const item = plan.items.find((i) => i.moveId === moveId && i.role !== 'warmup')
    const row = s.exercises.find((e) => core.moveFor(e.exerciseId)?.id === moveId)
    if (!item || !row) return { ok: false, reason: 'That exercise is not in this session.' }
    // the rest-of-the-block swap goes first, so a refusal leaves the session untouched
    if (o.scope === 'block') {
      const pr = await propose({ kind: 'swap', moveId, toMoveId, scope: 'block', ...(o.because ? { because: o.because } : {}), ...(o.area ? { area: o.area } : {}), exclude: plan.items.map((i) => i.moveId) })
      if (!pr.ok) return { ok: false, reason: pr.reason }
      const ar = await apply(pr.proposal)
      if (!ar.ok) return { ok: false, reason: ar.reason }
    }
    const pos = weekPosition(program, now, opts.utcOffsetMin)
    const built = buildReplacement(to, item, program, oenv, { level: state.level[to.pattern] ?? program.assessment.level, week: pos.weekIndex, state })
    const exerciseId = await core.ensureExercise(built)
    const done = row.sets.filter((x) => x.completedAt !== undefined).length
    const target = {
      ...(built.reps ? { reps: built.reps[0] } : {}), ...(typeof built.loadKg === 'number' ? { weightKg: built.loadKg } : {}),
      ...(built.holdSec !== undefined ? { durationSec: built.holdSec } : {}),
    }
    const keepOld = o.because === 'pain'
    const nextId = await repos.sessions.replaceExercise(row.id, exerciseId, {
      sets: Math.max(1, done ? built.sets - done : built.sets), target, restSec: built.restSec, keepOld,
    })
    const kept = keepOld || done > 0
    const items = kept
      ? plan.items.flatMap((i) => (i === item ? [i, built] : [i]))
      : plan.items.filter((i) => !(i.role === 'warmup' && i.moveId === moveId)).map((i) => (i === item ? built : i))
    await repos.sessions.setCoachPlan(sessionId, JSON.stringify({ ...plan, items, estMin: estimateMinutes({ items }) }))
    return { ok: true, sessionExerciseId: nextId, sentence: explain(o.scope === 'block' ? 'swap_block' : 'swap_today', { from: from.name.toLowerCase(), to: to.name.toLowerCase() }).text }
  }

  // -- week turn, block review, history, explain -----------------------------------------------------------------------

  async function weekTurn(o: { now?: number } = {}): Promise<WeekTurn | null> {
    const now = o.now ?? clock()
    const found = await core.load()
    if (!found) return null
    const rec = await core.ensureBlock(found.id, found.rec, now)
    const program = core.effective(rec, now)
    const abs = weekPosition(program, now, opts.utcOffsetMin).abs
    // the marker belongs to one program: a re-plan, a fresh setup or an undo starts its own count
    const stored = await repos.kv.get<{ lastWeek: number; startedAt?: number } | null>(KV_WEEK_TURN, null)
    const marker = stored && stored.startedAt === program.startedAt ? stored : null
    const lastWeek = marker?.lastWeek ?? Math.max(-1, abs - 2)
    if (abs - 1 <= lastWeek) {
      if (!marker) await repos.kv.set(KV_WEEK_TURN, { lastWeek: abs - 1, startedAt: program.startedAt })
      return null
    }
    const origin = weekStartOf(program.startedAt, off)
    const all = await core.logs(rec)
    const runs = await runsOf()
    const coached = [...(await core.coachedSessions(rec)).values()]
    let result: WeekTurn | null = null
    for (let w = lastWeek + 1; w <= abs - 1; w++) {
      const start = weekStartAt(origin, w, off)
      const end = weekStartAt(origin, w + 1, off)
      const state = engine.deriveState(program, all.history.filter((p) => p.at < end), runs.filter((r) => r.at < end), all.checkIns.filter((c) => c.at < end))
      const adaptations = engine.adaptWeek(program, state)
      const week = program.blocks[Math.floor(w / 4)]?.weeks[w % 4]
      const plannedDays = (week?.days ?? []).filter((d) => d.type !== 'rest')
      const done = coached.filter((v) => v.s.completedAt !== undefined && v.s.startedAt >= start && v.s.startedAt < end).length
      const runsDone = runs.filter((r) => r.at >= start && r.at < end).length
      const seen = new Set<string>()
      const sentences = adaptations.map((a) => a.explanation.text).filter((t) => (seen.has(t) ? false : (seen.add(t), true))).slice(0, 4)
      result = {
        week: w, done, planned: plannedDays.filter((d) => d.session).length, runsDone, runsPlanned: plannedDays.filter((d) => d.run && !d.session).length,
        sentences, adaptations, blockEnded: w % 4 === 3,
      }
    }
    await repos.kv.set(KV_WEEK_TURN, { lastWeek: abs - 1, startedAt: program.startedAt })
    return result
  }

  const describeItem = (it: PlannedExercise, loadKg?: number | 'calibrate'): string => {
    const nm = nameOf(byId, it.moveId)
    const amount = it.holdSec ? `${it.holdSec} s hold` : it.reps ? `${it.reps[0]}-${it.reps[1]} reps` : ''
    const load = typeof (loadKg ?? it.loadKg) === 'number' ? `, ${loadKg ?? it.loadKg} kg` : ''
    return `${nm}${amount ? `, ${amount}` : ''}${load}`
  }

  async function blockReview(blockIndex: number): Promise<BlockReview> {
    const now = clock()
    const { rec } = await loadRec(now)
    const { state, program } = await core.stateOf(rec, now)
    const block = program.blocks[blockIndex]
    if (!block) throw new Error(`No block ${blockIndex + 1} in this program`)
    const chainEnd = (id: string): string => { const seen = new Set<string>(); let cur = id; while (!seen.has(cur)) { seen.add(cur); const nx = state.moves[cur]?.supersededBy; if (!nx || !byId.has(nx)) break; cur = nx } return cur }
    const first = block.weeks[0]?.days.flatMap((d) => d.session?.items ?? []) ?? []
    const moves: BlockReview['moves'] = []
    for (const slot of block.slots) {
      if (slot.role !== 'main' && slot.role !== 'skill') continue
      const it = first.find((x) => x.moveId === slot.moveId && x.role !== 'warmup')
      if (!it) continue
      const end = chainEnd(slot.moveId)
      const ms = state.moves[end]
      const reps = ms?.repsByRole?.[slot.role] ?? ms?.reps
      const now_: PlannedExercise = { ...it, moveId: end, ...(reps && it.reps ? { reps: [reps[0], reps[1]] as [number, number] } : {}), ...(ms?.holdSec && it.holdSec ? { holdSec: ms.holdSec } : {}) }
      moves.push({ moveId: slot.moveId, name: nameOf(byId, slot.moveId), from: describeItem(it), to: describeItem(now_, typeof ms?.loadKg === 'number' ? ms.loadKg : it.loadKg) })
    }
    const startOf = weekStartAt(weekStartOf(program.startedAt, off), blockIndex * 4, off)
    const endOf = weekStartAt(weekStartOf(program.startedAt, off), blockIndex * 4 + 4, off)
    const coached = [...(await core.coachedSessions(rec)).values()]
    const sessionsDone = coached.filter((v) => v.s.completedAt !== undefined && v.s.startedAt >= startOf && v.s.startedAt < endOf).length
    const sessionsPlanned = block.weeks.reduce((n, w) => n + w.days.filter((d) => d.session).length, 0)
    const next: string[] = []
    try {
      const nb = program.blocks[blockIndex + 1] ?? engine.nextBlock(rec.program, state)
      const changed = (Object.keys(nb.weeklySetTargets) as MuscleGroup[]).filter((g) => nb.weeklySetTargets[g] !== block.weeklySetTargets[g]).slice(0, 2)
      for (const g of changed) next.push(`${g[0]!.toUpperCase()}${g.slice(1)} goes from ${block.weeklySetTargets[g]} to ${nb.weeklySetTargets[g]} sets a week.`)
      const newOnes = nb.slots.filter((s) => s.role === 'accessory' && !block.slots.some((x) => x.moveId === s.moveId)).map((s) => nameOf(byId, s.moveId).toLowerCase()).slice(0, 3)
      if (newOnes.length) next.push(`New accessories: ${newOnes.join(', ')}.`)
      if (nb.levelAtStart !== block.levelAtStart) next.push(`The block starts at ${nb.levelAtStart} level.`)
      next.push('Main lifts carry on from where you are now.')
    } catch { next.push('Main lifts carry on from where you are now.') }
    return { blockIndex, moves, sessionsDone, sessionsPlanned, next: next.slice(0, 4) }
  }

  async function historySummary(o: { weeks?: number } = {}): Promise<HistorySummary> {
    const weeks = Math.max(1, Math.min(8, Math.round(o.weeks ?? 4)))
    const now = clock()
    const found = await core.load()
    if (!found) throw new NoProgram()
    const since = now - weeks * WEEK_MS
    const all = await core.logs(found.rec)
    const coached = [...(await core.coachedSessions(found.rec)).values()].filter((v) => v.s.startedAt >= since)
    const program = core.effective(found.rec, now)
    const runs = await runsOf()
    // planned: every strength day of the weeks since `since`, up to today
    const pos = weekPosition(program, now, opts.utcOffsetMin)
    let planned = 0
    for (let w = Math.max(0, pos.abs - weeks + 1); w <= pos.abs; w++) {
      const wk = program.blocks[Math.floor(w / 4)]?.weeks[w % 4]
      planned += (wk?.days ?? []).filter((d) => d.session && (w < pos.abs || d.weekday <= pos.weekday)).length
    }
    const byMove = new Map<string, Performance[]>()
    for (const p of all.history.filter((x) => x.at >= since).sort((a, b) => a.at - b.at)) byMove.set(p.moveId, [...(byMove.get(p.moveId) ?? []), p])
    const score = (p: Performance): number => Math.max(...p.sets.map((s) => s.holdSec ?? ((s.loadKg ?? 0) * 100 + (s.reps ?? 0))), 0)
    const text = (p: Performance): string => {
      const w = p.sets.map((s) => s.reps ?? s.holdSec ?? 0)
      const load = p.sets.find((s) => s.loadKg)?.loadKg
      const hold = p.sets.some((s) => s.holdSec)
      return `${p.sets.length} × ${w.every((x) => x === w[0]) ? w[0] : `${Math.min(...w)}-${Math.max(...w)}`}${hold ? ' s' : ''}${load ? ` at ${load} kg` : ''}`
    }
    const moves: HistorySummary['moves'] = [...byMove.entries()].map(([moveId, ps]) => {
      const lastP = ps[ps.length - 1]!
      const bestP = ps.reduce((b, p) => (score(p) > score(b) ? p : b), ps[0]!)
      const half = Math.max(1, Math.floor(ps.length / 2))
      const avg = (xs: Performance[]) => xs.reduce((n, p) => n + score(p), 0) / Math.max(1, xs.length)
      const a = avg(ps.slice(0, half))
      const b = avg(ps.slice(-half))
      return { moveId, name: nameOf(byId, moveId), last: text(lastP), best: text(bestP), trend: ps.length < 2 || Math.abs(b - a) < 0.5 ? 'flat' : b > a ? 'up' : 'down' } as const
    })
    const stored = (await repos.checkIns.list({ since, limit: 60 })).filter((c) => !parseCause(c))
    const exName = new Map<string, string>()
    for (const v of coached) for (const e of v.s.exercises) exName.set(e.id, e.exerciseName)
    const checkIns: HistorySummary['checkIns'] = stored.map((c) => ({
      at: c.at, scope: c.scope,
      text: c.scope === 'before' ? [c.readiness ? `Readiness ${c.readiness}` : '', c.soreness.length ? `sore: ${c.soreness.join(', ')}` : ''].filter(Boolean).join(', ') || 'Checked in'
        : `${c.sessionExerciseId ? `${exName.get(c.sessionExerciseId) ?? 'Exercise'}: ` : ''}${c.painArea ? `pain in your ${areaWord(c.painArea as BodyArea)}` : (c.feel ?? '').replace('_', ' ')}`,
    }))
    const changes: string[] = []
    for (const v of [...coached].filter((x) => x.s.completedAt !== undefined).reverse().slice(0, 6)) {
      const r = await base.adapt(v.s.id).catch(() => undefined)
      for (const t of r?.sentences ?? []) if (!changes.includes(t)) changes.push(t)
      if (changes.length >= 12) break
    }
    // the last 14 days of runs, newest first: what Runr handed over and what was logged here
    const recent = runs.filter((r) => r.at >= now - 14 * DAY_MS).sort((a, b) => b.at - a.at).slice(0, 10).map((r) => ({
      date: dateOf(r.at), kind: r.planned?.kind ?? 'run', km: Math.round(r.distanceM / 100) / 10, minutes: Math.round(r.durationSec / 60),
      ...(r.feel ? { feel: r.feel } : {}), from: r.origin?.source.includes('runr') ? 'runr' as const : 'repr' as const,
    }))
    return {
      weeks, sessionsDone: coached.filter((v) => v.s.completedAt !== undefined).length, sessionsPlanned: planned,
      runsDone: runs.filter((r) => r.at >= since).length, moves, checkIns, changes: changes.slice(0, 12), runs: recent,
    }
  }

  async function explainAbout(about: Parameters<CoachM2['explain']>[0]): Promise<string[]> {
    const now = clock()
    if (about.kind === 'today') {
      const v = await view(now, await readToday(now))
      return [v.why, ...v.changes.filter((c) => c !== v.why)]
    }
    const { rec } = await loadRec(now)
    const { state, program } = await core.stateOf(rec, now)
    const pos = weekPosition(program, now, opts.utcOffsetMin)
    if (about.kind === 'program') {
      const a = program.assessment
      return [
        `Goal: ${program.goal.archetype}, ${a.daysPerWeek} days a week, about ${a.minutesPerSession} minutes.`,
        `Block ${pos.blockIndex + 1}, week ${pos.weekIndex + 1} of 4${pos.week?.kind === 'deload' ? ', an easy week' : ''}.`,
        ...(pos.week ? [`This week: ${weekLines(pos.week).join(', ')}.`] : []),
      ]
    }
    if (about.kind === 'week') {
      const wk = pos.week
      const strength = (wk?.days ?? []).filter((d) => d.session).length
      const runs = (wk?.days ?? []).filter((d) => d.run && !d.session).length
      return [
        wk?.kind === 'deload' ? explain('deload_week', { week: pos.weekIndex + 1 }).text : `Week ${pos.weekIndex + 1} of 4: ${strength} strength ${strength === 1 ? 'session' : 'sessions'} and ${runs} ${runs === 1 ? 'run' : 'runs'}.`,
        ...weekLines(wk).map((l) => `${l}.`),
      ]
    }
    const mv = byId.get(about.moveId)
    if (!mv) return [`The coach does not know a move called ${about.moveId}.`]
    const lines: string[] = []
    const item = (pos.week?.days ?? []).flatMap((d) => d.session?.items ?? []).find((i) => i.moveId === about.moveId && i.role !== 'warmup')
    if (item) lines.push(`${mv.name}: ${describeItem(item)} at about ${item.rir} reps in reserve this week.`)
    else lines.push(`${mv.name} is not in this week's plan.`)
    const found = await core.load()
    const coached = found ? [...(await core.coachedSessions(found.rec)).values()].filter((v) => v.s.completedAt !== undefined).slice(-4).reverse() : []
    for (const v of coached) {
      const r = await base.adapt(v.s.id).catch(() => undefined)
      for (const t of r?.sentences ?? []) if (t.toLowerCase().includes(mv.name.toLowerCase()) && !lines.includes(t)) lines.push(t)
    }
    if (state.moves[about.moveId]?.painAt.length) lines.push(`You flagged pain on ${mv.name.toLowerCase()} recently, so the coach is holding back on it.`)
    return lines.slice(0, 4)
  }

  async function reportRun(r: RunReport): Promise<void> {
    const km = (r.distanceM ?? 0) / 1000
    const ref = r.ref ?? (r.origin ? undefined : coachRef(dateOf(r.at)))
    const res: RunResult = {
      at: r.at, ...(r.planned ? { planned: r.planned } : {}), distanceM: r.distanceM ?? 0, durationSec: r.durationSec,
      avgPaceSecPerKm: km > 0 ? Math.round(r.durationSec / km) : 0, ...(r.feel ? { feel: r.feel } : {}),
      // a run logged by hand answers the day it was logged on; a run from another app names its own day or none
      ...(ref ? { ref } : {}), ...(r.origin ? { origin: r.origin } : {}),
    }
    let runs = await repos.kv.get<RunResult[]>(KV_RUNS, [])
    if (r.origin) {
      // the same run twice (a re-sent report, a deep link opened again) counts once
      if (runs.some((x) => x.origin?.source === r.origin!.source && x.origin.externalId === r.origin!.externalId)) return
      // a run from another app stands in for the run the user logged by hand for the same day
      if (ref) runs = runs.filter((x) => x.origin || (x.ref ?? coachRef(dateOf(x.at))) !== ref)
    }
    await repos.kv.set(KV_RUNS, [...runs, res].sort((a, b) => a.at - b.at).slice(-200))
  }

  async function runHandoff(o: { now?: number } = {}): Promise<RunHandoff | null> {
    const now = o.now ?? clock()
    if (!(await core.load())) return null
    const c = await compose(now, await readToday(now))
    const isRun = (d: DayPlan): boolean => !!d.run && !d.session && d.type !== 'rest' && !d.run.modality
    const weekAt = (w: number) => c.program.blocks[Math.floor(w / 4)]?.weeks[w % 4]
    // noon of a program day, so a daylight-saving shift never moves it to another date
    const dateOfDay = (w: number, weekday: number): string => dateOf(c.pos.start + (w - c.pos.abs) * WEEK_MS + weekday * DAY_MS + DAY_MS / 2)
    const today = dateOf(now)

    let found: { w: number; date: string; run: RunPlan; why?: string } | undefined
    if (c.day.kind === 'run' && !c.done && !c.day.run.modality) found = { w: c.pos.abs, date: today, run: c.day.run, why: c.why }
    for (let w = c.pos.abs; !found && w <= c.pos.abs + 1; w++) {
      for (const d of [...(weekAt(w)?.days ?? [])].sort((a, b) => a.weekday - b.weekday)) {
        if (isRun(d) && (w - c.pos.abs) * 7 + d.weekday - c.pos.weekday > 0) { found = { w, date: dateOfDay(w, d.weekday), run: d.run! }; break }
      }
    }
    if (!found) return null
    const week = [...(weekAt(found.w)?.days ?? [])].sort((a, b) => a.weekday - b.weekday).filter(isRun).map((d) => {
      const date = dateOfDay(found!.w, d.weekday)
      // today's run carries today's changes ("short on time" cuts it); the program's own day says nothing about them
      return { date, run: date === today && c.day.kind === 'run' && !c.day.run.modality ? c.day.run : d.run! }
    })
    if (!week.some((d) => d.date === found!.date)) week.push({ date: found.date, run: found.run })
    week.sort((a, b) => a.date.localeCompare(b.date))
    return { date: found.date, ref: coachRef(found.date), run: found.run, ...(found.why ? { why: found.why } : {}), week }
  }

  async function checkInBefore(tap: Omit<CheckInTap, 'scope'>): Promise<void> {
    const now = clock()
    await repos.checkIns.add({
      scope: 'before', soreness: tap.soreness ?? [], at: tap.at ?? now, ...(tap.readiness ? { readiness: tap.readiness } : {}),
      ...(tap.timeAvailableMin ? { timeAvailableMin: tap.timeAvailableMin } : {}),
    })
    // today's view reads the tap as a constraint, so the plan is redrawn from it
    const cur = await readToday(now)
    const add: TodayConstraint[] = []
    if (tap.readiness) add.push({ kind: 'readiness', readiness: tap.readiness })
    if (tap.soreness?.length) add.push({ kind: 'sore', groups: tap.soreness })
    if (tap.timeAvailableMin) add.push({ kind: 'minutes', minutes: tap.timeAvailableMin })
    if (add.length) await repos.kv.set(KV_TODAY, { ...cur, constraints: mergeConstraints(cur.constraints, add) })
  }

  async function generate(o: { constraints?: TodayConstraint[]; now?: number } = {}) {
    const now = o.now ?? clock()
    const bad = validateConstraints(o.constraints ?? [])
    if (bad) throw new Error(bad)
    const c = await compose(now, { date: dateOf(now), constraints: o.constraints ?? [], generated: true }, { ignoreDone: true })
    if (c.day.kind !== 'session') throw new Error('The coach could not make a workout for today.')
    return { plan: c.day.plan, why: c.why }
  }

  return {
    ...base,
    program: base.program,
    async today(o = {}) {
      const now = o.now ?? clock()
      return view(now, await readToday(now))
    },
    generate,
    swapOptions,
    propose,
    apply,
    undo,
    weekTurn,
    blockReview,
    historySummary,
    explain: explainAbout,
    reportRun,
    runHandoff,
    checkInBefore,
    swapInSession,
    usableMoves,
    recordCheckin,
    poolMoveId,
    async hasProgram() {
      return (await core.load()) !== null
    },
  }
}

export type { Program }

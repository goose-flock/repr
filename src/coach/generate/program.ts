// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Program generator: goal + assessment -> 4-week blocks -> days -> session plans (docs/COACH.md 3, 4, 8).
// Pure and deterministic: the same inputs and seed give the same program.
import type { Ladder } from '../../data/catalog/types'
import type {
  Assessment, Block, DayPlan, Goal, Level, MoveState, MuscleGroup, Pattern, Performance, PlannedExercise, PoolMove, Program,
  Role, RunPlan, SessionPlan, Slot, WeekPlan,
} from '../types'
import { deloadSets, groupLandmarks, MUSCLE_GROUPS, setsForWeek } from '../rules/goals'
import { splitFor, structureFor, TEMPLATES } from '../rules/split'
import { hashSeed, makeRng, toHex, type Rng } from './rng'
import {
  benchmarkIds, buildFamilies, isCareful, makeEnv, pickRung, scoreFamily, type Env, type Family, type ScoreCtx, type Spec,
} from './select'
import { POOL_BY_ID } from '../pool'
import { buildExercise, warmupRamps, type WeekIdx } from './exercise'
import { estimateSeconds, fitToBudget, type FitEntry } from './time'
import { limitedArea, planBlockRuns } from './runs'
import { gapToHeavy, scheduleWeek, weekTemplates } from './schedule'
import { explain, joinNames, WEEKDAY_NAMES } from './text'

export const ENGINE_VERSION = 'gen-1'

export interface BlockInput {
  goal: Goal
  assessment: Assessment
  history: readonly Performance[]
  pool: readonly PoolMove[]
  ladders: readonly Ladder[]
  seed: number
  programId: string
  moveStates?: Readonly<Record<string, MoveState>>   // where each move stands now (holds, loads, rep ranges): the next block continues from it
}
export interface CreateProgramInput {
  goal: Goal
  assessment: Assessment
  history: Performance[]
  pool: readonly PoolMove[]
  ladders: readonly Ladder[]
  seed: number
  startedAt?: number
  startWeekday?: number                      // 0 = Monday: weekday the program starts on; week 1 is scheduled from there
}
/** What the next block inherits (4.3, 4.9). Built by carryFromBlock; the engine may override rungs and levels. */
export interface BlockCarry {
  levelAtStart?: Level
  levels?: Partial<Record<Pattern, Level>>
  keep?: Record<string, string>              // slot id -> move id to keep (mains, skills; the engine passes the current rung)
  rotateOut?: string[]                       // move ids that must not be chosen again where an alternative exists
  runWeeklySec?: number                      // last loading week's run seconds
  runLongestSec?: number                     // the longest single run of that week
  startSets?: Partial<Record<MuscleGroup, number>>   // week-1 targets, e.g. from nextBlockStart
}

const MAX_SETS: Record<Role, number> = { warmup: 2, skill: 3, main: 4, accessory: 3, conditioning: 8 }
const START_SETS: Record<Role, number> = { warmup: 2, skill: 3, main: 3, accessory: 2, conditioning: 5 }
const PUSH: Pattern[] = ['h_push', 'v_push']
const PULL: Pattern[] = ['h_pull', 'v_pull']
const UPPER_GROUPS: MuscleGroup[] = ['chest', 'back', 'delts', 'biceps', 'triceps']
const LABEL: Record<string, string> = {
  full_a: 'full body A', full_b: 'full body B', upper_a: 'upper body A', upper_b: 'upper body B', lower_a: 'lower body A',
  lower_b: 'lower body B', push_a: 'push', push_b: 'push', pull_a: 'pull', pull_b: 'pull', legs_a: 'legs', legs_b: 'legs',
}
const REQUIRED: Record<string, number> = { squat_lunge: 2, hinge: 1, h_push: 1, v_push: 1, h_pull: 1, v_pull: 1, core: 1 }
const startSetsOf = (role: Role, m: PoolMove): number => Math.min(START_SETS[role], m.maxSets ?? Infinity)
const capSets = (r: Rt): number => Math.min(MAX_SETS[r.role], r.move.maxSets ?? Infinity)
const keyOf = (p: Pattern) => (p === 'squat' || p === 'lunge' ? 'squat_lunge' : p)
const ROLE_ORDER: Record<Role, number> = { warmup: 0, skill: 1, main: 2, accessory: 3, conditioning: 4 }

/** A slot as it appears on one training day of one week, with that week's set count. */
interface Rt {
  id: string
  template: string
  spec: Spec
  move: PoolMove
  role: Role
  sets: number
  careful: boolean
  easier?: PoolMove                          // the rung below, for the warm-up
}
interface DayRt { weekday: number; template: string; rts: Rt[] }
type Groups = Record<MuscleGroup, number>

const zeroGroups = (): Groups => Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, 0])) as Groups
const creditOf = (m: PoolMove, sets: number, into: Groups) => {
  for (const g of m.primary) into[g] += sets
  for (const g of m.secondary) into[g] += sets * 0.5
}
const tallyDays = (days: DayRt[]): Groups => {
  const t = zeroGroups()
  for (const d of days) for (const r of d.rts) creditOf(r.move, r.sets, t)
  return t
}

export function programId(goal: Goal, assessment: Assessment, seed: number): string {
  return `prog-${toHex(hashSeed(seed, JSON.stringify(goal), JSON.stringify(assessment)))}`
}

export function createProgram(i: CreateProgramInput): Program {
  const id = programId(i.goal, i.assessment, i.seed)
  const block = generateBlock({ goal: i.goal, assessment: i.assessment, history: i.history, pool: i.pool, ladders: i.ladders, seed: i.seed, programId: id }, 0)
  if (i.startWeekday) startFromWeekday(block.weeks[0], i.startWeekday)
  return {
    id, goal: i.goal, assessment: i.assessment, engineVersion: ENGINE_VERSION, seed: i.seed,
    startedAt: i.startedAt ?? 0, blocks: [block],
  }
}

/**
 * A program that starts mid-week would leave the first week's earlier days in the past. The first of them moves onto the
 * start day so the person trains from day one; the rest move onto later free weekdays only where they keep a rest day
 * between sessions (also against next week's first day); days that find no such weekday are left out.
 */
export function startFromWeekday(week: WeekPlan | undefined, startWeekday: number): void {
  if (!week) return
  const days = week.days
  const past = days.filter((d) => d.weekday < startWeekday && (d.session || d.run)).sort((a, b) => a.weekday - b.weekday)
  const busy = new Set(days.filter((d) => d.weekday >= startWeekday && (d.session || d.run)).map((d) => d.weekday))
  const nextMondayBusy = days.some((d) => d.weekday === 0 && (d.session || d.run))
  const fits = (w: number): boolean =>
    !busy.has(w) && !busy.has(w - 1) && !busy.has(w + 1) && !(w === 6 && nextMondayBusy)
  let first = true
  for (const p of past) {
    let target: number | undefined
    if (first) target = busy.has(startWeekday) ? undefined : startWeekday
    else for (let w = startWeekday; w < 7; w++) if (fits(w)) { target = w; break }
    first = false
    const pi = days.indexOf(p)
    const f = target === undefined ? undefined : days.find((d) => d.weekday === target)
    if (!f) {
      // A run day that finds no slot is not simply lost: with two or more days left, a short easy run keeps the week from reading empty.
      const w = p.run && !p.session && startWeekday <= 5 ? shortRunDay(days, busy, startWeekday) : undefined
      days[pi] = { weekday: p.weekday, type: 'rest', lowerBodyLoad: 'none' }
      if (w !== undefined) {
        const wi = days.findIndex((d) => d.weekday === w)
        busy.add(w)
        days[wi] = { ...p, weekday: w, run: { kind: 'easy', durationSec: Math.min(p.run!.durationSec, 25 * 60), zone: p.run!.zone > 2 ? 2 : p.run!.zone, ...(p.run!.modality ? { modality: p.run!.modality } : {}) } }
      }
      continue
    }
    busy.add(f.weekday)
    const fi = days.indexOf(f)
    days[fi] = { ...p, weekday: f.weekday }
    days[pi] = { ...f, weekday: p.weekday }
  }
  rewordMovedRuns(days)
}

/** A run's why names its weekday (and, for a placement, its distance from heavy legs): after a day moves, say it for the new day. */
function rewordMovedRuns(days: DayPlan[]): void {
  const heavy = days.filter((d) => d.lowerBodyLoad === 'heavy').map((d) => d.weekday)
  days.forEach((d, i) => {
    const e = d.explanation
    if (!d.run || !e || (e.code !== 'run_placement' && e.code !== 'run_swapped' && e.code !== 'run_downgraded')) return
    const name = WEEKDAY_NAMES[d.weekday]!
    const kind = runLabel(d.run.kind)
    if (e.params.day === name && (e.code !== 'run_placement' || e.params.kind === kind)) return
    const params: Record<string, string | number> = { ...e.params, day: name }
    if (e.code === 'run_placement') {
      params.kind = kind
      params.hard = d.run.kind === 'tempo' || d.run.kind === 'intervals' || d.run.kind === 'long' ? 1 : 0
      params.dist = gapToHeavy(d.weekday, heavy)
    }
    days[i] = { ...d, explanation: explain(e.code, params) }
  })
}

/** The first free weekday from the start day that keeps a rest day either side (next week's Monday does not count: an easy run is light). */
function shortRunDay(days: DayPlan[], busy: ReadonlySet<number>, startWeekday: number): number | undefined {
  for (let w = startWeekday + 1; w < 7; w++) {
    if (!busy.has(w) && !busy.has(w - 1) && !busy.has(w + 1) && days.some((d) => d.weekday === w && !d.session && !d.run)) return w
  }
  return undefined
}

/** Carry for the next block: mains and skills kept, up to a third of the accessories rotated out, runs continue. */
export function carryFromBlock(prev: Block, seed: number, overrides: Partial<BlockCarry> = {}): BlockCarry {
  const rng = makeRng(hashSeed(seed, 'rotate', prev.index))
  const keep: Record<string, string> = {}
  const acc = prev.slots.filter((s) => s.role === 'accessory')
  const rotateIds = new Set(rng.shuffle(acc).slice(0, Math.floor(acc.length / 3)).map((s) => s.id))
  for (const s of prev.slots) if (!rotateIds.has(s.id)) keep[s.id] = s.moveId
  const rotateOut = prev.slots.filter((s) => rotateIds.has(s.id)).map((s) => s.moveId)
  const peak = prev.weeks[2]
  const runSec = peak ? peak.days.reduce((a, d) => a + (d.run?.durationSec ?? 0), 0) : 0
  const longest = peak ? Math.max(0, ...peak.days.map((d) => d.run?.durationSec ?? 0)) : 0
  return { levelAtStart: prev.levelAtStart, keep, rotateOut, runWeeklySec: runSec || undefined, runLongestSec: longest || undefined, ...overrides }
}

export function generateBlock(inp: BlockInput, index: number, carry?: BlockCarry): Block {
  const { goal, assessment, pool, ladders } = inp
  const arch = goal.archetype
  const level = carry?.levelAtStart ?? assessment.level
  const rng = makeRng(hashSeed(inp.seed, 'block', index))
  const env = makeEnv(assessment, ladders, { levels: carry?.levels })
  const split = splitFor(arch, assessment.daysPerWeek)
  const sched = scheduleWeek({ archetype: arch, level, daysPerWeek: assessment.daysPerWeek, preferredDays: assessment.preferredDays })
  const strengthWeekdays = sched.days.filter((d) => d.type === 'strength').map((d) => d.weekday)
  const namesFor = (w: number) => weekTemplates(split.strengthDays, w)
  const emph = (goal.emphasis ?? []).slice(0, 2)

  // ---- 1. slots: exercise choices fixed for the block ----
  const usedNames = [...new Set([0, 1, 2, 3].flatMap((w) => namesFor(w)))]
  const skillMove = goal.skill
    ? pool.find((m) => m.ladder?.id === goal.skill!.ladderId && m.ladder?.stepKey === goal.skill!.stepKey)
    : undefined
  const skillPattern = skillMove &&
    buildFamilies(pool, env, (m) => m.ladder?.id === skillMove.ladder!.id && m.pattern === skillMove.pattern).length
    ? skillMove.pattern : undefined
  const targetStart = zeroGroups()
  for (const g of MUSCLE_GROUPS) targetStart[g] = carry?.startSets?.[g] ?? groupLandmarks(arch, level, g, emph.includes(g)).start

  const tally = zeroGroups()
  const usedFamilies = new Map<string, number>()
  const avoidMoves = new Set(carry?.rotateOut ?? [])
  const chosenBy = new Map<string, Rt>()
  const slots: Slot[] = []
  for (const name of usedNames) {
    const specs = templateSpecs(name, arch, goal, emph, skillPattern, env.carefulPatterns)
    const templateFamilies = new Set<string>()
    specs.forEach((spec, k) => {
      const id = `${name}:${k}`
      const chosen = chooseMove(spec, {
        inp, env, level, rng, tally, target: targetStart, usedFamilies, templateFamilies, avoidMoves, keep: carry?.keep?.[id], skillMove,
      })
      if (!chosen) return
      const { move, family } = chosen
      templateFamilies.add(family.key)
      if (spec.role !== 'skill') usedFamilies.set(family.key, (usedFamilies.get(family.key) ?? 0) + 1)
      creditOf(move, startSetsOf(spec.role, move), tally)
      slots.push({ id, pattern: move.pattern, role: spec.role, moveId: move.id, dayTemplate: name })
      const at = family.moves.findIndex((m) => m.id === move.id)
      chosenBy.set(id, {
        id, template: name, spec, move, role: spec.role, sets: startSetsOf(spec.role, move), careful: isCareful(move, env),
        easier: at > 0 ? family.moves[at - 1] : undefined,
      })
    })
  }

  // ---- 2. structure: fit week 0 to the time budget once, so the exercises stay fixed for the whole block ----
  const lm = Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, groupLandmarks(arch, level, g, emph.includes(g))])) as Record<MuscleGroup, ReturnType<typeof groupLandmarks>>
  const mv = Object.fromEntries(MUSCLE_GROUPS.map((g) => [g, lm[g].mv])) as Groups
  const build = (rt: Rt, week: WeekIdx): PlannedExercise => buildExercise(rt.move, {
    archetype: arch, level: env.levelOf(rt.move.pattern), role: rt.role, careful: rt.careful, week, sets: rt.sets,
    assessment, pool, history: inp.history, moveState: inp.moveStates?.[rt.move.id],
  })
  const budgetSec = assessment.minutesPerSession * 60
  const startSets = new Map<string, number>()
  const decided = new Set<string>()
  const droppedFor = new Map<string, string>()
  for (let w = 0; w < 4; w++) {
    const names = namesFor(w)
    if (names.every((n) => decided.has(n))) continue
    const days: DayRt[] = names.map((name, i) => ({
      weekday: strengthWeekdays[i]!, template: name,
      rts: decided.has(name) ? [] : slots.filter((x) => x.dayTemplate === name).map((x) => ({ ...chosenBy.get(x.id)!, sets: startSetsOf(x.role, chosenBy.get(x.id)!.move) })),
    }))
    for (const f of fitWeek(days, w as WeekIdx, assessment.minutesPerSession, mv, build)) {
      for (const e of f.entries) if (e.ref) startSets.set((e.ref as Rt).id, e.item.sets)
      decided.add(f.day.template)
      if (f.cut) droppedFor.set(f.day.template, f.cut)
    }
  }
  const kept = slots.filter((x) => startSets.has(x.id))
  slots.length = 0
  slots.push(...kept)

  // ---- 3. weekly sets per slot: growth over the loading weeks inside the time budget, then the deload ----
  const lastSets = new Map<string, number>(startSets)
  const planned: DayRt[][] = []
  for (let w = 0; w < 4; w++) {
    const days: DayRt[] = namesFor(w).map((name, i) => ({
      weekday: strengthWeekdays[i]!, template: name,
      rts: slots.filter((x) => x.dayTemplate === name).map((x) => ({ ...chosenBy.get(x.id)!, sets: lastSets.get(x.id) ?? startSetsOf(x.role, chosenBy.get(x.id)!.move) })),
    }))
    if (w < 3) {
      const targets = zeroGroups()
      for (const g of MUSCLE_GROUPS) {
        targets[g] = carry?.startSets?.[g] != null ? Math.min(lm[g].cap, carry.startSets[g]! + w) : setsForWeek(lm[g].start, lm[g].cap, w as WeekIdx, level)
      }
      const fits = (d: DayRt) => estimateSeconds(dayEntries(d, w as WeekIdx, build).map((e) => e.item)) <= budgetSec
      allocate(days, targets, lm, fits)
      for (const d of days) for (const r of d.rts) lastSets.set(r.id, r.sets)
    } else {
      for (const d of days) for (const r of d.rts) {
        r.sets = r.role === 'conditioning' ? Math.max(2, Math.round(r.sets * 0.5)) : Math.max(1, deloadSets(r.sets, level))
      }
      balance(days, (d) => estimateSeconds(dayEntries(d, 3, build).map((e) => e.item)) <= budgetSec)
    }
    planned.push(days)
  }

  // ---- 4. runs ----
  const runWeeks = planBlockRuns({
    kinds: sched.runKinds, downgraded: sched.days.filter((d) => d.type === 'run').map((d) => d.downgraded === true),
    archetype: arch, level, assessment, carryWeeklySec: carry?.runWeeklySec, carryLongestSec: carry?.runLongestSec,
  })

  // ---- 5. weeks: items, a last safety fit, explanations ----
  const weeks: WeekPlan[] = []
  let weeklySetTargets = zeroGroups()
  for (let w = 0; w < 4; w++) {
    const wi = w as WeekIdx
    const fitted = planned[w]!.map((d): Fitted => {
      const res = fitToBudget(dayEntries(d, wi, build), { budgetMin: assessment.minutesPerSession, canDrop: () => false })
      return { day: d, entries: res.entries, estMin: Math.ceil(estimateSeconds(res.entries.map((e) => e.item)) / 60), cut: describeCut(res.dropped, res.setsCut, res.paired) }
    })
    keepPullBalance(fitted)
    const byDay = new Map(fitted.map((f) => [f.day.weekday, f]))
    if (w === 0) {
      weeklySetTargets = zeroGroups()
      for (const f of fitted) for (const e of f.entries) if (e.ref) creditOf((e.ref as Rt).move, e.item.sets, weeklySetTargets)
      for (const g of MUSCLE_GROUPS) weeklySetTargets[g] = Math.round(weeklySetTargets[g])
    }
    const days: DayPlan[] = sched.days.map((sd): DayPlan => {
      if (sd.type === 'strength') {
        const f = byDay.get(sd.weekday)!
        const items = f.entries.map((e) => e.item)
        const plan: SessionPlan = {
          id: `${inp.programId}-b${index}-w${w}-d${sd.weekday}`, source: 'program',
          budgetMin: assessment.minutesPerSession, estMin: f.estMin, items,
          ...(LABEL[f.day.template] ? { label: LABEL[f.day.template]!.charAt(0).toUpperCase() + LABEL[f.day.template]!.slice(1) } : {}),
        }
        const lead = joinNames(items.filter((i) => i.role !== 'warmup').slice(0, 2).map((i) => nameOf(pool, i.moveId)))
        let explanation = explain('day_focus', { focus: LABEL[f.day.template] ?? 'strength', lead })
        if (w === 3) explanation = explain('deload_planned')
        else if (droppedFor.get(f.day.template)) explanation = explain('time_short', { budget: assessment.minutesPerSession, cut: droppedFor.get(f.day.template)! })
        if (f.cut) explanation = explain('time_short', { budget: assessment.minutesPerSession, cut: f.cut })
        return { weekday: sd.weekday, type: 'strength', lowerBodyLoad: sd.lower, session: plan, explanation }
      }
      if (sd.type === 'run') {
        const run: RunPlan = runWeeks[w]![sd.slotIndex!]!
        const hard = run.kind === 'tempo' || run.kind === 'intervals' || run.kind === 'long'
        const how = run.modality === 'bike' ? 'an easy bike ride' : run.modality === 'rower' ? 'an easy row' : run.modality === 'walk' ? 'a brisk walk' : 'an easy run'
        const limited = limitedArea(assessment)
        const explanation = limited && (run.modality || (sd.runSlot !== 'easy' && run.kind === 'easy'))
          ? explain('run_swapped', { day: WEEKDAY_NAMES[sd.weekday]!, how, area: limited.replace('_', ' ') })
          : sd.downgraded
          ? explain('run_downgraded', { day: WEEKDAY_NAMES[sd.weekday]! })
          : explain('run_placement', { kind: runLabel(run.kind), day: WEEKDAY_NAMES[sd.weekday]!, dist: gapToHeavy(sd.weekday, sched.heavy), hard: hard ? 1 : 0 })
        return { weekday: sd.weekday, type: 'run', lowerBodyLoad: 'light', run, explanation }
      }
      return { weekday: sd.weekday, type: 'rest', lowerBodyLoad: 'none' }
    })
    weeks.push({ index: wi, kind: w === 3 ? 'deload' : 'loading', days })
  }
  return { index, levelAtStart: level, slots, weeklySetTargets, weeks }
}

const runLabel = (k: RunPlan['kind']) => (k === 'run_walk' ? 'Run/walk' : k === 'intervals' ? 'Interval run' : `${k.charAt(0).toUpperCase()}${k.slice(1)} run`)
const nameOf = (pool: readonly PoolMove[], id: string) => pool.find((m) => m.id === id)?.name ?? id

// ---------------------------------------------------------------------------------------------------------------

/**
 * A slot whose pattern a careful limit takes out (rules/careful.ts) takes the nearest allowed pattern: a main overhead push
 * becomes a chest-height push as an accessory, and the slot is left out when the day already has two of those.
 */
export function remapExcluded<T extends { pattern: Pattern; role: Role }>(entries: T[], excluded: ReadonlySet<Pattern>): T[] {
  if (!excluded.size || !entries.some((e) => excluded.has(e.pattern))) return entries
  let pushes = entries.filter((e) => e.pattern === 'h_push').length
  const out: T[] = []
  for (const e of entries) {
    if (!excluded.has(e.pattern)) { out.push(e); continue }
    if (e.role === 'skill' || e.role === 'warmup' || excluded.has('h_push') || pushes >= 2) continue
    pushes += 1
    out.push({ ...e, pattern: 'h_push', role: 'accessory' })
  }
  return out
}

function templateSpecs(name: string, arch: Goal['archetype'], goal: Goal, emph: MuscleGroup[], skillPattern: Pattern | undefined, excluded: ReadonlySet<Pattern> = new Set()): Spec[] {
  const base = remapExcluded(structureFor(name, { archetype: arch, skillPattern, conditioning: arch === 'calisthenics' })
    .filter((e) => e.role !== 'warmup'), excluded)
  const specs: Spec[] = base.map((e) => ({
    pattern: e.pattern, role: e.role, ...(e.role === 'skill' && goal.skill ? { ladderId: goal.skill.ladderId } : {}),
  }))
  const tpl = TEMPLATES[name]!
  const upperDay = tpl.entries.some((e) => ['h_push', 'v_push', 'h_pull', 'v_pull'].includes(e.pattern))
  const lowerDay = tpl.lowerBodyLoad !== 'none'
  const extras: Spec[] = []
  const wanted: MuscleGroup[] = [...emph]
  if (arch === 'hypertrophy') wanted.push('biceps', 'triceps')
  for (const g of new Set(wanted)) {
    const isUpper = UPPER_GROUPS.includes(g)
    if ((isUpper && upperDay) || (!isUpper && lowerDay)) extras.push({ group: g, role: 'accessory' })
  }
  if (lowerDay && arch !== 'endurance') extras.push({ group: 'calves', role: 'accessory' })
  const at = specs.findIndex((s) => s.role === 'conditioning')
  if (at >= 0) specs.splice(at, 0, ...extras)
  else specs.push(...extras)
  return specs
}

interface ChooseCtx {
  inp: BlockInput; env: Env; level: Level; rng: Rng
  tally: Groups; target: Groups
  usedFamilies: Map<string, number>; templateFamilies: Set<string>; avoidMoves: Set<string>
  keep?: string; skillMove?: PoolMove
}

function chooseMove(spec: Spec, c: ChooseCtx): { move: PoolMove; family: Family } | undefined {
  const { inp, env } = c
  const pred = spec.ladderId
    ? (m: PoolMove) => m.ladder?.id === spec.ladderId && m.pattern === spec.pattern
    : spec.pattern
      ? (m: PoolMove) => m.pattern === spec.pattern
      : (m: PoolMove) => m.primary.includes(spec.group!) && m.pattern !== 'conditioning' && m.pattern !== 'mobility'
  const families = buildFamilies(inp.pool, env, pred)
  if (!families.length) return undefined
  if (c.keep) {
    const f = families.find((x) => x.moves.some((m) => m.id === c.keep))
    if (f) return { move: f.moves.find((m) => m.id === c.keep)!, family: f }
  }
  const repsHi = spec.role === 'skill' ? 5 : spec.role === 'main' ? 8 : 12
  const rungOf = (f: Family): PoolMove => pickRung(f, {
    level: c.level, role: spec.role, repsHi, assessment: inp.assessment, pool: inp.pool,
    currentMoveId: latestRung(inp.history, f), capMoveId: spec.role === 'skill' ? c.skillMove?.id : undefined,
  })
  const score: ScoreCtx = {
    archetype: inp.goal.archetype, goal: inp.goal, tally: c.tally, target: c.target, usedFamilies: c.usedFamilies,
    templateFamilies: c.templateFamilies, avoidMoves: c.avoidMoves, rng: c.rng, benchmarkIds: benchmarkIds(inp.pool, inp.assessment),
    ...(inp.assessment.favourites?.length ? { favourites: new Set(inp.assessment.favourites) } : {}),
  }
  let best: { f: Family; m: PoolMove; s: number } | undefined
  for (const f of families) {
    const m = rungOf(f)
    const s = scoreFamily(f, m, spec, c.level, score)
    if (!best || s > best.s) best = { f, m, s }
  }
  return best ? { move: best.m, family: best.f } : undefined
}

export function latestRung(history: readonly Performance[], f: Family): string | undefined {
  if (f.moves.length < 2) return undefined
  let best: Performance | undefined
  for (const p of history) if (f.moves.some((m) => m.id === p.moveId) && (!best || p.at > best.at)) best = p
  return best?.moveId
}

/**
 * Add sets to the slots that serve the groups furthest below target, only while the day still fits its time budget;
 * trim groups above their cap; keep pull sets at least 0.9 x push sets.
 */
function allocate(days: DayRt[], targets: Groups, lm: Record<MuscleGroup, { cap: number }>, fits: (d: DayRt) => boolean): void {
  const all = () => days.flatMap((d) => d.rts.map((r) => ({ d, r })))
  const tryAdd = (cands: { d: DayRt; r: Rt }[]): boolean => {
    for (const c of [...cands].sort((x, y) => x.r.sets - y.r.sets)) {
      c.r.sets += 1
      if (fits(c.d)) return true
      c.r.sets -= 1
    }
    return false
  }
  const unreachable = new Set<MuscleGroup>()
  for (let guard = 0; guard < 400; guard++) {
    const t = tallyDays(days)
    let gBest: MuscleGroup | undefined
    let dBest = 0.99
    for (const g of MUSCLE_GROUPS) {
      if (unreachable.has(g)) continue
      const d = targets[g] - t[g]
      if (d > dBest) { dBest = d; gBest = g }
    }
    if (!gBest) break
    // a set also counts toward the move's other muscles, so it may not push any of them past its cap
    const room = (r: Rt): boolean => {
      const add = zeroGroups()
      creditOf(r.move, 1, add)
      return MUSCLE_GROUPS.every((g) => add[g] === 0 || t[g] + add[g] <= lm[g].cap + 0.5)
    }
    const ok = tryAdd(all().filter(({ r }) => r.role !== 'conditioning' && r.move.primary.includes(gBest!) && r.sets < capSets(r) && room(r)))
    if (!ok) unreachable.add(gBest)
  }
  for (let guard = 0; guard < 100; guard++) {
    const t = tallyDays(days)
    const over = MUSCLE_GROUPS.find((g) => t[g] > lm[g].cap + 0.5 && t[g] > targets[g] + 1)
    if (!over) break
    const cands = all().filter(({ r }) => r.move.primary.includes(over) && r.role !== 'conditioning' && r.sets > 2)
    if (!cands.length) break
    cands.sort((a, b) => b.r.sets - a.r.sets)
    cands[0]!.r.sets -= 1
  }
  balance(days, fits)
}

/** Pull sets at least 0.9 x push sets (4.3): add pull sets inside the time budget, else trim push sets. */
function balance(days: DayRt[], fits: (d: DayRt) => boolean): void {
  const all = () => days.flatMap((d) => d.rts.map((r) => ({ d, r })))
  const tryAdd = (cands: { d: DayRt; r: Rt }[]): boolean => {
    for (const c of [...cands].sort((x, y) => x.r.sets - y.r.sets)) {
      c.r.sets += 1
      if (fits(c.d)) return true
      c.r.sets -= 1
    }
    return false
  }
  const sum = (pats: Pattern[]) => all().filter(({ r }) => pats.includes(r.move.pattern)).reduce((a, { r }) => a + r.sets, 0)
  const hasPull = all().some(({ r }) => PULL.includes(r.move.pattern))
  for (let guard = 0; guard < 40 && hasPull && sum(PULL) < 0.9 * sum(PUSH); guard++) {
    if (tryAdd(all().filter(({ r }) => PULL.includes(r.move.pattern) && r.sets < capSets(r)))) continue
    const c = all().filter(({ r }) => PUSH.includes(r.move.pattern) && r.sets > 1).sort((x, y) => (x.r.role === 'accessory' ? 0 : 1) - (y.r.role === 'accessory' ? 0 : 1) || y.r.sets - x.r.sets)
    if (!c.length) break
    c[0]!.r.sets -= 1
  }
}

/** The last time fit can cut pull sets and leave the week push-heavy: take push sets off (time only falls) until pull >= 0.9 x push. */
function keepPullBalance(fitted: Fitted[]): void {
  const items = fitted.flatMap((f) => f.entries.filter((e) => e.item.role !== 'warmup'))
  const sum = (pats: Pattern[]) => items.filter((e) => pats.includes(e.pattern)).reduce((a, e) => a + e.item.sets, 0)
  if (!items.some((e) => PULL.includes(e.pattern))) return
  for (let guard = 0; guard < 40 && sum(PULL) < 0.9 * sum(PUSH); guard++) {
    const c = items.filter((e) => PUSH.includes(e.pattern) && e.item.sets > 1)
      .sort((x, y) => (x.item.role === 'accessory' ? 0 : 1) - (y.item.role === 'accessory' ? 0 : 1) || y.item.sets - x.item.sets)
    if (!c.length) break
    c[0]!.item.sets -= 1
  }
}

interface Fitted { day: DayRt; entries: FitEntry[]; estMin: number; cut: string }

/** Order of work: skill, mains (hardest first), accessories in template order, conditioning; warm-up rehearsal in front. */
function dayEntries(d: DayRt, week: WeekIdx, build: (rt: Rt, w: WeekIdx) => PlannedExercise): FitEntry[] {
  const idx = new Map(d.rts.map((r, i) => [r, i]))
  const sorted = [...d.rts].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
    (a.role === 'main' ? b.move.fatigue - a.move.fatigue : 0) || idx.get(a)! - idx.get(b)!)
  const entries: FitEntry[] = sorted.map((r) => ({
    item: build(r, week), pattern: r.move.pattern, primary: r.move.primary, stresses: r.move.stresses, ref: r,
  }))
  const ramps = warmupRamps(sorted.map((r, i) => ({ item: entries[i]!.item, pattern: r.move.pattern, easier: r.easier })))
  const out: FitEntry[] = []
  entries.forEach((e, i) => {
    for (const w of ramps.get(i) ?? []) out.push({ item: w, pattern: e.pattern, primary: [], stresses: e.stresses })
    out.push(e)
  })
  return out
}

function fitWeek(days: DayRt[], week: WeekIdx, budgetMin: number, mv: Groups, build: (rt: Rt, w: WeekIdx) => PlannedExercise): Fitted[] {
  const present = new Set<Rt>(days.flatMap((d) => d.rts))
  const countOf = (k: string) => [...present].filter((r) => keyOf(r.move.pattern) === k).length
  const need: Record<string, number> = {}
  for (const k of Object.keys(REQUIRED)) need[k] = Math.min(REQUIRED[k]!, countOf(k))
  const credit = () => { const t = zeroGroups(); for (const r of present) creditOf(r.move, r.sets, t); return t }
  const canDrop = (e: FitEntry): boolean => {
    const r = e.ref as Rt | undefined
    if (!r) return true
    const k = keyOf(r.move.pattern)
    if (k in need && countOf(k) - 1 < need[k]!) return false
    const before = credit()
    present.delete(r)
    const after = credit()
    present.add(r)
    return !r.move.primary.some((g) => after[g] < before[g] && after[g] < mv[g])      // keep minimum volume
  }
  const out: Fitted[] = []
  for (const d of days) {
    const res = fitToBudget(dayEntries(d, week, build), { budgetMin, canDrop, onDrop: (e) => { if (e.ref) present.delete(e.ref as Rt) } })
    out.push({ day: d, entries: res.entries, estMin: 0, cut: describeCut(res.dropped, res.setsCut, res.paired) })
  }
  for (const f of out) f.estMin = Math.ceil(estimateSeconds(f.entries.map((e) => e.item)) / 60)
  return out
}

function describeCut(dropped: FitEntry[], setsCut: number, paired: number): string {
  const parts: string[] = []
  // entries built without a ref (guided workouts) are named from their pool move
  const dn = dropped.filter((e) => e.item.role !== 'warmup')
    .map((e) => (e.ref as Rt | undefined)?.move.name ?? POOL_BY_ID.get(e.item.moveId)?.name).filter((n): n is string => !!n)
    .map((n) => n.replace(/^db /i, 'dumbbell ').replace(/^kb /i, 'kettlebell '))
  if (dn.length) parts.push(dn.length > 2 ? `dropped ${dn[0]!.toLowerCase()}, ${dn[1]!.toLowerCase()} and ${dn.length - 2} more` : `dropped ${joinNames(dn)}`)
  if (setsCut) parts.push(`cut ${setsCut} set${setsCut > 1 ? 's' : ''}`)
  if (paired) parts.push('paired accessories as supersets')
  return parts.join(', ')
}

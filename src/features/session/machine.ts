// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The session state machine, as pure functions. No react-native, no database: the screen reads a
 * Session from the repositories, builds a Plan from it, and sends Commands through `step`, which
 * returns the next UI state and a list of Effects (repo writes, an alarm to schedule, a haptic)
 * for the hook to carry out.
 *
 * Why this shape: one screen renders straight sets, supersets, circuits, intervals, laps and runs,
 * and the rules differ only in data (which set is next, whether a rest follows, whether a timer
 * logs it). Keeping those rules here makes them testable without a phone.
 *
 * All times are epoch milliseconds passed in by the caller (`now`), never read from a clock.
 */
import type { MeasurementType } from '../../data/repo/exercise'
import type { Settings } from '../../data/repo/profile'
import type { Session, SessionExercise, SessionSet, SetValuesRow } from '../../data/repo/session'
import { BLOCK_TYPES, type Workout } from '../../data/repo/workout'
import { coachNameFor } from '../../coach/ext/ids'
import type { FigureParts } from '@goose/ui-native/logic'
import { formatClock, formatNumber } from '@goose/ui-native/logic'
import { blockHeaderText, slabLabel, type BlockSpec } from '../../ui/logic'
import {
  KG_UNITS,
  describeSet,
  editWrites,
  enterPrompt,
  fieldsOf,
  firstEmptyField,
  resultText,
  sameAsLast,
  type DisplayUnits,
  type FieldKey,
} from './values'

// ------------------------------------------------------------------- plan

export type BlockKind = 'straight' | 'superset' | 'circuit' | 'interval' | 'continuous' | 'run'

/** One thing the slab can log: a set of an exercise, in the order it is played. */
export interface Slot {
  setId: string
  exerciseRowId: string
  exerciseId: string
  exerciseName: string
  measurementType: MeasurementType
  blockKey: string
  blockIndex: number
  /** Index in the exercise's own sets, 0-based. */
  setIndex: number
  /** Round within the block, 1-based. For straight sets it is the set number. */
  round: number
  /** "A", "B" when the block alternates exercises. */
  letter?: string
  /** Count among the exercise's work sets, 1-based. 0 for a warm-up. */
  number: number
  /** What the row's index column shows: "3", "2A", "W". */
  label: string
  done: boolean
  warmup: boolean
  set: SessionSet
  /** Rest that follows logging this slot; 0 = none ("no rest A to B"). */
  restAfterSec: number
}

export interface PlanBlock {
  /** Id of the block's first session exercise: stable while the session is open. */
  key: string
  /** Position in play order, 0-based. */
  index: number
  kind: BlockKind
  exercises: SessionExercise[]
  slots: Slot[]
  rounds: number
  /** "Barbell back squat", "Ring dips + Ring pull-ups". */
  title: string
  /** The full header text, "01 · STRAIGHT SETS · 4 × 5". */
  header: string
  /** For the kit's BlockHeader; null where the kit has no spec (circuit, laps). */
  spec: BlockSpec | null
  /** Interval phases, seconds. */
  workSec: number
  restSec: number
  /** Something is logged in this block. */
  started: boolean
  /** Everything is logged. */
  done: boolean
}

export interface Plan {
  blocks: PlanBlock[]
  /** All slots in play order. */
  slots: Slot[]
}

export interface PlanOptions {
  /** The template this session was started from; gives intervals their work/rest and circuits their round rest. */
  workout?: Workout | null
  defaultRestSec: number
  /** Block keys in the order the user asked for; blocks it does not name keep their natural order after it. */
  order?: readonly string[]
}

const LETTERS = 'ABCDEFGHIJ'
const ROUND_ROBIN: readonly BlockKind[] = ['superset', 'circuit', 'interval']
/** A rest that ended longer ago than this buzzes no more when the screen notices. */
export const LATE_REST_MS = 2000
/** Two slab taps closer than this are one tap. */
export const TAP_GUARD_MS = 450
export const isDoubleTap = (lastAt: number | null, now: number): boolean => lastAt !== null && now - lastAt >= 0 && now - lastAt < TAP_GUARD_MS
export const DEFAULT_WORK_SEC = 60
export const DEFAULT_OFF_SEC = 30

function kindOf(t: string): BlockKind {
  return (BLOCK_TYPES as readonly string[]).includes(t) ? (t as BlockKind) : 'straight'
}

const pad2 = (n: number) => String(n).padStart(2, '0')

function mostCommon<T>(xs: T[]): T | undefined {
  const counts = new Map<T, number>()
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1)
  let best: T | undefined
  let n = 0
  for (const [k, c] of counts) if (c > n) [best, n] = [k, c]
  return best
}

function groupExercises(session: Session): SessionExercise[][] {
  const xs = [...session.exercises].sort((a, b) => a.position - b.position)
  const groups = new Map<string, SessionExercise[]>()
  for (const x of xs) {
    const kind = kindOf(x.blockType)
    // Straight sets, laps and runs: one block per exercise. Added exercises land in block 0 with
    // type 'straight' and must not merge into the template's block 0.
    const key =
      kind === 'superset' || kind === 'circuit'
        ? `${kind}:${x.groupId ?? x.blockPosition}`
        : kind === 'interval'
          ? `interval:${x.blockPosition}`
          : `x:${x.id}`
    const g = groups.get(key)
    if (g) g.push(x)
    else groups.set(key, [x])
  }
  return [...groups.values()]
}

function toSlot(
  x: SessionExercise,
  s: SessionSet,
  i: number,
  block: { key: string; index: number },
  extra: { round: number; letter?: string; label: string; number: number },
): Slot {
  return {
    setId: s.id,
    exerciseRowId: x.id,
    exerciseId: x.exerciseId,
    exerciseName: coachNameFor(x.exerciseId) ?? x.exerciseName,
    measurementType: x.measurementType,
    blockKey: block.key,
    blockIndex: block.index,
    setIndex: i,
    round: extra.round,
    letter: extra.letter,
    number: extra.number,
    label: extra.label,
    done: s.completedAt != null,
    warmup: s.kind === 'warmup',
    set: s,
    restAfterSec: 0,
  }
}

function buildSlots(kind: BlockKind, exs: SessionExercise[], block: { key: string; index: number }): { slots: Slot[]; rounds: number } {
  const slots: Slot[] = []
  const workNumber = (x: SessionExercise, i: number) =>
    x.sets[i].kind === 'warmup' ? 0 : x.sets.slice(0, i + 1).filter((t) => t.kind !== 'warmup').length
  if (ROUND_ROBIN.includes(kind)) {
    const rounds = Math.max(0, ...exs.map((x) => x.sets.length))
    const multi = exs.length > 1
    for (let r = 0; r < rounds; r++) {
      for (const [ei, x] of exs.entries()) {
        const s = x.sets[r]
        if (!s) continue
        const letter = multi ? LETTERS[ei] : undefined
        slots.push(toSlot(x, s, r, block, { round: r + 1, letter, label: `${r + 1}${letter ?? ''}`, number: workNumber(x, r) }))
      }
    }
    return { slots, rounds }
  }
  for (const x of exs) {
    for (const [i, s] of x.sets.entries()) {
      const n = workNumber(x, i)
      slots.push(toSlot(x, s, i, block, { round: n || i + 1, label: n ? String(n) : 'W', number: n }))
    }
  }
  return { slots, rounds: Math.max(0, ...exs.map((x) => x.sets.filter((t) => t.kind !== 'warmup').length)) }
}

/** Seconds of rest after each slot: by block kind, never after the last exercise of a round when it alternates. */
function applyRest(kind: BlockKind, slots: Slot[], roundRestSec: number | undefined, defaultRestSec: number): void {
  for (const [i, sl] of slots.entries()) {
    const own = sl.set.restSec ?? undefined
    const nextInRound = slots[i + 1] && slots[i + 1].round === sl.round && slots[i + 1].letter !== undefined && sl.letter !== undefined
    switch (kind) {
      case 'straight':
        sl.restAfterSec = sl.warmup ? (own ?? Math.min(defaultRestSec, 45)) : (own ?? defaultRestSec)
        break
      case 'superset':
      case 'circuit':
        sl.restAfterSec = nextInRound ? 0 : (roundRestSec ?? own ?? defaultRestSec)
        break
      case 'continuous':
        sl.restAfterSec = own ?? 0
        break
      default:
        sl.restAfterSec = 0
    }
  }
}

function intervalTimes(exs: SessionExercise[], slots: Slot[], workout: Workout | null | undefined, blockPosition: number): { workSec: number; restSec: number } {
  const wb = workout?.blocks[blockPosition]
  const we = wb?.exercises.find((e) => exs.some((x) => x.exerciseId === e.exerciseId))
  const first = slots[0]?.set
  return {
    workSec: first?.durationSec ?? we?.workSec ?? we?.durationSec ?? DEFAULT_WORK_SEC,
    restSec: we?.restAfterSec ?? DEFAULT_OFF_SEC,
  }
}

function describeBlock(
  kind: BlockKind,
  index: number,
  slots: Slot[],
  rounds: number,
  workSec: number,
  restSec: number,
): { spec: BlockSpec | null; header: string } {
  const n = index + 1
  const work = slots.filter((s) => !s.warmup)
  const first = work[0]?.set
  switch (kind) {
    case 'straight': {
      const reps = mostCommon(work.map((s) => s.set.reps).filter((v): v is number => v != null))
      const dur = first?.durationSec
      const spec: BlockSpec = { kind: 'straight', sets: work.length, reps: reps ?? (dur != null ? formatClock(dur) : null) }
      return { spec, header: blockHeaderText(spec, n) }
    }
    case 'superset': {
      const spec: BlockSpec = { kind: 'superset', rounds }
      return { spec, header: blockHeaderText(spec, n) }
    }
    case 'interval': {
      const spec: BlockSpec = { kind: 'intervals', rounds, work: formatClock(workSec), rest: formatClock(restSec) }
      return { spec, header: blockHeaderText(spec, n) }
    }
    case 'run': {
      const m = first?.distanceM
      if (m && m > 0) {
        const spec: BlockSpec = { kind: 'run', km: m / 1000, app: 'runr' }
        return { spec, header: blockHeaderText(spec) }
      }
      return { spec: null, header: 'RUN · IN RUNR' }
    }
    case 'circuit':
      return { spec: null, header: `${pad2(n)} · CIRCUIT · ${rounds} ROUNDS` }
    case 'continuous': {
      const what = first?.distanceM != null ? `${formatNumber(first.distanceM / 1000)} KM` : first?.durationSec != null ? formatClock(first.durationSec) : ''
      return { spec: null, header: `${pad2(n)} · LAPS · ${work.length}${what ? ` × ${what}` : ''}` }
    }
  }
}

/** Turn a session into blocks of slots in play order. */
export function buildPlan(session: Session, opts: PlanOptions): Plan {
  const groups = groupExercises(session)
  // 1. natural order, 2. the user's reorder on top of it
  const drafts = groups.map((exs) => ({ key: exs[0].id, exs, kind: kindOf(exs[0].blockType) }))
  const rank = (key: string, natural: number) => {
    const i = opts.order ? opts.order.indexOf(key) : -1
    return i >= 0 ? i : (opts.order?.length ?? 0) + natural
  }
  const ordered = drafts.map((d, natural) => ({ d, r: rank(d.key, natural) })).sort((a, b) => a.r - b.r).map((x) => x.d)

  const blocks: PlanBlock[] = ordered.map((d, index) => {
    const { slots, rounds } = buildSlots(d.kind, d.exs, { key: d.key, index })
    const blockPosition = d.exs[0].blockPosition
    const wb = opts.workout?.blocks[blockPosition]
    applyRest(d.kind, slots, wb?.restBetweenRoundsSec ?? undefined, opts.defaultRestSec)
    const { workSec, restSec } = d.kind === 'interval' ? intervalTimes(d.exs, slots, opts.workout, blockPosition) : { workSec: 0, restSec: 0 }
    const { spec, header } = describeBlock(d.kind, index, slots, rounds, workSec, restSec)
    return {
      key: d.key,
      index,
      kind: d.kind,
      exercises: d.exs,
      slots,
      rounds,
      title: d.exs.map((x) => coachNameFor(x.exerciseId) ?? x.exerciseName).join(' + '),
      header,
      spec,
      workSec,
      restSec,
      started: slots.some((s) => s.done),
      done: slots.length > 0 && slots.every((s) => s.done),
    }
  })
  return { blocks, slots: blocks.flatMap((b) => b.slots) }
}

// --------------------------------------------------------------- ui state

export interface RestState {
  startedAt: number
  endsAt: number
  /** Seconds the drain line is measured against; grows with +30 s. */
  total: number
  fromSetId: string
}
export interface UndoState {
  setId: string
  /** Changes with every log so the bar's 5 s start over. */
  token: number
  label: string
}
export interface IntervalState {
  blockKey: string
  phase: 'work' | 'off'
  startedAt: number
  endsAt: number
}
export interface LapState {
  setId: string
  startedAt: number
}
/** A timed set counting down: it logs itself at 0:00 with the planned time. */
export interface HoldState {
  setId: string
  startedAt: number
  endsAt: number
  seconds: number
}
export interface UiState {
  hold: HoldState | null
  skipped: string[]
  order: string[]
  rest: RestState | null
  undo: UndoState | null
  /** The row that gets the ink bar: the last set logged. */
  lastLogged: string | null
  interval: IntervalState | null
  lap: LapState | null
  /** Belt weight chosen per exercise this session, kg. */
  belt: Record<string, number>
  token: number
}

export const initialUi: UiState = {
  hold: null,
  skipped: [],
  order: [],
  rest: null,
  undo: null,
  lastLogged: null,
  interval: null,
  lap: null,
  belt: {},
  token: 0,
}

export type RestCardInfo = { endsAt: number; total: number; nextLabel: string; nextResult: string }

export type Effect =
  | { type: 'completeSet'; setId: string; patch?: SetValuesRow }
  | { type: 'uncompleteSet'; setId: string }
  | { type: 'updateSet'; setId: string; patch: SetValuesRow }
  | { type: 'scheduleAlarm'; at: number; title: string; body: string; card?: RestCardInfo }
  | { type: 'cancelAlarm' }
  | { type: 'tick' }
  | { type: 'heavy' }

export type Command =
  | { type: 'log'; now: number }
  | { type: 'undo' }
  | { type: 'expireUndo'; token: number }
  | { type: 'tick'; now: number }
  | { type: 'restAdjust'; delta: number; now: number }
  | { type: 'restSkip' }
  | { type: 'startInterval'; now: number }
  | { type: 'stopEarly'; now: number }
  | { type: 'startHold'; now: number }
  | { type: 'stopHold'; now: number }
  | { type: 'skipBlock'; key: string }
  | { type: 'moveNext'; key: string }
  | { type: 'edit'; setId: string; patch: SetValuesRow }
  | { type: 'belt'; setId: string; exerciseId: string; kg: number }

export interface StepContext {
  plan: Plan
  settings: Pick<Settings, 'defaultRestSec' | 'restTimerNotification'>
  units?: DisplayUnits
}

export interface StepResult {
  ui: UiState
  effects: Effect[]
}

// ----------------------------------------------------------- navigation

export const isSkipped = (ui: UiState, key: string) => ui.skipped.includes(key)

/** Slots still to play, in order, skipped blocks left out. */
export function activeSlots(plan: Plan, ui: UiState): Slot[] {
  return plan.slots.filter((s) => !s.done && !isSkipped(ui, s.blockKey))
}

export function currentSlot(plan: Plan, ui: UiState): Slot | null {
  return activeSlots(plan, ui)[0] ?? null
}

export function blockOf(plan: Plan, key: string): PlanBlock | undefined {
  return plan.blocks.find((b) => b.key === key)
}

export function currentBlock(plan: Plan, ui: UiState): PlanBlock | null {
  const s = currentSlot(plan, ui)
  return s ? (blockOf(plan, s.blockKey) ?? null) : null
}

/** Everything logged or skipped: the slab turns into Finish. */
export const isFinished = (plan: Plan, ui: UiState) => currentSlot(plan, ui) === null

export function loggedCount(plan: Plan): number {
  return plan.slots.filter((s) => s.done).length
}

/** "Set 3", "2B", "Warm-up", "Lap 2": a set's name in a sentence. */
export function slotName(slot: Slot, kind: BlockKind): string {
  if (slot.warmup) return 'Warm-up'
  if (slot.letter) return slot.label
  return kind === 'continuous' ? `Lap ${slot.number}` : `Set ${slot.number}`
}

/** "Set 3 of 4 · last time ..." line above the current figure. */
export function currentLabel(slot: Slot, block: PlanBlock): string {
  if (slot.warmup) return 'Warm-up'
  switch (block.kind) {
    case 'superset':
    case 'circuit':
      return `${slot.label} · ${slot.exerciseName}`
    case 'interval':
      return `Work · round ${slot.round} of ${block.rounds}`
    case 'continuous':
      return `Lap ${slot.number} of ${block.rounds}`
    default: {
      const total = block.slots.filter((s) => s.exerciseRowId === slot.exerciseRowId && !s.warmup).length
      return `Set ${slot.number} of ${total}`
    }
  }
}

/** Notification text when a rest ends: "Rest over · Set 3 · 100 × 5". */
export function restOverText(nextName: string, result: string): { title: string; body: string; full: string } {
  const body = `${nextName} · ${result}`
  return { title: 'Rest over', body, full: `Rest over · ${body}` }
}

// ------------------------------------------------------------ the reducer

const NONE = (ui: UiState): StepResult => ({ ui, effects: [] })

function restOver(ctx: StepContext, next: Slot | null): { title: string; body: string } {
  if (!next) return { title: 'Rest over', body: 'Back to it' }
  const block = blockOf(ctx.plan, next.blockKey)
  const r = restOverText(slotName(next, block?.kind ?? 'straight'), resultText(describeSet(next.set, next.measurementType, ctx.units ?? KG_UNITS)))
  return { title: r.title, body: r.body }
}

function alarmFor(ctx: StepContext, rest: RestState, next: Slot | null): Effect[] {
  if (!ctx.settings.restTimerNotification) return []
  const t = restOver(ctx, next)
  const units = ctx.units ?? KG_UNITS
  const block = next ? blockOf(ctx.plan, next.blockKey) : undefined
  return [
    {
      type: 'scheduleAlarm',
      at: rest.endsAt,
      title: t.title,
      body: t.body,
      card: next
        ? {
            endsAt: rest.endsAt,
            total: rest.total,
            nextLabel: `${next.exerciseName} ${slotName(next, block?.kind ?? 'straight').toLowerCase()}`,
            nextResult: resultText(describeSet(next.set, next.measurementType, units)),
          }
        : undefined,
    },
  ]
}

function intervalAlarm(ctx: StepContext, iv: IntervalState, block: PlanBlock, round: number): Effect[] {
  if (!ctx.settings.restTimerNotification) return []
  return iv.phase === 'work'
    ? [{ type: 'scheduleAlarm', at: iv.endsAt, title: 'Work over', body: `${block.title} · round ${round} of ${block.rounds}` }]
    : [{ type: 'scheduleAlarm', at: iv.endsAt, title: 'Go', body: `${block.title} · round ${round + 1} of ${block.rounds}` }]
}

function stepLog(ctx: StepContext, ui: UiState, now: number, holdPatch?: SetValuesRow): StepResult {
  const slot = currentSlot(ctx.plan, ui)
  if (!slot) return NONE(ui)
  const block = blockOf(ctx.plan, slot.blockKey)
  if (!block || block.kind === 'run' || block.kind === 'interval') return NONE(ui)

  let patch: SetValuesRow | undefined = holdPatch
  let lap = ui.lap
  if (block.kind === 'continuous') {
    if (!lap || lap.setId !== slot.setId) {
      // first tap starts the lap; the second logs it
      // (the slab's own haptic is the one tick for this tap)
      return { ui: { ...ui, lap: { setId: slot.setId, startedAt: now } }, effects: [] }
    }
    patch = { durationSec: Math.max(1, Math.round((now - lap.startedAt) / 1000)) }
    lap = null
  }

  const effects: Effect[] = []
  if (ui.rest) effects.push({ type: 'cancelAlarm' }) // "ready early": the old rest ends here
  effects.push({ type: 'completeSet', setId: slot.setId, patch })

  const token = ui.token + 1
  const remaining = activeSlots(ctx.plan, ui).filter((s) => s.setId !== slot.setId)
  const next = remaining[0] ?? null
  let rest: RestState | null = null
  if (next && slot.restAfterSec > 0) {
    rest = { startedAt: now, endsAt: now + slot.restAfterSec * 1000, total: slot.restAfterSec, fromSetId: slot.setId }
    effects.push(...alarmFor(ctx, rest, next))
  }
  // Laps run back to back: logging one starts the next, so a lap session is one tap per lap.
  if (block.kind === 'continuous' && !rest && next && next.blockKey === block.key) lap = { setId: next.setId, startedAt: now }
  return {
    ui: { ...ui, hold: null, lap, rest, token, lastLogged: slot.setId, undo: { setId: slot.setId, token, label: `${slotName(slot, block.kind)} logged` } },
    effects,
  }
}

function stepTick(ctx: StepContext, ui: UiState, now: number): StepResult {
  let next = ui
  const effects: Effect[] = []

  if (ui.rest && now >= ui.rest.endsAt) {
    next = { ...next, rest: null }
    // Back from the background long after the rest ended: the notification already told you, so no late buzz.
    if (now - ui.rest.endsAt <= LATE_REST_MS) effects.push({ type: 'heavy' })
    effects.push({ type: 'cancelAlarm' })
  }

  if (ui.hold && now >= ui.hold.endsAt) {
    const slot = currentSlot(ctx.plan, ui)
    if (!slot || slot.setId !== ui.hold.setId) return { ui: { ...ui, hold: null }, effects: [{ type: 'cancelAlarm' }] }
    const r = stepLog(ctx, ui, now, { durationSec: ui.hold.seconds })
    return { ui: r.ui, effects: [{ type: 'cancelAlarm' }, ...r.effects, { type: 'heavy' }] }
  }

  if (ui.interval && now >= ui.interval.endsAt) {
    const block = blockOf(ctx.plan, ui.interval.blockKey)
    if (!block) return { ui: { ...next, interval: null }, effects }
    const pending = block.slots.filter((s) => !s.done)
    let iv: IntervalState | null = ui.interval
    let loggedAny = false
    let backToWork = false
    while (iv && now >= iv.endsAt) {
      if (iv.phase === 'work') {
        const slot = pending.shift()
        if (slot) {
          effects.push({ type: 'completeSet', setId: slot.setId, patch: { durationSec: block.workSec } })
          loggedAny = true
        }
        if (pending.length === 0) {
          iv = null
          break
        }
        iv =
          block.restSec > 0
            ? { ...iv, phase: 'off', startedAt: iv.endsAt, endsAt: iv.endsAt + block.restSec * 1000 }
            : { ...iv, phase: 'work', startedAt: iv.endsAt, endsAt: iv.endsAt + block.workSec * 1000 }
      } else {
        iv = { ...iv, phase: 'work', startedAt: iv.endsAt, endsAt: iv.endsAt + block.workSec * 1000 }
        backToWork = true
      }
    }
    if (loggedAny) effects.push({ type: 'tick' })
    if (backToWork) effects.push({ type: 'heavy' })
    next = { ...next, interval: iv }
    if (iv) {
      const round = block.slots.length - pending.length + (iv.phase === 'work' ? 1 : 0)
      effects.push(...intervalAlarm(ctx, iv, block, round))
    } else {
      effects.push({ type: 'cancelAlarm' })
    }
  }
  return next === ui ? NONE(ui) : { ui: next, effects }
}

function stepRestAdjust(ctx: StepContext, ui: UiState, delta: number, now: number): StepResult {
  const rest = ui.rest
  if (!rest) return NONE(ui)
  const endsAt = rest.endsAt + delta * 1000
  if (endsAt <= now) return { ui: { ...ui, rest: null }, effects: [{ type: 'cancelAlarm' }] }
  const updated: RestState = { ...rest, endsAt, total: delta > 0 ? rest.total + delta : rest.total }
  return { ui: { ...ui, rest: updated }, effects: [{ type: 'cancelAlarm' }, ...alarmFor(ctx, updated, currentSlot(ctx.plan, ui))] }
}

function stepStartInterval(ctx: StepContext, ui: UiState, now: number): StepResult {
  const block = currentBlock(ctx.plan, ui)
  if (!block || block.kind !== 'interval' || ui.interval) return NONE(ui)
  const iv: IntervalState = { blockKey: block.key, phase: 'work', startedAt: now, endsAt: now + block.workSec * 1000 }
  const done = block.slots.filter((s) => s.done).length
  const effects: Effect[] = ui.rest ? [{ type: 'cancelAlarm' }] : []
  return { ui: { ...ui, interval: iv, rest: null }, effects: [...effects, ...intervalAlarm(ctx, iv, block, done + 1)] }
}

function stepStopEarly(ctx: StepContext, ui: UiState, now: number): StepResult {
  const iv = ui.interval
  if (!iv) return NONE(ui)
  const block = blockOf(ctx.plan, iv.blockKey)
  const effects: Effect[] = [{ type: 'cancelAlarm' }]
  const slot = block?.slots.find((s) => !s.done)
  if (block && slot && iv.phase === 'work') {
    const elapsed = Math.min(block.workSec, Math.round((now - iv.startedAt) / 1000))
    if (elapsed >= 1) effects.push({ type: 'completeSet', setId: slot.setId, patch: { durationSec: elapsed } })
  }
  return { ui: { ...ui, interval: null, skipped: [...ui.skipped, iv.blockKey] }, effects }
}

/** A straight timed set with a planned time: the slab starts a countdown instead of logging on one tap. */
export function holdSeconds(plan: Plan, ui: UiState, slot: Slot | null): number {
  if (!slot) return 0
  const block = blockOf(plan, slot.blockKey)
  if (!block || block.kind !== 'straight') return 0
  if (slot.measurementType !== 'duration_only' && slot.measurementType !== 'duration_and_weight') return 0
  return slot.set.durationSec && slot.set.durationSec > 0 ? slot.set.durationSec : 0
}

function stepStartHold(ctx: StepContext, ui: UiState, now: number): StepResult {
  const slot = currentSlot(ctx.plan, ui)
  const seconds = holdSeconds(ctx.plan, ui, slot)
  if (!slot || !seconds || ui.hold) return NONE(ui)
  const hold: HoldState = { setId: slot.setId, startedAt: now, endsAt: now + seconds * 1000, seconds }
  const effects: Effect[] = []
  if (ui.rest) effects.push({ type: 'cancelAlarm' })
  if (ctx.settings.restTimerNotification) effects.push({ type: 'scheduleAlarm', at: hold.endsAt, title: 'Time', body: `${slot.exerciseName} · ${formatClock(seconds)} done` })
  return { ui: { ...ui, hold, rest: null }, effects }
}

/** "Stopped early": logs the time held so far (at least 1 s), or just cancels if it was an instant. */
function stepStopHold(ctx: StepContext, ui: UiState, now: number): StepResult {
  const hold = ui.hold
  if (!hold) return NONE(ui)
  const elapsed = Math.min(hold.seconds, Math.round((now - hold.startedAt) / 1000))
  if (elapsed < 1) return { ui: { ...ui, hold: null }, effects: [{ type: 'cancelAlarm' }] }
  const r = stepLog(ctx, ui, now, { durationSec: elapsed })
  return { ui: r.ui, effects: [{ type: 'cancelAlarm' }, ...r.effects] }
}

/** Move a block to the front of what is still to do: right after the one in progress. */
export function reorderNext(plan: Plan, ui: UiState, key: string): string[] {
  const keys = plan.blocks.map((b) => b.key)
  if (!keys.includes(key)) return ui.order
  const cur = currentBlock(plan, ui)
  const without = keys.filter((k) => k !== key)
  const at = cur && cur.key !== key ? without.indexOf(cur.key) + (cur.started ? 1 : 0) : (cur ? without.indexOf(cur.key) : 0)
  without.splice(Math.max(0, at), 0, key)
  return without
}

export function step(ctx: StepContext, ui: UiState, cmd: Command): StepResult {
  switch (cmd.type) {
    case 'log':
      return stepLog(ctx, ui, cmd.now)

    case 'undo': {
      if (!ui.undo) return NONE(ui)
      const effects: Effect[] = [{ type: 'uncompleteSet', setId: ui.undo.setId }]
      if (ui.rest) effects.push({ type: 'cancelAlarm' })
      return { ui: { ...ui, undo: null, rest: null, lap: null, lastLogged: null }, effects }
    }

    case 'expireUndo':
      return ui.undo && ui.undo.token === cmd.token ? { ui: { ...ui, undo: null }, effects: [] } : NONE(ui)

    case 'tick':
      return stepTick(ctx, ui, cmd.now)

    case 'restAdjust':
      return stepRestAdjust(ctx, ui, cmd.delta, cmd.now)

    case 'restSkip':
      return ui.rest ? { ui: { ...ui, rest: null }, effects: [{ type: 'cancelAlarm' }] } : NONE(ui)

    case 'startInterval':
      return stepStartInterval(ctx, ui, cmd.now)

    case 'stopEarly':
      return stepStopEarly(ctx, ui, cmd.now)

    case 'startHold':
      return stepStartHold(ctx, ui, cmd.now)

    case 'stopHold':
      return stepStopHold(ctx, ui, cmd.now)

    case 'skipBlock': {
      if (ui.skipped.includes(cmd.key)) return NONE(ui)
      const wasRunning = ui.interval?.blockKey === cmd.key
      return {
        ui: { ...ui, skipped: [...ui.skipped, cmd.key], interval: wasRunning ? null : ui.interval, lap: null },
        effects: wasRunning ? [{ type: 'cancelAlarm' }] : [],
      }
    }

    case 'moveNext':
      return { ui: { ...ui, order: reorderNext(ctx.plan, ui, cmd.key) }, effects: [] }

    case 'edit': {
      const sets = ctx.plan.blocks.flatMap((b) => b.exercises).find((x) => x.sets.some((s) => s.id === cmd.setId))?.sets
      if (!sets) return NONE(ui)
      const writes = editWrites(
        sets.map((s) => ({ id: s.id, position: s.position, completedAt: s.completedAt })),
        cmd.setId,
        cmd.patch,
      )
      return { ui, effects: writes.map((w) => ({ type: 'updateSet', setId: w.setId, patch: w.patch }) as Effect) }
    }

    case 'belt': {
      const sets = ctx.plan.blocks.flatMap((b) => b.exercises).find((x) => x.sets.some((s) => s.id === cmd.setId))?.sets
      if (!sets) return NONE(ui)
      const writes = editWrites(
        sets.map((s) => ({ id: s.id, position: s.position, completedAt: s.completedAt })),
        cmd.setId,
        { addedLoadKg: cmd.kg },
      )
      const belt = cmd.kg > 0 ? { ...ui.belt, [cmd.exerciseId]: cmd.kg } : ui.belt
      return { ui: { ...ui, belt }, effects: writes.map((w) => ({ type: 'updateSet', setId: w.setId, patch: w.patch }) as Effect) }
    }
  }
}

// ---------------------------------------------------------------- views

export type Phase = 'rest' | 'interval' | 'sets' | 'laps' | 'run' | 'done'

/** What the screen is showing right now. */
export function phaseOf(plan: Plan, ui: UiState): Phase {
  if (ui.rest) return 'rest'
  const block = currentBlock(plan, ui)
  if (!block) return 'done'
  switch (block.kind) {
    case 'interval':
      return 'interval'
    case 'continuous':
      return 'laps'
    case 'run':
      return 'run'
    default:
      return 'sets'
  }
}

export interface SlabModel {
  kind: 'log' | 'enter' | 'start' | 'hold' | 'holding' | 'lap' | 'running' | 'run' | 'finish' | 'add'
  /** 'enter' only: the number the keypad opens on. */
  field?: FieldKey
  variant: 'primary' | 'ghost'
  label: string
  figure: FigureParts
  hint?: string
  /** Ghost only: the quiet button on the right ("Stopped early", "Skip run"). */
  trailing?: 'stopEarly' | 'skipBlock' | 'stopHold'
}

/** The slab for the current state: it names what one tap does and the result it logs. */
export function slabModel(
  plan: Plan,
  ui: UiState,
  now: number,
  o: { units?: DisplayUnits; last?: Record<string, SessionSet[]> } = {},
): SlabModel {
  const units = o.units ?? KG_UNITS
  const slot = currentSlot(plan, ui)
  // Quick start opens empty: the one thing to do is add an exercise, not finish
  if (!slot && plan.slots.length === 0) return { kind: 'add', variant: 'primary', label: `Exercise ${plan.blocks.length + 1}`, figure: { value: 'Add exercise' } }
  if (!slot) return { kind: 'finish', variant: 'primary', label: 'All sets logged', figure: { value: 'Finish' } }
  const block = blockOf(plan, slot.blockKey)!
  const view = describeSet(slot.set, slot.measurementType, units)

  switch (block.kind) {
    case 'run':
      return { kind: 'run', variant: 'ghost', label: 'Done in Runr', figure: { value: 'Waiting' }, trailing: 'skipBlock' }
    case 'interval': {
      if (ui.interval && ui.interval.blockKey === block.key) {
        return { kind: 'running', variant: 'ghost', label: 'Logs itself at 0:00', figure: { value: 'Keep going' }, trailing: 'stopEarly' }
      }
      return {
        kind: 'start',
        variant: 'primary',
        label: slabLabel({ kind: 'start' }),
        figure: { value: formatClock(block.workSec), unit: 'on' },
      }
    }
    case 'continuous': {
      if (ui.lap && ui.lap.setId === slot.setId) {
        const elapsed = Math.max(0, Math.floor((now - ui.lap.startedAt) / 1000))
        return { kind: 'lap', variant: 'primary', label: `Log lap ${slot.number}`, figure: { value: formatClock(elapsed) } }
      }
      return { kind: 'start', variant: 'primary', label: `Start lap ${slot.number}`, figure: { value: view.a.text, unit: view.a.unit, times: view.b?.text } }
    }
  }

  // Nothing known about this set yet: the slab asks for the number instead of logging an empty set.
  const missing = firstEmptyField(view)
  if (missing) {
    return { kind: 'enter', variant: 'primary', label: slotName(slot, block.kind), figure: { value: enterPrompt(missing.key) }, field: missing.key }
  }

  // A timed set with a planned time counts down, then logs itself.
  const secs = holdSeconds(plan, ui, slot)
  if (secs) {
    if (ui.hold && ui.hold.setId === slot.setId) {
      const left = Math.max(0, Math.ceil((ui.hold.endsAt - now) / 1000))
      return { kind: 'holding', variant: 'ghost', label: 'Logs itself at 0:00', figure: { value: formatClock(left) }, trailing: 'stopHold' }
    }
    return { kind: 'hold', variant: 'primary', label: `Start ${slotName(slot, block.kind).toLowerCase()}`, figure: { value: formatClock(secs) } }
  }

  const label = slabLabel({ kind: 'log', set: slot.letter ? slot.round : slot.number, letter: slot.letter })
  const figure: FigureParts = { value: view.a.text, times: view.b?.text }
  let hint: string | undefined
  if (ui.rest) hint = 'Ready early? Tap.'
  else if (block.kind === 'superset' || block.kind === 'circuit') {
    const nextInRound = slot.restAfterSec === 0
    const partner = plan.slots.find((s) => s.blockKey === block.key && s.round === slot.round && s.letter && s.letter > (slot.letter ?? ''))
    hint = nextInRound && partner ? `Logs ${slot.label}, then ${partner.label} is up with no rest.` : `Logs ${slot.label}, then rest.`
  } else if (sameAsLast(slot.set, o.last?.[slot.exerciseId], Math.max(0, slot.number - 1))) hint = 'Same as last time? One tap.'
  return { kind: 'log', variant: 'primary', label, figure, hint }
}

/** Seconds left on the rest, rounded up; 0 when none. */
export function restRemaining(ui: UiState, now: number): number {
  return ui.rest ? Math.max(0, Math.ceil((ui.rest.endsAt - now) / 1000)) : 0
}

export function intervalRemaining(ui: UiState, now: number): number {
  return ui.interval ? Math.max(0, Math.ceil((ui.interval.endsAt - now) / 1000)) : 0
}

/** The collapsed line for a finished block: "4 × 5 · 100–102.5". */
export function collapsedSummary(block: PlanBlock, units: DisplayUnits = KG_UNITS): string {
  const done = block.slots.filter((s) => s.done && !s.warmup)
  if (!done.length) return ''
  if (block.kind === 'interval') return `${done.length} × ${formatClock(block.workSec)}`
  if (block.kind === 'run') return 'in Runr'
  const perExercise = block.exercises.map((x) => {
    const own = done.filter((s) => s.exerciseRowId === x.id)
    return own.length ? describeSet(own[0].set, own[0].measurementType, units).b?.text ?? describeSet(own[0].set, own[0].measurementType, units).a.text : ''
  })
  const lead = block.kind === 'superset' || block.kind === 'circuit' ? block.rounds : done.length
  let out = `${lead} × ${perExercise.filter(Boolean).join(' / ')}`
  const w = done.map((s) => describeSet(s.set, s.measurementType, units)).filter((v) => v.a.key === 'weight' && v.a.raw != null).map((v) => v.a.raw as number)
  if (w.length) {
    const lo = Math.min(...w)
    const hi = Math.max(...w)
    out += ` · ${lo === hi ? formatNumber(lo) : `${formatNumber(lo)}–${formatNumber(hi)}`}`
  }
  return out
}

export const allFields = (slot: Slot, units: DisplayUnits = KG_UNITS) => fieldsOf(describeSet(slot.set, slot.measurementType, units))

/** Position for an exercise added mid-session: after every existing block, so it never merges into one. */
export function nextBlockPosition(session: Session): number {
  return session.exercises.reduce((m, x) => Math.max(m, x.blockPosition), -1) + 1
}

/** Elapsed session time for the live clock. */
export function sessionSeconds(session: Pick<Session, 'startedAt'>, now: number): number {
  return Math.max(0, Math.floor((now - session.startedAt) / 1000))
}

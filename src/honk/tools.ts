// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The twelve tools the model gets. The phone runs them against CoachM2 and the memory store.
//
// The model describes a change only through these tools, and the guardrail is: it never invents numbers. The only fields that
// carry a prescription are draft_session.moves[].{sets, reps, load}, plan_program.anchors[].{reps, load} and
// adjust_week.away.dumbbellMaxKg, and each value must appear as a number in the person's own messages (ToolContext.userTexts);
// otherwise the tool rejects ("Use only numbers the person typed."). Everything else (sets, reps, loads, rest, effort) comes
// from the engine. Exercise ids are pool ids checked against POOL_BY_ID and the engine's usable list. Every schema is strict
// (additionalProperties false) and validated again here with zod before anything runs. A proposal tool only computes a
// proposal; nothing changes until the user taps Apply. `remember` is the one tool that can write on its own: an explicit
// "remember X" in the person's latest message saves at once, anything the model infers comes back as a Keep card.
import { z } from 'zod'
import { POOL_BY_ID } from '../coach'
import type { Assessment, BodyArea, Equipment, Goal, MuscleGroup, Program, SessionPlan } from '../coach/types'
import type { Anchor, ChangeProposal, ChangeRequest, CoachM2, DraftMove, TodayConstraint, TodayView } from '../coach/m2'
import type { ToolDef } from './types'
import { MEMORY_TEXT_MAX, type GoosieMode, type MemoryDraft, type MemoryOut, type MemoryStore } from '../goosie/contracts'

/** Result limits are UTF-8 bytes, like the route's (REPR_COACH_LIMITS.toolResultBytes). */
export const TOOL_RESULT_MAX = 4096
/** The route allows 8 KB a result; the memory list is the one result that may be longer than the usual 4 KB. */
const LIST_RESULT_MAX = 7000

const encoder = new TextEncoder()
/** Length in UTF-8 bytes, which is what the route counts. */
export const byteLength = (s: string): number => encoder.encode(s).length
export const MAX_PROPOSALS_PER_MESSAGE = 2
export const MAX_MEMORY_CARDS_PER_MESSAGE = 2

const EQUIPMENT = ['none', 'pullup_bar', 'rings', 'dip_bars', 'bench', 'box', 'bands', 'jump_rope', 'dumbbells', 'kettlebell', 'barbell', 'rack', 'cable', 'machines', 'treadmill', 'bike', 'rower'] as const satisfies readonly Equipment[]
const AREAS = ['neck', 'shoulder', 'elbow', 'wrist', 'lower_back', 'hip', 'knee', 'ankle'] as const satisfies readonly BodyArea[]
const GROUPS = ['chest', 'back', 'delts', 'biceps', 'triceps', 'quads', 'hamstrings', 'glutes', 'calves', 'abs'] as const satisfies readonly MuscleGroup[]
const ARCHETYPES = ['hybrid', 'strength', 'hypertrophy', 'general', 'endurance', 'calisthenics'] as const
const LEVELS = ['beginner', 'intermediate', 'advanced'] as const
const FOCUS = ['upper', 'lower', 'full', 'push', 'pull', 'legs', 'core', 'conditioning'] as const
const RETYPE = ['upper', 'lower', 'full', 'push', 'pull', 'legs'] as const
const MEMORY_KINDS = ['body', 'food', 'training', 'life', 'correction'] as const
const CAUSES = ['bad_day', 'sleep', 'stress', 'ill', 'too_heavy', 'too_light'] as const
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** What counts as an explicit "remember X": the person's own words, never the model's. */
export const EXPLICIT_REMEMBER = new RegExp(
  // an imperative: at the start of a sentence or after "please", "and", "can you"; never "I can't remember my max"
  String.raw`(?:^|[.!?;,\n]\s*|\b(?:please|pls|also|and|then|just|can you|could you)\s+)(?:remember|don'?t\s+forget|keep\s+in\s+mind|note\s+that)\b`,
  'i',
)

const moveId = z.string().min(1).max(60).refine((id) => POOL_BY_ID.has(id), 'not an exercise id the coach gave you')
const weekday = z.number().int().min(0).max(6)
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const weightUnit = z.enum(['kg', 'lb'])

const emptyInput = z.strictObject({})

const draftMove = z.strictObject({
  moveId,
  role: z.enum(['main', 'accessory', 'finisher', 'skill']),
  // only numbers the person typed; leave them out and the engine decides
  sets: z.number().int().min(1).max(10).optional(),
  reps: z.number().int().min(1).max(100).optional(),
  load: z.number().positive().max(600).optional(),
  unit: weightUnit.optional(),
})

const schemas = {
  get_today: emptyInput,
  get_program: z.strictObject({ scope: z.enum(['week', 'block']) }),
  get_history: z.strictObject({ weeks: z.number().int().min(1).max(8) }),
  explain: z.strictObject({ about: z.enum(['today', 'week', 'program', 'move']), moveId: moveId.optional() }),
  swap_options: z.strictObject({
    moveId,
    because: z.enum(['equipment', 'pain', 'preference', 'too_hard', 'too_easy']).optional(),
    scope: z.enum(['today', 'block']).optional(),
    area: z.enum(AREAS).optional(),
  }),
  draft_session: z.strictObject({
    focus: z.enum(FOCUS),
    minutes: z.number().int().min(10).max(120),
    moves: z.array(draftMove).min(1).max(8).optional(),
    without: z.array(z.enum(EQUIPMENT)).max(6).optional(),
    readiness: z.number().int().min(1).max(5).optional(),
    sore: z.array(z.enum(GROUPS)).max(6).optional(),
    spare: z.enum(AREAS).optional(),
  }),
  swap_exercise: z.strictObject({
    moveId, toMoveId: moveId, scope: z.enum(['today', 'block']),
    because: z.enum(['equipment', 'pain', 'preference', 'too_hard', 'too_easy']).optional(),
    area: z.enum(AREAS).optional(),
  }),
  adjust_week: z.strictObject({
    daysPerWeek: z.number().int().min(2).max(6).optional(),
    minutesPerSession: z.number().int().min(15).max(120).optional(),
    preferredDays: z.array(weekday).min(1).max(6).optional(),
    moveDay: z.strictObject({ from: weekday, to: weekday }).optional(),
    skipDay: weekday.optional(),
    deload: z.literal(true).optional(),
    retypeDay: z.strictObject({ weekday, focus: z.enum(RETYPE) }).optional(),
    away: z.strictObject({ from: ymd, to: ymd, equipment: z.array(z.enum(EQUIPMENT)).min(1).max(10), dumbbellMaxKg: z.number().positive().max(100).optional() }).optional(),
  }),
  set_limit: z.strictObject({
    area: z.enum(AREAS),
    // no 'clear': the model makes the coach more careful, never less (COACH.md section 6). The user lifts limits in Limits.
    severity: z.enum(['avoid', 'careful']),
    weeks: z.number().int().min(1).max(8).optional(),
  }),
  plan_program: z.strictObject({
    archetype: z.enum(ARCHETYPES).optional(),
    emphasis: z.array(z.enum(GROUPS)).max(4).optional(),
    level: z.enum(LEVELS).optional(),
    equipment: z.array(z.enum(EQUIPMENT)).max(10).optional(),
    daysPerWeek: z.number().int().min(2).max(6).optional(),
    minutesPerSession: z.number().int().min(15).max(120).optional(),
    preferredDays: z.array(weekday).min(1).max(6).optional(),
    favourites: z.array(moveId).max(6).optional(),
    avoidMoves: z.array(moveId).max(10).optional(),
    anchors: z.array(z.strictObject({
      moveId, reps: z.number().int().min(1).max(100), load: z.number().positive().max(600).optional(), unit: weightUnit.optional(),
    })).max(6).optional(),
  }),
  remember: z.strictObject({
    op: z.enum(['save', 'list']),
    text: z.string().max(MEMORY_TEXT_MAX).optional(),
    kind: z.enum(MEMORY_KINDS).optional(),
    endsOn: ymd.optional(),
    startsOn: ymd.optional(),
    limitArea: z.enum(AREAS).optional(),
  }),
  record_checkin: z.strictObject({
    sessionId: z.string().min(1).max(64).optional(),
    moveId: moveId.optional(),
    readiness: z.number().int().min(1).max(5).optional(),
    cause: z.enum(CAUSES),
  }),
} as const

export type ToolName = keyof typeof schemas

export interface ToolContext {
  coach: CoachM2
  /** Proposals computed so far in this user message; capped at MAX_PROPOSALS_PER_MESSAGE. */
  proposals: ChangeProposal[]
  memory: MemoryStore
  /** The text of the person's own messages in the window sent to the model, this message last. Never tool results or the prompt. */
  userTexts: string[]
  /** The latest user message was a tapped chip, not typed: it can never be an explicit "remember". */
  latestFromChip?: boolean
  /** Memory cards (saved or suggested) made so far in this user message; capped at MAX_MEMORY_CARDS_PER_MESSAGE. */
  memoryCards: number
  now: number
  /** The local day, YYYY-MM-DD. */
  today: string
  mode: GoosieMode
  units: 'kg' | 'lb'
}

export interface ToolRun {
  content: string
  isError: boolean
  proposal?: ChangeProposal
  memory?: MemoryOut
  /** The one line shown when the tool has finished ("READ YOUR PLAN"). */
  done?: string
}

type Done = string | ((out: unknown) => string)

interface Spec {
  description: string
  /** The one label line shown while the tool runs. */
  label: string
  /** The line that replaces the label when it has finished. */
  done: Done
  kind: 'read' | 'propose' | 'memory'
  run(ctx: ToolContext, input: never): Promise<unknown>
}

class Rejected extends Error {}
const reject = (reason: string): never => {
  throw new Rejected(reason)
}

// ---- number grounding -----------------------------------------------------------------------------

const LB_PER_KG = 2.2046226218
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6
const roundTo = (v: number, grid: number): number => Math.round(v / grid) * grid

const WEIGHT_UNIT = /^\s*(kgs?|kilos?|kilograms?|lbs?|pounds?)\b/i
const NUMBER_AT = /\d+(?:[.,]\d+)?/g

export interface TypedNumber {
  value: number
  /** The unit written next to the number, else the person's own setting (the unit a bare number means to them). */
  unit: 'kg' | 'lb'
}

/** Every number the person typed, with its unit: the one written next to it, else `fallback` (the person's setting). */
export function typedNumbers(texts: readonly string[], fallback: 'kg' | 'lb' = 'kg'): TypedNumber[] {
  const out: TypedNumber[] = []
  for (const t of texts) {
    for (const m of t.matchAll(NUMBER_AT)) {
      const w = WEIGHT_UNIT.exec(t.slice((m.index ?? 0) + m[0].length))
      const unit = w ? (/^l|^p/i.test(w[1]) ? 'lb' : 'kg') : fallback
      out.push({ value: Number(m[0].replace(',', '.')), unit })
    }
  }
  return out
}

/**
 * Did the person type this number? Without `unit` (sets, reps) it counts when the value appears as a number token in one of
 * their messages. With `unit` (a load) the typed number must carry that same unit, written next to it or, bare, the person's
 * own setting `personUnit`; or the value converted to the other unit, rounded to the plate grid, must be a number typed in
 * that other unit (100 kg typed, 220 lb given). A model that changes the unit of a typed number does not ground it.
 */
export function groundedUserNumber(value: number, userTexts: readonly string[], unit?: 'kg' | 'lb', personUnit: 'kg' | 'lb' = 'kg'): boolean {
  const typed = typedNumbers(userTexts, personUnit)
  if (!unit) return typed.some((t) => near(t.value, value))
  if (typed.some((t) => t.unit === unit && near(t.value, value))) return true
  const other = unit === 'lb' ? 'kg' : 'lb'
  const converted = unit === 'lb'
    ? [roundTo(value / LB_PER_KG, 2.5), roundTo(value / LB_PER_KG, 1.25)]
    : [roundTo(value * LB_PER_KG, 5), roundTo(value * LB_PER_KG, 2.5)]
  return typed.some((t) => t.unit === other && converted.some((c) => near(t.value, c)))
}

const toKg = (value: number, unit: 'kg' | 'lb'): number => (unit === 'lb' ? Math.round((value / LB_PER_KG) * 100) / 100 : value)

const NOT_TYPED = 'Use only numbers the person typed.'

/** The prescription numbers of draft moves, converted to kg for the engine; each must be a number the person typed. */
function userNumbers(ctx: ToolContext, m: { sets?: number; reps?: number; load?: number; unit?: 'kg' | 'lb' }): DraftMove['user'] | undefined {
  const unit = m.unit ?? ctx.units
  if (m.sets !== undefined && !groundedUserNumber(m.sets, ctx.userTexts)) reject(NOT_TYPED)
  if (m.reps !== undefined && !groundedUserNumber(m.reps, ctx.userTexts)) reject(NOT_TYPED)
  if (m.load !== undefined && !groundedUserNumber(m.load, ctx.userTexts, unit, ctx.units)) reject(NOT_TYPED)
  if (m.sets === undefined && m.reps === undefined && m.load === undefined) return undefined
  return { ...(m.sets !== undefined ? { sets: m.sets } : {}), ...(m.reps !== undefined ? { reps: m.reps } : {}), ...(m.load !== undefined ? { loadKg: toKg(m.load, unit) } : {}) }
}

// ---- helpers: engine objects to small JSON ------------------------------------------------------------------------

function nameOf(id: string): string {
  return POOL_BY_ID.get(id)?.name ?? id
}

function itemsOf(plan: SessionPlan, pr: ReadonlySet<string>) {
  return plan.items
    .filter((it) => it.role !== 'warmup')
    .map((it) => ({
      moveId: it.moveId,
      name: nameOf(it.moveId),
      role: it.role,
      sets: it.sets,
      ...(it.reps ? { reps: it.reps } : {}),
      ...(it.holdSec ? { holdSec: it.holdSec } : {}),
      ...(pr.has(it.moveId) ? { pr: true } : {}),
    }))
}

function titleOfPlan(plan: SessionPlan): string {
  const lead = plan.items.find((it) => it.role === 'skill' || it.role === 'main') ?? plan.items.find((it) => it.role !== 'warmup')
  return lead ? `${nameOf(lead.moveId)} day` : 'Workout'
}

function dayJson(d: { kind: 'session'; plan: SessionPlan } | { kind: 'run'; run: { kind: string; durationSec: number } } | { kind: 'rest' }, pr: ReadonlySet<string>) {
  if (d.kind === 'session') return { kind: 'session', title: titleOfPlan(d.plan), minutes: d.plan.estMin, items: itemsOf(d.plan, pr) }
  if (d.kind === 'run') return { kind: 'run', title: `${d.run.kind} run`, minutes: Math.round(d.run.durationSec / 60) }
  return { kind: 'rest', title: 'Rest' }
}

function todayJson(v: TodayView) {
  return {
    ...dayJson(v.day, new Set(v.prMoves ?? [])),
    why: v.why,
    changes: v.changes,
    week: `Week ${v.weekIndex + 1} of 4${v.weekKind === 'deload' ? ' (easy week)' : ''}`,
    done: v.done,
    ...(v.sessionId ? { sessionId: v.sessionId } : {}),
    ...(v.done ? { doneSentences: v.doneSentences } : {}),
  }
}

function programJson(p: Program, blockIndex: number, weekIndex: number, scope: 'week' | 'block') {
  const block = p.blocks.find((b) => b.index === blockIndex) ?? p.blocks[Math.min(blockIndex, p.blocks.length - 1)]
  if (!block) return { weeks: [] }
  const dayRow = (d: Program['blocks'][number]['weeks'][number]['days'][number], full: boolean) => {
    const title = d.session ? titleOfPlan(d.session) : d.run ? `${d.run.kind} run` : d.type === 'recovery' ? 'Recovery' : 'Rest'
    const minutes = d.session ? d.session.estMin : d.run ? Math.round(d.run.durationSec / 60) : undefined
    return {
      day: WEEKDAYS[d.weekday] ?? String(d.weekday),
      type: d.type,
      title,
      ...(full && minutes !== undefined ? { minutes } : {}),
      ...(full && d.explanation ? { why: d.explanation.text } : {}),
    }
  }
  const weeks = scope === 'week' ? block.weeks.filter((w) => w.index === weekIndex) : block.weeks
  return {
    block: block.index + 1,
    weeks: weeks.map((w) => ({ week: w.index + 1, kind: w.kind, days: w.days.map((d) => dayRow(d, scope === 'week')) })),
  }
}

/** JSON of at most `max` UTF-8 bytes: when it is too long, the longest list loses its last entry until it fits. */
export function fitJson(value: unknown, max: number = TOOL_RESULT_MAX): string {
  let s = JSON.stringify(value)
  if (byteLength(s) <= max) return s
  const copy = JSON.parse(s) as unknown
  for (let i = 0; i < 400 && byteLength(s) > max; i++) {
    let longest: unknown[] | null = null
    const visit = (v: unknown) => {
      if (Array.isArray(v)) {
        if (v.length > 1 && (!longest || v.length > longest.length)) longest = v
        v.forEach(visit)
      } else if (v && typeof v === 'object') Object.values(v).forEach(visit)
    }
    visit(copy)
    if (!longest) break
    ;(longest as unknown[]).pop()
    s = JSON.stringify({ ...(copy as object), truncated: true })
  }
  return byteLength(s) <= max ? s : JSON.stringify({ truncated: true })
}

function constraintsOf(i: { without?: readonly Equipment[]; readiness?: number; sore?: readonly MuscleGroup[]; spare?: BodyArea }): TodayConstraint[] {
  const c: TodayConstraint[] = []
  if (i.without?.length) c.push({ kind: 'without', equipment: [...i.without] })
  if (i.readiness !== undefined) c.push({ kind: 'readiness', readiness: i.readiness as 1 | 2 | 3 | 4 | 5 })
  if (i.sore?.length) c.push({ kind: 'sore', groups: [...i.sore] })
  if (i.spare) c.push({ kind: 'spare', area: i.spare })
  return c
}

function weekRequest(ctx: ToolContext, i: z.infer<typeof schemas.adjust_week>): ChangeRequest {
  const set = (['daysPerWeek', 'minutesPerSession', 'preferredDays', 'moveDay', 'skipDay', 'deload', 'retypeDay', 'away'] as const).filter((k) => i[k] !== undefined)
  if (set.length !== 1) return reject('Ask for exactly one change to the week at a time.')
  if (i.moveDay) return { kind: 'move_day', from: i.moveDay.from, to: i.moveDay.to }
  if (i.skipDay !== undefined) return { kind: 'skip_day', weekday: i.skipDay }
  if (i.deload) return { kind: 'deload_week' }
  if (i.retypeDay) return { kind: 'retype_day', weekday: i.retypeDay.weekday, focus: i.retypeDay.focus }
  if (i.away) {
    if (i.away.dumbbellMaxKg !== undefined && !groundedUserNumber(i.away.dumbbellMaxKg, ctx.userTexts, 'kg', ctx.units)) return reject(NOT_TYPED)
    return { kind: 'away', from: i.away.from, to: i.away.to, equipment: i.away.equipment, ...(i.away.dumbbellMaxKg !== undefined ? { dumbbellMaxKg: i.away.dumbbellMaxKg } : {}) }
  }
  return {
    kind: 'schedule',
    ...(i.daysPerWeek !== undefined ? { daysPerWeek: i.daysPerWeek as Assessment['daysPerWeek'] } : {}),
    ...(i.minutesPerSession !== undefined ? { minutesPerSession: i.minutesPerSession } : {}),
    ...(i.preferredDays ? { preferredDays: i.preferredDays } : {}),
  }
}

async function propose(ctx: ToolContext, req: ChangeRequest): Promise<{ proposal: ChangeProposal; result: unknown }> {
  if (ctx.proposals.length >= MAX_PROPOSALS_PER_MESSAGE) {
    return reject('Two changes are already waiting for the user to tap Apply. Do not propose more in this message.')
  }
  const r = await ctx.coach.propose(req)
  if (!r.ok) return reject(r.reason)
  ctx.proposals.push(r.proposal)
  const { id, summary, before, after, title, rows, warning, note } = r.proposal
  // the rows are the engine's figures: the model may quote them, and they are in the tool result so they are grounded
  const lines = rows?.slice(0, 8).map((x) => `${x.name}${x.figure ? `: ${x.figure}` : ''}${x.note ? ` (${x.note})` : ''}`)
  return {
    proposal: r.proposal,
    result: { proposalId: id, summary, before, after, ...(title ? { title } : {}), ...(lines?.length ? { rows: lines } : {}), ...(warning ? { warning } : {}), ...(note ? { note } : {}) },
  }
}

// ---- remember --------------------------------------------------------------------------------------------------------

async function remember(ctx: ToolContext, i: z.infer<typeof schemas.remember>): Promise<{ out: MemoryOut; result: unknown; max?: number }> {
  if (i.op === 'list') {
    const all = await ctx.memory.current(ctx.today)
    return {
      out: { status: 'listed', count: all.length },
      result: { count: all.length, memories: all.map((m) => ({ text: m.text, kind: m.kind, ...(m.endsOn ? { endsOn: m.endsOn } : {}) })) },
      max: LIST_RESULT_MAX,
    }
  }
  const text = (i.text ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return reject('Say what to remember, in the person\'s own words.')
  if (text.length > MEMORY_TEXT_MAX) return reject(`Keep it to ${MEMORY_TEXT_MAX} characters.`)
  if (/allergy[- ]safe/i.test(text)) return reject('Keep the person\'s own words.')
  if (ctx.memoryCards >= MAX_MEMORY_CARDS_PER_MESSAGE) return reject('Two memories are already waiting for the person in this message. Do not add more.')
  for (const n of typedNumbers([text])) if (!groundedUserNumber(n.value, ctx.userTexts)) return reject(NOT_TYPED)
  if (i.limitArea && i.kind && i.kind !== 'body') return reject('A memory linked to a limit is a body memory.')
  const kind = i.kind ?? (i.limitArea ? 'body' : 'life')
  if (i.startsOn && i.endsOn && i.endsOn < i.startsOn) return reject('It cannot end before it starts.')
  if (i.endsOn && i.endsOn < ctx.today) return reject('That date has already passed.')
  const draft: MemoryDraft = { text, kind, ...(i.limitArea ? { limitArea: i.limitArea } : {}), ...(i.startsOn ? { startsOn: i.startsOn } : {}), ...(i.endsOn ? { endsOn: i.endsOn } : {}) }
  const have = await ctx.memory.current(ctx.today)
  if (have.some((m) => m.text.toLowerCase() === text.toLowerCase())) return { out: { status: 'listed', count: have.length }, result: { alreadyKept: true } }
  // the person's own latest words decide, never the model's: only they make a memory save without a tap
  const latest = ctx.userTexts[ctx.userTexts.length - 1] ?? ''
  ctx.memoryCards += 1
  if (!ctx.latestFromChip && EXPLICIT_REMEMBER.test(latest)) {
    const memory = await ctx.memory.add(draft, 'said', ctx.now)
    return { out: { status: 'saved', memory }, result: { remembered: true, text: memory.text } }
  }
  return { out: { status: 'suggested', draft }, result: { suggested: true, note: 'Shown to the person as a Keep card. Nothing is stored until they tap Keep.' } }
}

// ---- the registry -------------------------------------------------------------------------------------------------

const SPECS: Record<ToolName, Spec> = {
  get_today: {
    description: "Today's workout, run or rest day with the reason, the changes already made for today, whether it is done, and which exercises sit at the person's best load (pr). Read this before proposing anything for today.",
    label: 'Looking at today',
    done: 'READ TODAY',
    kind: 'read',
    async run(ctx) {
      return todayJson(await ctx.coach.today())
    },
  },
  get_program: {
    description: "The program: this week's days, or the whole 4-week block, with type, title and minutes.",
    label: 'Looking at the plan',
    done: 'READ YOUR PLAN',
    kind: 'read',
    async run(ctx, i: z.infer<typeof schemas.get_program>) {
      const [program, today] = await Promise.all([ctx.coach.program(), ctx.coach.today()])
      if (!program) return { program: null }
      return programJson(program, today.blockIndex, today.weekIndex, i.scope)
    },
  },
  get_history: {
    description: 'What the person did in the last 1 to 8 weeks: sessions done and planned, how each lift is moving with its best set, runs of the last 14 days (from Runr or Repr), check-ins and the changes the coach made.',
    label: 'Reading your last few weeks',
    done: (out) => {
      const o = out as { weeks?: number; sessionsDone?: number }
      return `READ ${o.weeks ?? 4} WEEKS · ${o.sessionsDone ?? 0} SESSIONS`
    },
    kind: 'read',
    async run(ctx, i: z.infer<typeof schemas.get_history>) {
      return ctx.coach.historySummary({ weeks: i.weeks })
    },
  },
  explain: {
    description: "The coach's own sentences about today, this week, the program or one exercise. Quote them for reasons; never invent reasons.",
    label: 'Looking up the reason',
    done: 'READ THE REASON',
    kind: 'read',
    async run(ctx, i: z.infer<typeof schemas.explain>) {
      if (i.about === 'move') {
        if (!i.moveId) return reject('Say which exercise.')
        return { sentences: await ctx.coach.explain({ kind: 'move', moveId: i.moveId }) }
      }
      return { sentences: await ctx.coach.explain({ kind: i.about }) }
    },
  },
  swap_options: {
    description: 'Two to four replacements the coach approves for one exercise, each with a reason. Use because (equipment, pain, preference, too_hard, too_easy) and, for pain, the body area. Use the ids it returns for swap_exercise.',
    label: 'Finding swaps',
    done: (out) => {
      const n = (out as { options?: unknown[] }).options?.length ?? 0
      return `FOUND ${n} SWAP${n === 1 ? '' : 'S'}`
    },
    kind: 'read',
    async run(ctx, i: z.infer<typeof schemas.swap_options>) {
      const options = await ctx.coach.swapOptions(i.moveId, { ...(i.scope ? { scope: i.scope } : {}), ...(i.because ? { because: i.because } : {}), ...(i.area ? { area: i.area } : {}) })
      return { options: options.map((o) => ({ moveId: o.moveId, name: o.name, reason: o.reason })) }
    },
  },
  draft_session: {
    description: "Propose a workout for today. Without moves, the coach reworks today's planned session (or makes a guided one on a rest day) for the focus and minutes, within the constraints: equipment to leave out, readiness, sore muscles, an area to spare. With moves (ids from the usable list, each with a role), you compose it and the engine sets sets, reps, loads and rest. Give sets, reps or load only if the person typed them; they are used as given. The person taps Apply.",
    label: 'Drafting a session',
    done: 'DRAFTING · ENGINE SETS THE NUMBERS',
    kind: 'propose',
    async run(ctx, i: z.infer<typeof schemas.draft_session>) {
      const moves: DraftMove[] | undefined = i.moves?.map((m) => {
        const user = userNumbers(ctx, m)
        return { moveId: m.moveId, role: m.role, ...(user ? { user } : {}) }
      })
      const constraints = constraintsOf(i)
      return propose(ctx, { kind: 'draft', focus: i.focus, minutes: i.minutes, ...(moves ? { moves } : {}), ...(constraints.length ? { constraints } : {}) })
    },
  },
  swap_exercise: {
    description: "Propose replacing one exercise, for today or for the rest of the block. The new one must be an option swap_options returned for the same because and area.",
    label: 'Finding swaps',
    done: 'CHECKED THE SWAP',
    kind: 'propose',
    async run(ctx, i: z.infer<typeof schemas.swap_exercise>) {
      const options = await ctx.coach.swapOptions(i.moveId, { scope: i.scope, ...(i.because ? { because: i.because } : {}), ...(i.area ? { area: i.area } : {}) })
      if (!options.some((o) => o.moveId === i.toMoveId)) {
        return reject('That is not one of the approved swaps for this exercise. Call swap_options first and pick one of its ids.')
      }
      return propose(ctx, { kind: 'swap', moveId: i.moveId, toMoveId: i.toMoveId, scope: i.scope, ...(i.because ? { because: i.because } : {}), ...(i.area ? { area: i.area } : {}) })
    },
  },
  adjust_week: {
    description: 'Propose exactly one change to the week: days per week, minutes per session, preferred days, moveDay (swap two days), skipDay, deload (an easy week), retypeDay (make a weekday upper, lower, full, push, pull or legs for the rest of the block), or away (a trip: from and to dates YYYY-MM-DD, the equipment there, and dumbbellMaxKg only if the person typed it; runs stay, sessions are rebuilt). Weekdays count from 0 = Monday.',
    label: 'Reworking the week',
    done: 'WORKED OUT THE WEEK',
    kind: 'propose',
    async run(ctx, i: z.infer<typeof schemas.adjust_week>) {
      return propose(ctx, weekRequest(ctx, i))
    },
  },
  set_limit: {
    description: 'Propose going easy on a body area (careful) or keeping load off it (avoid), optionally for a number of weeks (left out, it lasts until the user lifts it).',
    label: 'Adjusting for that',
    done: 'ADJUSTED FOR THAT',
    kind: 'propose',
    async run(ctx, i: z.infer<typeof schemas.set_limit>) {
      return propose(ctx, { kind: 'limit', area: i.area, severity: i.severity, ...(i.weeks ? { weeks: i.weeks } : {}) })
    },
  },
  plan_program: {
    description: 'Propose a program: a different goal, level, equipment, days or minutes; History carries over. Leave out anything that should stay. Also favourites (moves to prefer), avoidMoves (never use) and anchors (a lift with reps and load the person typed, a starting point). With no program yet it makes the first one, and archetype, level, equipment, daysPerWeek and minutesPerSession are all needed.',
    label: 'Drafting a new program',
    done: 'DRAFTED THE PROGRAM',
    kind: 'propose',
    async run(ctx, i: z.infer<typeof schemas.plan_program>) {
      const cur = await ctx.coach.program()
      if (!cur) {
        const missing = (['archetype', 'level', 'equipment', 'daysPerWeek', 'minutesPerSession'] as const).filter((k) => i[k] === undefined || (k === 'equipment' && !i.equipment?.length))
        if (missing.length) return reject(`There is no program yet. Ask the person for: ${missing.join(', ')}.`)
      }
      let goal: Goal | undefined
      if (i.archetype || i.emphasis) {
        const archetype = i.archetype ?? cur?.goal.archetype
        if (!archetype) return reject('There is no program yet. Say which goal to plan for.')
        goal = { archetype, ...(i.emphasis ? { emphasis: i.emphasis } : {}) }
      }
      if (i.level && cur) {
        // a model may bring the level down (more careful), never up: raising it is the user's call in the level retest
        if (LEVELS.indexOf(i.level) > LEVELS.indexOf(cur.assessment.level)) return reject('Only the user can raise their level, in the level retest. Leave the level out.')
      }
      const anchors: Anchor[] | undefined = i.anchors?.map((a) => {
        const unit = a.unit ?? ctx.units
        if (!groundedUserNumber(a.reps, ctx.userTexts)) return reject(NOT_TYPED)
        if (a.load !== undefined && !groundedUserNumber(a.load, ctx.userTexts, unit, ctx.units)) return reject(NOT_TYPED)
        return { moveId: a.moveId, reps: a.reps, ...(a.load !== undefined ? { loadKg: toKg(a.load, unit) } : {}) }
      })
      const assessment: Partial<Assessment> = {
        ...(i.level ? { level: i.level } : {}),
        ...(i.equipment ? { equipment: i.equipment } : {}),
        ...(i.daysPerWeek !== undefined ? { daysPerWeek: i.daysPerWeek as Assessment['daysPerWeek'] } : {}),
        ...(i.minutesPerSession !== undefined ? { minutesPerSession: i.minutesPerSession } : {}),
        ...(i.preferredDays ? { preferredDays: i.preferredDays } : {}),
      }
      if (!goal && !Object.keys(assessment).length && !i.favourites?.length && !i.avoidMoves?.length && !anchors?.length) return reject('Say what the new program should change.')
      return propose(ctx, {
        kind: 'replan',
        ...(goal ? { goal } : {}),
        ...(Object.keys(assessment).length ? { assessment } : {}),
        ...(i.favourites?.length ? { favourites: i.favourites } : {}),
        ...(i.avoidMoves?.length ? { avoidMoves: i.avoidMoves } : {}),
        ...(anchors?.length ? { anchors } : {}),
      })
    },
  },
  remember: {
    description: `Keep something about the person for later chats, or list what is kept. op save: text in the person's own words (at most ${MEMORY_TEXT_MAX} characters), kind (body, food, training, life, correction), endsOn for something temporary (a trip), limitArea for a body note tied to a limit. When the person said "remember" the app saves it at once; otherwise it becomes a card they can keep or dismiss. Never save a one-off remark. op list returns everything kept; use it when the person asks what you know about them.`,
    label: 'Checking what you asked me to keep',
    done: (out) => {
      const o = out as { status?: string; count?: number }
      return o.status === 'listed' ? `READ ${o.count ?? 0} MEMOR${o.count === 1 ? 'Y' : 'IES'}` : o.status === 'saved' ? 'KEPT WHAT YOU SAID' : 'SUGGESTED A MEMORY'
    },
    kind: 'memory',
    async run(ctx, i: z.infer<typeof schemas.remember>) {
      return remember(ctx, i)
    },
  },
  record_checkin: {
    description: 'After a session the person called too hard: record why. cause is bad_day, sleep, stress or ill (the weight stays and a miss does not count), too_heavy (the usual rules stand) or too_light. sessionId and moveId default to today\'s session. It becomes a card with one OK, because it keeps the plan from getting more careful.',
    label: 'Noting why',
    done: 'NOTED WHY',
    kind: 'propose',
    async run(ctx, i: z.infer<typeof schemas.record_checkin>) {
      const sessionId = i.sessionId ?? (await ctx.coach.today()).sessionId
      if (!sessionId) return reject('Say which session.')
      return propose(ctx, { kind: 'checkin', sessionId, ...(i.moveId ? { moveId: i.moveId } : {}), ...(i.readiness !== undefined ? { readiness: i.readiness as 1 | 2 | 3 | 4 | 5 } : {}), cause: i.cause })
    },
  },
}

export const TOOL_NAMES = Object.keys(SPECS) as ToolName[]

export function isToolName(name: string): name is ToolName {
  return Object.prototype.hasOwnProperty.call(SPECS, name)
}

export function toolLabel(name: string): string {
  return isToolName(name) ? SPECS[name].label : 'Working on it'
}

/** The definitions sent with every request: strict JSON schemas derived from the zod schemas. */
export function toolDefs(): ToolDef[] {
  return TOOL_NAMES.map((name) => {
    const schema = z.toJSONSchema(schemas[name]) as Record<string, unknown>
    delete schema.$schema
    return { name, description: SPECS[name].description, input_schema: schema }
  })
}

/** Validate and run one tool call. Never throws: a failure is an is_error result the model can put in a sentence. */
export async function runTool(ctx: ToolContext, name: string, input: unknown): Promise<ToolRun> {
  if (!isToolName(name)) return { content: JSON.stringify({ error: `There is no tool called ${name.slice(0, 40)}.` }), isError: true }
  const parsed = schemas[name].safeParse(input ?? {})
  if (!parsed.success) {
    const why = parsed.error.issues.slice(0, 3).map((x) => `${x.path.join('.') || 'input'}: ${x.message}`).join('; ')
    return { content: JSON.stringify({ error: `Invalid input. ${why}` }), isError: true }
  }
  const spec = SPECS[name]
  const doneLine = (out: unknown): string => (typeof spec.done === 'string' ? spec.done : spec.done(out))
  try {
    const out = await spec.run(ctx, parsed.data as never)
    if (spec.kind === 'propose') {
      const { proposal, result } = out as { proposal: ChangeProposal; result: unknown }
      return { content: fitJson(result), isError: false, proposal, done: doneLine(result) }
    }
    if (spec.kind === 'memory') {
      const { out: memory, result, max } = out as { out: MemoryOut; result: unknown; max?: number }
      return { content: fitJson(result, max), isError: false, memory, done: doneLine(memory) }
    }
    return { content: fitJson(out), isError: false, done: doneLine(out) }
  } catch (e) {
    if (e instanceof Rejected) return { content: JSON.stringify({ rejected: e.message }), isError: true }
    return { content: JSON.stringify({ error: e instanceof Error ? e.message.slice(0, 200) : 'That did not work.' }), isError: true }
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The answers of coach setup as one plain object, and how they map onto the engine's Goal and Assessment
// (docs/COACH.md section 3). Pure: no react-native, no database, so it is tested directly.
import type { Assessment, Benchmark, BodyArea, Equipment, Goal, Level, Program } from '../../coach/types'
import { AREAS, AREA_LABEL, EQUIPMENT_LABEL, EQUIPMENT_PRESETS, WEEKDAY_SHORT, goalHasRuns, goalTitle, levelTitle, type PresetId } from './labels'
import type { StepId } from './flow'

export type LimitLevel = 'careful' | 'avoid'
type Days = Assessment['daysPerWeek']

export interface Benchmarks {
  pushUps?: number
  pullUps?: number
  plankSec?: number
  squatReps?: number
}

export interface SetupDraft {
  archetype: Goal['archetype']
  /** Chips only: 'none' is never in here, an empty list means nothing. */
  equipment: Equipment[]
  daysPerWeek: Days
  minutes: number
  /** 0 = Monday. Empty = let the coach spread the days. */
  preferredDays: number[]
  limits: Partial<Record<BodyArea, LimitLevel>>
  level: Level
  benchmarks: Benchmarks
  /** Blank means "use the default for the level". */
  run: { continuousMin?: number; weeklyMin?: number }
  /** Where the answers came from: your history, the program you have now, or plain defaults. */
  from: 'history' | 'program' | 'defaults'
}

export const DEFAULT_DRAFT: SetupDraft = {
  archetype: 'general', equipment: [], daysPerWeek: 3, minutes: 45, preferredDays: [], limits: {}, level: 'beginner',
  benchmarks: {}, run: {}, from: 'defaults',
}

/** When no running benchmark is given. */
export const RUN_DEFAULTS: Record<Level, { continuousMin: number; weeklyMin: number }> = {
  beginner: { continuousMin: 10, weeklyMin: 30 },
  intermediate: { continuousMin: 20, weeklyMin: 60 },
  advanced: { continuousMin: 30, weeklyMin: 120 },
}

/** The pool ids benchmarks are stored under. They resolve through the engine's own lookup. */
export const BENCHMARK_MOVE = { pushUps: 'push-up', pullUps: 'pull-up', plankSec: 'plank', squatReps: 'bodyweight-squat' } as const

/** The numbers a person typed for a benchmark: digits only, 1 to max, or undefined when blank or nonsense. */
export function parseCount(text: string, max = 500): number | undefined {
  const n = Number.parseInt(text.replace(/[^0-9]/g, ''), 10)
  return Number.isFinite(n) && n >= 1 ? Math.min(max, n) : undefined
}

export function toGoal(d: SetupDraft): Goal {
  return { archetype: d.archetype }
}

/** The run block of an assessment: what was typed, else the default for the level. Only for goals that run. */
export function runFor(archetype: Goal['archetype'], level: Level, typed: SetupDraft['run']): Assessment['run'] | undefined {
  if (!goalHasRuns(archetype)) return undefined
  const def = RUN_DEFAULTS[level]
  const continuousMin = typed.continuousMin ?? def.continuousMin
  return { continuousMin, weeklyMin: Math.max(continuousMin, typed.weeklyMin ?? def.weeklyMin) }
}

export function toBenchmarks(b: Benchmarks, at: number): Benchmark[] {
  const out: Benchmark[] = []
  if (b.pushUps) out.push({ moveId: BENCHMARK_MOVE.pushUps, reps: b.pushUps, at })
  if (b.pullUps) out.push({ moveId: BENCHMARK_MOVE.pullUps, reps: b.pullUps, at })
  if (b.plankSec) out.push({ moveId: BENCHMARK_MOVE.plankSec, holdSec: b.plankSec, at })
  if (b.squatReps) out.push({ moveId: BENCHMARK_MOVE.squatReps, reps: b.squatReps, at })
  return out
}

export function toLimits(l: SetupDraft['limits']): Assessment['limits'] {
  return AREAS.filter((a) => l[a]).map((area) => ({ area, severity: l[area]! }))
}

export function toAssessment(d: SetupDraft, now: number): Assessment {
  const run = runFor(d.archetype, d.level, d.run)
  return {
    level: d.level,
    equipment: [...d.equipment],
    daysPerWeek: d.daysPerWeek,
    ...(d.preferredDays.length ? { preferredDays: [...d.preferredDays].sort((a, b) => a - b) } : {}),
    minutesPerSession: d.minutes,
    limits: toLimits(d.limits),
    benchmarks: toBenchmarks(d.benchmarks, now),
    ...(run ? { run } : {}),
  }
}

/** The setup answers of the program the user has now, so "change" starts from what is true. */
export function draftFromProgram(p: Program): SetupDraft {
  const a = p.assessment
  const byMove = new Map(a.benchmarks.map((b) => [b.moveId, b]))
  const benchmarks: Benchmarks = {}
  const push = byMove.get(BENCHMARK_MOVE.pushUps)?.reps
  const pull = byMove.get(BENCHMARK_MOVE.pullUps)?.reps
  const plank = byMove.get(BENCHMARK_MOVE.plankSec)?.holdSec
  const squat = byMove.get(BENCHMARK_MOVE.squatReps)?.reps
  if (push) benchmarks.pushUps = push
  if (pull) benchmarks.pullUps = pull
  if (plank) benchmarks.plankSec = plank
  if (squat) benchmarks.squatReps = squat
  return {
    archetype: p.goal.archetype,
    equipment: a.equipment.filter((e) => e !== 'none'),
    daysPerWeek: a.daysPerWeek,
    minutes: a.minutesPerSession,
    preferredDays: [...(a.preferredDays ?? [])],
    limits: Object.fromEntries(a.limits.map((l) => [l.area, l.severity])),
    level: a.level,
    benchmarks,
    run: a.run ? { continuousMin: a.run.continuousMin, weeklyMin: a.run.weeklyMin } : {},
    from: 'program',
  }
}

// ---- equipment presets ---------------------------------------------------------------------------------------------

export function presetOf(equipment: readonly Equipment[]): PresetId | null {
  const have = new Set<Equipment>(equipment.filter((e) => e !== 'none'))
  for (const p of EQUIPMENT_PRESETS) {
    if (p.equipment.length === have.size && p.equipment.every((e) => have.has(e))) return p.id
  }
  return null
}

export function applyPreset(id: PresetId): Equipment[] {
  return [...(EQUIPMENT_PRESETS.find((p) => p.id === id)?.equipment ?? [])]
}

export function toggleEquipment(list: readonly Equipment[], e: Equipment): Equipment[] {
  return list.includes(e) ? list.filter((x) => x !== e) : [...list, e]
}

// ---- limits --------------------------------------------------------------------------------------------------------

/** One tap on a body area: none, then careful, then avoid, then none again. */
export function cycleLimit(cur: LimitLevel | undefined): LimitLevel | undefined {
  return cur === undefined ? 'careful' : cur === 'careful' ? 'avoid' : undefined
}

export function setLimit(l: SetupDraft['limits'], area: BodyArea): SetupDraft['limits'] {
  const next = { ...l }
  const v = cycleLimit(l[area])
  if (v) next[area] = v
  else delete next[area]
  return next
}

// ---- level ---------------------------------------------------------------------------------------------------------

/** True when the level step has anything typed in it, so its button says Next instead of Skip. */
export function hasBenchmarkInput(d: SetupDraft): boolean {
  const b = d.benchmarks
  return !!(b.pushUps || b.pullUps || b.plankSec || b.squatReps || d.run.continuousMin || d.run.weeklyMin)
}

// ---- summary -------------------------------------------------------------------------------------------------------

export function equipmentText(equipment: readonly Equipment[]): string {
  const have = equipment.filter((e) => e !== 'none')
  if (!have.length) return 'Nothing'
  const preset = presetOf(have)
  if (preset) return EQUIPMENT_PRESETS.find((p) => p.id === preset)!.label
  const names = have.map((e) => EQUIPMENT_LABEL[e])
  return names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
}

export function timeText(d: Pick<SetupDraft, 'daysPerWeek' | 'minutes' | 'preferredDays'>): string {
  const base = `${d.daysPerWeek} days a week, ${d.minutes} min`
  if (!d.preferredDays.length) return base
  return `${base}, ${[...d.preferredDays].sort((a, b) => a - b).map((i) => WEEKDAY_SHORT[i]).join(' ')}`
}

export function limitsText(l: SetupDraft['limits']): string {
  const parts = AREAS.filter((a) => l[a]).map((a) => `${AREA_LABEL[a]} (${l[a]})`)
  return parts.length ? parts.join(', ') : 'None'
}

export function levelText(d: SetupDraft): string {
  const n = Object.values(d.benchmarks).filter(Boolean).length
  return n ? `${levelTitle(d.level)}, ${n} ${n === 1 ? 'benchmark' : 'benchmarks'}` : levelTitle(d.level)
}

/** The first block is always the same shape: three loading weeks and one easy one. */
export const BLOCK_LINE = 'Your first block: 4 weeks, 3 hard and 1 easy.'

export interface SummaryLine {
  step: Exclude<StepId, 'summary'>
  label: string
  value: string
}

export function summaryLines(d: SetupDraft): SummaryLine[] {
  return [
    { step: 'goal', label: 'Goal', value: goalTitle(d.archetype) },
    { step: 'equipment', label: 'Equipment', value: equipmentText(d.equipment) },
    { step: 'time', label: 'Time', value: timeText(d) },
    { step: 'limits', label: 'Go easy on', value: limitsText(d.limits) },
    { step: 'level', label: 'Level', value: levelText(d) },
  ]
}

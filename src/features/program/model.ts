// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The program view as data: header, four week strips, the current week as rows, and a day's plan
// read-only. Pure: the screen only draws it. Weeks and weekdays are counted as the engine counts them, in local calendar
// weeks from the Monday the program started on (0 = Monday).
import { POOL, POOL_BY_ID } from '../../coach'
import { programWeekOf, DAY_MS, type UtcOffset } from '../../coach/engine'
import type { DayPlan, PlannedExercise, Program, RunPlan, WeekPlan } from '../../coach/types'
import { GOALS, WEEKDAY_SHORT, goalTitle } from '../coach-setup/labels'
import {
  intervalsText, loadText, paceText, reserveText, restText, runKindText, runMinutes, setsText, type DistanceUnit, type WeightUnit,
} from './format'

export type { UtcOffset }
export type EggKind = 'planned' | 'now' | 'done'

const offsetFn = (o: UtcOffset): ((t: number) => number) => (typeof o === 'function' ? o : () => o)
const localDay = (t: number, o: UtcOffset): number => Math.floor((t + offsetFn(o)(t) * 60_000) / DAY_MS)

/** 0 = Monday, in the user's local time. */
export const weekdayOf = (t: number, o: UtcOffset): number => (localDay(t, o) + 3) % 7

export const NEXT_BLOCK_LINE = 'Next block is planned at the end of week 4.'

export interface StripDay {
  label: string
  /** 'rest' is drawn blank. */
  state: EggKind | 'rest'
  /** A run shows in runr's accent. */
  run: boolean
  today: boolean
}

export interface StripView {
  /** 0..3 inside the block. */
  week: number
  title: string
  kind: WeekPlan['kind']
  current: boolean
  days: StripDay[]
}

export interface DayRow {
  weekday: number
  weekdayShort: string
  type: DayPlan['type']
  title: string
  minutes: number | null
  /** The engine's one sentence for the day. */
  why: string | null
  done: boolean
  today: boolean
  day: DayPlan
}

export interface ProgramView {
  goal: string
  goalSub: string
  heading: string
  weekKind: WeekPlan['kind']
  /** "Easy week" in the deload week, else null. */
  weekKindLabel: string | null
  blockNumber: number
  weekNumber: number
  strips: StripView[]
  rows: DayRow[]
  nextBlockLine: string
}

export interface ProgramInputs {
  now: number
  offset: UtcOffset
  /** Start times of finished coach sessions. */
  sessionAts: number[]
  /** Times of runs the user reported. */
  runAts: number[]
}

const REST_DAY = (weekday: number): DayPlan => ({ weekday, type: 'rest', lowerBodyLoad: 'none' })

/** The seven days of a week, in order, with rest filled in for any weekday the plan leaves out. */
function sevenDays(w: WeekPlan | undefined): DayPlan[] {
  return Array.from({ length: 7 }, (_, i) => w?.days.find((d) => d.weekday === i) ?? REST_DAY(i))
}

function leadName(plan: DayPlan['session']): string | null {
  const it = plan?.items.find((i) => i.role === 'skill' || i.role === 'main') ?? plan?.items.find((i) => i.role !== 'warmup')
  return it ? (POOL_BY_ID.get(it.moveId)?.name ?? null) : null
}

export function dayTitle(d: DayPlan): string {
  switch (d.type) {
    case 'strength': {
      const n = leadName(d.session)
      return n ? `${n} day` : d.session?.label ?? 'Strength'
    }
    case 'run':
      return d.run ? `${runKindText(d.run)} ${runMinutes(d.run)} min` : 'Run'
    case 'recovery':
      return 'Mobility'
    case 'rest':
      return 'Rest'
  }
}

export function dayMinutes(d: DayPlan): number | null {
  if (d.type === 'run' && d.run) return runMinutes(d.run)
  if (d.session) return Math.round(d.session.estMin)
  return null
}

export function buildProgramView(p: Program, o: ProgramInputs): ProgramView {
  const w = programWeekOf(p.startedAt, o.now, o.offset)
  const blockIdx = Math.min(Math.floor(w / 4), p.blocks.length - 1)
  const block = p.blocks[blockIdx]!
  const inBlock = w % 4
  const today = weekdayOf(o.now, o.offset)

  // Which (week, weekday) pairs have something done on them.
  const done = new Set<string>()
  for (const t of [...o.sessionAts, ...o.runAts]) done.add(`${programWeekOf(p.startedAt, t, o.offset)}:${weekdayOf(t, o.offset)}`)

  const strips: StripView[] = [0, 1, 2, 3].map((i) => {
    const wk = block.weeks[i]
    const abs = blockIdx * 4 + i
    return {
      week: i,
      title: `Week ${i + 1}`,
      kind: wk?.kind ?? 'loading',
      current: i === inBlock,
      days: sevenDays(wk).map((d) => {
        const isDone = done.has(`${abs}:${d.weekday}`)
        const isToday = abs === w && d.weekday === today
        const rest = d.type === 'rest'
        return {
          label: WEEKDAY_SHORT[d.weekday]![0]!,
          state: isDone ? 'done' : isToday ? 'now' : rest ? 'rest' : 'planned',
          run: d.type === 'run',
          today: isToday,
        }
      }),
    }
  })

  const week = block.weeks[inBlock]
  const rows: DayRow[] = sevenDays(week).map((d) => ({
    weekday: d.weekday,
    weekdayShort: WEEKDAY_SHORT[d.weekday]!,
    type: d.type,
    title: dayTitle(d),
    minutes: dayMinutes(d),
    why: d.explanation?.text ?? null,
    done: done.has(`${w}:${d.weekday}`),
    today: d.weekday === today,
    day: d,
  }))

  const kind = week?.kind ?? 'loading'
  return {
    goal: goalTitle(p.goal.archetype),
    goalSub: GOALS.find((g) => g.value === p.goal.archetype)?.sub ?? '',
    heading: `Block ${blockIdx + 1} · Week ${inBlock + 1} of 4`,
    weekKind: kind,
    weekKindLabel: kind === 'deload' ? 'Easy week' : null,
    blockNumber: blockIdx + 1,
    weekNumber: inBlock + 1,
    strips,
    rows,
    nextBlockLine: NEXT_BLOCK_LINE,
  }
}

/** The line Plans and You show for a program: "Hybrid · Week 2 of 4". */
export function programHeadline(p: Program, now: number, offset: UtcOffset): string {
  const w = programWeekOf(p.startedAt, now, offset)
  return `${goalTitle(p.goal.archetype)} · Week ${(w % 4) + 1} of 4`
}

// ---- a day, read-only ------------------------------------------------------------------------------------------------

const catalogCount = new Map<string, number>()
for (const m of POOL) if (m.catalogId) catalogCount.set(m.catalogId, (catalogCount.get(m.catalogId) ?? 0) + 1)

/** The data-layer exercise id a planned move is logged under, so its row can open the exercise detail. */
export function exerciseIdOf(it: Pick<PlannedExercise, 'moveId' | 'catalogId' | 'ladder'>): string {
  if (it.catalogId && catalogCount.get(it.catalogId) === 1) return it.catalogId
  return it.ladder ? `step:${it.ladder.stepKey}` : it.moveId
}

export interface ItemRow {
  moveId: string
  exerciseId: string
  name: string
  /** "3 × 6-8". */
  setsLine: string
  /** Weight, reserve and rest in one quiet line: "Pick a weight · 2 in reserve · Rest 90 s". */
  detailLine: string
  cue: string | null
}

export interface RunDetail {
  kind: string
  minutes: number
  zone: string
  pace: string | null
  intervals: string | null
}

export interface DayDetail {
  title: string
  weekday: string
  minutes: number | null
  why: string | null
  items: ItemRow[]
  run: RunDetail | null
}

export function dayDetail(d: DayPlan, units: { weight: WeightUnit; distance: DistanceUnit }): DayDetail {
  const items: ItemRow[] = (d.session?.items ?? [])
    .filter((it) => it.role !== 'warmup')
    .map((it) => ({
      moveId: it.moveId,
      exerciseId: exerciseIdOf(it),
      name: POOL_BY_ID.get(it.moveId)?.name ?? it.moveId,
      setsLine: setsText(it),
      detailLine: [loadText(it.loadKg, units.weight), reserveText(it.rir), `Rest ${restText(it.restSec)}`].filter(Boolean).join(' · '),
      cue: it.cue ?? null,
    }))
  const r: RunPlan | undefined = d.run
  return {
    title: dayTitle(d),
    weekday: WEEKDAY_SHORT[d.weekday] ?? '',
    minutes: dayMinutes(d),
    why: d.explanation?.text ?? null,
    items,
    run: r
      ? {
          kind: runKindText(r),
          minutes: runMinutes(r),
          zone: `Zone ${r.zone}`,
          pace: r.paceSecPerKm && !r.modality ? paceText(r.paceSecPerKm, units.distance) : null,
          intervals: r.intervals ? intervalsText(r.intervals) : null,
        }
      : null,
  }
}

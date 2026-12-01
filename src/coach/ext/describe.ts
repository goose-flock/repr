// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Plain words for days, plans and programs. Pure; used by the engine's sentences and by the screens.
import type { BodyArea, DayPlan, Equipment, MuscleGroup, Pattern, PlannedExercise, PoolMove, Program, RunPlan, SessionPlan, WeekPlan } from '../types'
import { estimateMinutes } from '../generate/time'
import { POOL_BY_ID } from '../pool'
import {
  DAY_MS, offsetFn, programWeekOf, weekStartAt, weekStartOf, weekdayOf, type UtcOffset,
} from '../engine'

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const
export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

const EQUIPMENT_WORDS: Record<Equipment, string> = {
  none: 'bodyweight', pullup_bar: 'pull-up bar', rings: 'rings', dip_bars: 'dip bars', bench: 'bench', box: 'box', bands: 'bands',
  jump_rope: 'jump rope', dumbbells: 'dumbbells', kettlebell: 'kettlebell', barbell: 'barbell', rack: 'rack', cable: 'cable machine',
  machines: 'machines', treadmill: 'treadmill', bike: 'bike', rower: 'rower',
}
export const equipmentWord = (e: Equipment): string => EQUIPMENT_WORDS[e] ?? e
export function equipmentWords(es: readonly Equipment[]): string {
  const w = es.map(equipmentWord)
  return w.length <= 1 ? w.join('') : `${w.slice(0, -1).join(', ')} or ${w[w.length - 1]}`
}

export const areaWord = (a: BodyArea): string => a.replace('_', ' ')

const PATTERN_WORDS: Record<Pattern, string> = {
  squat: 'squat', hinge: 'hinge', lunge: 'lunge', h_push: 'push', v_push: 'overhead push', h_pull: 'row', v_pull: 'pull',
  core: 'core move', carry: 'carry', jump: 'jump', conditioning: 'conditioning move', mobility: 'mobility move',
}
export const patternWord = (p: Pattern): string => PATTERN_WORDS[p]

const LOWER: Pattern[] = ['squat', 'hinge', 'lunge', 'jump']
const PUSH: Pattern[] = ['h_push', 'v_push']
const PULL: Pattern[] = ['h_pull', 'v_pull']

const joinWords = (w: string[]): string => (w.length <= 1 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`)

/** "pulling and legs": what a day trains, from its work items (warm-ups and conditioning do not count). */
export function focusOf(items: readonly PlannedExercise[], pool: ReadonlyMap<string, PoolMove> = POOL_BY_ID): string {
  const has = { push: false, pull: false, lower: false, core: false }
  for (const it of items) {
    if (it.role === 'warmup') continue
    const p = pool.get(it.moveId)?.pattern
    if (!p) continue
    if (PUSH.includes(p)) has.push = true
    else if (PULL.includes(p)) has.pull = true
    else if (LOWER.includes(p)) has.lower = true
    else if (p === 'core') has.core = true
  }
  const out: string[] = []
  if (has.push) out.push('pushing')
  if (has.pull) out.push('pulling')
  if (has.lower) out.push('legs')
  if (!out.length && has.core) out.push('core')
  return joinWords(out) || 'full body'
}

export const RUN_NAMES: Record<RunPlan['kind'], string> = {
  easy: 'Easy run', long: 'Long run', tempo: 'Tempo run', intervals: 'Intervals', recovery: 'Recovery run', run_walk: 'Run-walk',
}
const MODALITY_NAMES = { bike: 'Bike', rower: 'Row', walk: 'Walk' } as const

export const runName = (r: RunPlan): string => (r.modality ? MODALITY_NAMES[r.modality] : RUN_NAMES[r.kind])
export const runMinutes = (r: RunPlan): number => Math.round(r.durationSec / 60)

/** The one line a day is called by: the lead lift, or "Easy run 22 min". */
export function dayTitle(d: DayPlan, pool: ReadonlyMap<string, PoolMove> = POOL_BY_ID): string {
  if (d.type === 'rest') return 'Rest'
  if (d.run && !d.session) return `${runName(d.run)} ${runMinutes(d.run)} min`
  if (d.session) {
    // One name for a day everywhere (program, Today, slab, Finish, History): the lead lift. The label is only the fallback.
    const lead = d.session.items.find((i) => i.role === 'skill' || i.role === 'main') ?? d.session.items.find((i) => i.role !== 'warmup')
    const name = lead ? pool.get(lead.moveId)?.name : undefined
    return name ? `${name} day` : d.session.label ?? (d.type === 'recovery' ? 'Recovery' : 'Workout')
  }
  return d.type === 'recovery' ? 'Recovery' : 'Rest'
}

export function dayMinutes(d: DayPlan): number | undefined {
  if (d.session) return d.session.estMin || estimateMinutes(d.session)
  if (d.run) return runMinutes(d.run)
  return undefined
}

export const muscleWord = (g: MuscleGroup): string => g

/** Weeks and days of a program, as the engine counts them. */
export function weekPosition(program: Program, now: number, offset: UtcOffset): { abs: number; blockIndex: number; weekIndex: 0 | 1 | 2 | 3; week: WeekPlan | undefined; weekday: number; start: number } {
  const off = offsetFn(offset)
  const abs = programWeekOf(program.startedAt, now, offset)
  const blockIndex = Math.min(Math.floor(abs / 4), program.blocks.length - 1)
  const weekIdx = (abs % 4) as 0 | 1 | 2 | 3
  const origin = weekStartOf(program.startedAt, off)
  return {
    abs, blockIndex, weekIndex: weekIdx, week: program.blocks[blockIndex]?.weeks[weekIdx], weekday: weekdayOf(now, off),
    start: weekStartAt(origin, abs, off),
  }
}

/** Local weekday number 0..6 (Monday = 0) for a time. */
export const weekdayAt = (t: number, offset: UtcOffset): number => weekdayOf(t, offsetFn(offset))

/** The next day after `weekday` that has something planned, searching this week then the next (when it exists). */
export function nextPlanned(program: Program, abs: number, weekday: number): { day: DayPlan; weekday: number; daysAhead: number } | undefined {
  for (let w = abs; w <= abs + 1; w++) {
    const week = program.blocks[Math.floor(w / 4)]?.weeks[w % 4]
    if (!week) continue
    for (const d of [...week.days].sort((a, b) => a.weekday - b.weekday)) {
      const ahead = (w - abs) * 7 + d.weekday - weekday
      if (ahead > 0 && (d.session || d.run) && d.type !== 'rest') return { day: d, weekday: d.weekday, daysAhead: ahead }
    }
  }
  return undefined
}

/** The days of a program week as short lines: "Mon · Ring dip day · 45 min". */
export function weekLines(week: WeekPlan | undefined, pool: ReadonlyMap<string, PoolMove> = POOL_BY_ID): string[] {
  if (!week) return []
  return [...week.days].sort((a, b) => a.weekday - b.weekday).filter((d) => d.type !== 'rest' && (d.session || d.run)).map((d) => {
    const m = dayMinutes(d)
    return `${WEEKDAY_SHORT[d.weekday]} · ${dayTitle(d, pool)}${d.session && m ? ` · ${m} min` : ''}`
  })
}

export const sessionTitle = (plan: SessionPlan, pool: ReadonlyMap<string, PoolMove> = POOL_BY_ID): string =>
  dayTitle({ weekday: 0, type: 'strength', lowerBodyLoad: 'none', session: plan }, pool)

export const DAY = DAY_MS

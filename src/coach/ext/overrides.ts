// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Overrides: what the user (or the chat) changed on top of the generated program, kept on the program record as
// `overrides`. The record's `v` stays 1: old builds ignore the field. The program the engine
// reads is `applyOverrides(raw, overrides, now)`, a pure function, so an override can be removed (undo) and nothing
// the engine derived is ever stale. Nothing here can carry sets, reps or loads of its own: a swapped-in move is built
// by the same builder the generator uses.
import type { Ladder } from '../../data/catalog/types'
import type {
  Assessment, BodyArea, CoachState, DayPlan, Equipment, Level, PlannedExercise, PoolMove, Program, WeekPlan,
} from '../types'
import type { RetypeFocus } from '../m2'
import { buildExercise, type WeekIdx } from '../generate/exercise'
import { isCareful, makeEnv } from '../generate/select'
import { applyCarefulExclusions } from './careful'
import { awayDay, type AwayDay } from './away'
import { deloadSession } from './rebuild'
import { retypedDay } from './retype'

const DAY_MS = 86_400_000

export type Override =
  | { id: string; at: number; kind: 'swap'; blockIndex: number; fromWeek: number; moveId: string; toMoveId: string }
  | { id: string; at: number; kind: 'move_day'; week: number; from: number; to: number }
  | { id: string; at: number; kind: 'skip_day'; week: number; weekday: number }
  | { id: string; at: number; kind: 'limit'; area: BodyArea; severity: 'avoid' | 'careful' | 'clear'; until?: number }
  | { id: string; at: number; kind: 'deload'; week: number }
  /** from absolute week `fromWeek` to the end of its block, `weekday` is a `focus` day; `trade` is the neighbour that takes the day's old type. */
  | { id: string; at: number; kind: 'retype'; blockIndex: number; fromWeek: number; weekday: number; focus: RetypeFocus; trade?: { weekday: number; focus: RetypeFocus } }
  /** the strength sessions of the days in `days` (dates `from` to `to`, YYYY-MM-DD) are rebuilt for `equipment`. */
  | { id: string; at: number; kind: 'away'; from: string; to: string; equipment: Equipment[]; dumbbellMaxKg?: number; days: AwayDay[] }

/** An override before it gets its id and time. */
export type NewOverride = Override extends infer O ? (O extends Override ? Omit<O, 'id' | 'at'> : never) : never

export interface OverrideEnv {
  pool: readonly PoolMove[]
  ladders: readonly Ladder[]
}

const WEEKS_PER_BLOCK = 4

/** A fresh prescription for `to`, shaped like the item it replaces: same role, sets, effort and rest. */
export function buildReplacement(
  to: PoolMove, like: PlannedExercise, program: Program, env: OverrideEnv, o: { level?: Level; week?: WeekIdx; state?: Pick<CoachState, 'moves'> } = {},
): PlannedExercise {
  const a = program.assessment
  const gen = makeEnv(a, env.ladders)
  const level = o.level ?? program.blocks[program.blocks.length - 1]?.levelAtStart ?? a.level
  const ms = o.state?.moves[to.id]
  const built = buildExercise(to, {
    archetype: program.goal.archetype, level, role: like.role, careful: isCareful(to, gen), week: o.week ?? 0, sets: like.sets,
    assessment: a, pool: env.pool, history: [], ...(ms ? { moveState: { ...ms, reps: undefined } as never } : {}),
  })
  const out: PlannedExercise = { ...built, sets: Math.min(like.sets, to.maxSets ?? like.sets), rir: like.rir, restSec: built.restSec }
  if (like.group) out.group = like.group
  if (like.deload) out.deload = true
  return out
}

const mapWeek = (p: Program, absWeek: number, f: (w: WeekPlan) => WeekPlan): Program => {
  const bi = Math.floor(absWeek / WEEKS_PER_BLOCK)
  const wi = absWeek % WEEKS_PER_BLOCK
  const block = p.blocks[bi]
  if (!block?.weeks[wi]) return p
  const weeks = block.weeks.map((w, i) => (i === wi ? f(w) : w)) as typeof block.weeks
  return { ...p, blocks: p.blocks.map((b, i) => (i === bi ? { ...b, weeks } : b)) }
}

function deloadWeek(w: WeekPlan): WeekPlan {
  if (w.kind === 'deload') return w
  const days: DayPlan[] = w.days.map((d) => {
    if (d.session) return { ...d, session: deloadSession(d.session) }
    if (d.run) return { ...d, run: { ...d.run, durationSec: Math.max(600, Math.round((d.run.durationSec * 0.7) / 60) * 60) } }
    return d
  })
  return { ...w, kind: 'deload', days }
}

/** Limits as the overrides leave them at `now`, newest last. 'clear' removes the area; an ended limit is gone. */
export function limitsAt(base: Assessment['limits'], overrides: readonly Override[], now: number): Assessment['limits'] {
  const out = new Map(base.map((l) => [l.area, l]))
  for (const o of [...overrides].sort((a, b) => a.at - b.at)) {
    if (o.kind !== 'limit') continue
    if (o.until !== undefined && o.until <= now) continue
    if (o.severity === 'clear') out.delete(o.area)
    else out.set(o.area, { area: o.area, severity: o.severity })
  }
  return [...out.values()]
}

/** Exclusions the state should carry for an 'avoid' limit that came from an override (the engine swaps or drops those moves). */
export function overrideExclusions(overrides: readonly Override[], now: number): { area: BodyArea; until?: number }[] {
  const active = limitsAt([], overrides, now)
  return active.filter((l) => l.severity === 'avoid').map((l) => {
    const o = [...overrides].reverse().find((x) => x.kind === 'limit' && x.area === l.area)
    return { area: l.area, ...(o && o.kind === 'limit' && o.until !== undefined ? { until: o.until } : {}) }
  })
}

/** The program as the user has shaped it. Returns the same object when there is nothing to apply. */
export function applyOverrides(raw: Program, overrides: readonly Override[] | undefined, now: number, env: OverrideEnv): Program {
  if (!overrides?.length) return applyCarefulExclusions(raw, env, buildReplacement)
  let p = raw
  const sorted = [...overrides].sort((a, b) => a.at - b.at)
  // the limits as they stand once every limit override is in: days rebuilt below are built for them
  const effective: Assessment = { ...raw.assessment, limits: limitsAt(raw.assessment.limits, overrides, now) }
  for (const o of sorted) {
    switch (o.kind) {
      case 'deload':
        p = mapWeek(p, o.week, deloadWeek)
        break
      case 'skip_day':
        p = mapWeek(p, o.week, (w) => ({
          ...w, days: w.days.map((d) => (d.weekday === o.weekday ? { weekday: d.weekday, type: 'rest', lowerBodyLoad: 'none' } as DayPlan : d)),
        }))
        break
      case 'move_day':
        p = mapWeek(p, o.week, (w) => ({
          ...w,
          days: w.days
            .map((d) => (d.weekday === o.from ? { ...d, weekday: o.to } : d.weekday === o.to ? { ...d, weekday: o.from } : d))
            .sort((a, b) => a.weekday - b.weekday),
        }))
        break
      case 'swap': {
        const to = env.pool.find((m) => m.id === o.toMoveId)
        const block = p.blocks[o.blockIndex]
        if (!to || !block) break
        const swapItem = (it: PlannedExercise, wi: number): PlannedExercise =>
          it.moveId !== o.moveId ? it
            : it.role === 'warmup' ? { ...it, moveId: to.id, ...(to.catalogId ? { catalogId: to.catalogId } : {}) }
              : buildReplacement(to, it, p, env, { week: wi as WeekIdx })
        const weeks = block.weeks.map((w, wi) => {
          if (o.blockIndex * WEEKS_PER_BLOCK + wi < o.fromWeek) return w
          return {
            ...w,
            days: w.days.map((d) => (d.session ? { ...d, session: { ...d.session, items: d.session.items.map((it) => swapItem(it, wi)) } } : d)),
          }
        }) as typeof block.weeks
        const slots = block.slots.map((s) => (s.moveId === o.moveId ? { ...s, moveId: to.id } : s))
        p = { ...p, blocks: p.blocks.map((b, i) => (i === o.blockIndex ? { ...b, weeks, slots } : b)) }
        break
      }
      case 'retype': {
        const targets = [{ weekday: o.weekday, focus: o.focus }, ...(o.trade ? [o.trade] : [])]
        const block = p.blocks[o.blockIndex]
        if (!block) break
        const weeks = block.weeks.map((w, wi) => {
          const abs = o.blockIndex * WEEKS_PER_BLOCK + wi
          if (abs < o.fromWeek) return w
          const days = w.days.map((d) => {
            const t = targets.find((x) => x.weekday === d.weekday)
            return t && d.session ? retypedDay(raw, d, t.focus, wi as WeekIdx, abs, effective, env) : d
          })
          return { ...w, days }
        }) as typeof block.weeks
        p = { ...p, blocks: p.blocks.map((b, i) => (i === o.blockIndex ? { ...b, weeks } : b)) }
        break
      }
      case 'away':
        for (const a of o.days) {
          p = mapWeek(p, a.week, (w) => ({
            ...w, days: w.days.map((d) => (d.weekday === a.weekday && d.session ? awayDay(raw, d, o, (a.week % WEEKS_PER_BLOCK) as WeekIdx, a.week, effective, env) : d)),
          }))
        }
        break
      case 'limit':
        break
    }
  }
  const limits = limitsAt(raw.assessment.limits, overrides, now)
  if (JSON.stringify(limits) !== JSON.stringify(raw.assessment.limits)) p = { ...p, assessment: { ...p.assessment, limits } }
  return applyCarefulExclusions(p, env, buildReplacement)
}

export const endOfLocalDay = (t: number, offsetMin: number): number => (Math.floor((t + offsetMin * 60_000) / DAY_MS) + 1) * DAY_MS - offsetMin * 60_000

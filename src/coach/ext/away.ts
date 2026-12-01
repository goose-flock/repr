// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// "I'm travelling next week, hotel gym". An override with a date window: the strength
// sessions inside it are rebuilt from the pool for the equipment the person names, dumbbell loads are capped at what the
// hotel has, runs stay as they are, and the usual program is back the day after the window. The window is stored as the
// (week, weekday) pairs it covers, so applying the override needs no clock and no time zone.
import type { Assessment, Equipment, PlannedExercise, PoolMove, Program } from '../types'
import type { WeekIdx } from '../generate/exercise'
import type { UtcOffset } from '../engine'
import { explain } from '../generate/text'
import { equipmentWords, weekPosition } from './describe'
import { dateWords } from './preview'
import { rebuildSession } from './rebuild'
import type { Override, OverrideEnv } from './overrides'

export type AwayOverride = Extract<Override, { kind: 'away' }>
export interface AwayDay { week: number; weekday: number }

/** Noon of a local calendar day as an instant, so the weekday and the program week read right across a daylight-saving change. */
function noonOf(ymd: string, offset: UtcOffset): number {
  const [y, m, d] = ymd.split('-').map(Number)
  const utc = Date.UTC(y!, m! - 1, d!, 12)
  return utc - (typeof offset === 'function' ? offset(utc) : offset) * 60_000
}

/** The (program week, weekday) of every day from `from` to `to` (inclusive, YYYY-MM-DD). */
export function awayDays(program: Program, from: string, to: string, offset: UtcOffset): AwayDay[] {
  const out: AwayDay[] = []
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86_400_000) {
    const ymd = new Date(t).toISOString().slice(0, 10)
    const pos = weekPosition(program, noonOf(ymd, offset), offset)
    out.push({ week: pos.abs, weekday: pos.weekday })
  }
  return out
}

/** Hotel dumbbells top out: no dumbbell exercise is planned above `maxKg`. */
export function capDumbbells(items: readonly PlannedExercise[], maxKg: number, pool: ReadonlyMap<string, PoolMove>): PlannedExercise[] {
  return items.map((it) => {
    const dumb = pool.get(it.moveId)?.equipment.includes('dumbbells')
    return dumb && typeof it.loadKg === 'number' && it.loadKg > maxKg ? { ...it, loadKg: maxKg } : it
  })
}

/** The away window that holds this local day, if any. */
export const activeAway = (overrides: readonly Override[] | undefined, ymd: string): AwayOverride | undefined =>
  [...(overrides ?? [])].reverse().find((o): o is AwayOverride => o.kind === 'away' && o.from <= ymd && ymd <= o.to)

/** Every equipment value the away window leaves out (what `without` means for the day-level passes). */
export function missingEquipment(all: readonly Equipment[], have: readonly Equipment[]): Equipment[] {
  return all.filter((e) => e !== 'none' && !have.includes(e))
}

export function awayDay(
  p: Program, d: Program['blocks'][number]['weeks'][number]['days'][number], o: AwayOverride, wi: WeekIdx, abs: number, assessment: Assessment, env: OverrideEnv,
): typeof d {
  if (!d.session) return d
  const byId = new Map(env.pool.map((m) => [m.id, m]))
  const patterns = [...new Set(d.session.items.filter((i) => i.role !== 'warmup').map((i) => byId.get(i.moveId)?.pattern).filter((x): x is NonNullable<typeof x> => !!x))]
  const built = rebuildSession({
    program: p, assessment: { ...assessment, equipment: o.equipment }, env, patterns, wi, id: d.session.id, tag: `away:${o.from}:${d.weekday}`,
    ...(d.session.label ? { label: d.session.label } : {}),
  })
  const items = o.dumbbellMaxKg ? capDumbbells(built.items, o.dumbbellMaxKg, byId) : built.items
  return {
    ...d, session: { ...built, items },
    explanation: explain('away', { until: dateWords(o.to), equipment: equipmentWords(o.equipment.filter((e) => e !== 'none')) || 'what you have' }),
  }
}

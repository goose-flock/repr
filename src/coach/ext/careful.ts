// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The careful-limit exclusions at read time. A program generated before the rule existed still holds
// overhead presses in the weeks of a careful shoulder. `applyCarefulExclusions` runs on the program the engine reads (after
// the overrides): each excluded move takes the nearest allowed pattern, a chest-height push as an accessory, or is left out
// when the day already has two of those. Pure; returns the same object when there is nothing to change.
import type { DayPlan, Level, PlannedExercise, PoolMove, Program, Role } from '../types'
import { buildFamilies, makeEnv, pickRung, type Family } from '../generate/select'
import { estimateMinutes } from '../generate/time'
import { carefulAreas, carefulExcludedPatterns } from '../rules/careful'
import type { WeekIdx } from '../generate/exercise'
import type { OverrideEnv } from './overrides'

/** ext/overrides.ts buildReplacement, handed in so the two files do not import each other. */
export type Builder = (
  to: PoolMove, like: PlannedExercise, program: Program, env: OverrideEnv, o?: { level?: Level; week?: WeekIdx },
) => PlannedExercise

const MAX_ACCESSORY_SETS = 3

function fixDay(p: Program, d: DayPlan, wi: WeekIdx, excluded: ReadonlySet<string>, env: OverrideEnv, build: Builder): DayPlan {
  const session = d.session
  if (!session) return d
  const byId = new Map(env.pool.map((m) => [m.id, m]))
  const hit = (it: PlannedExercise): boolean => it.role !== 'warmup' && excluded.has(byId.get(it.moveId)?.pattern ?? '')
  if (!session.items.some(hit)) return d

  const gen = makeEnv(p.assessment, env.ladders)
  let pushes = session.items.filter((it) => it.role !== 'warmup' && byId.get(it.moveId)?.pattern === 'h_push').length
  const used = new Set(session.items.map((it) => it.moveId))
  const families: Family[] = excluded.has('h_push') ? [] : buildFamilies(env.pool, gen, (m) => m.pattern === 'h_push')
  const benchmarked = new Set(p.assessment.benchmarks.map((b) => b.moveId))

  const out: PlannedExercise[] = []
  const gone = new Set<string>()
  for (const it of session.items) {
    if (!hit(it)) { out.push(it); continue }
    gone.add(it.moveId)
    if (it.role === 'skill' || pushes >= 2) continue
    const fam = families.find((f) => !f.moves.some((m) => used.has(m.id)) && f.moves.some((m) => benchmarked.has(m.id) || benchmarked.has(m.ladder?.stepKey ?? '')))
      ?? families.find((f) => !f.moves.some((m) => used.has(m.id)))
    if (!fam) continue
    const to: PoolMove = pickRung(fam, { level: p.assessment.level, role: 'accessory' as Role, repsHi: 12, assessment: p.assessment, pool: env.pool })
    pushes += 1
    used.add(to.id)
    out.push(build(to, { ...it, role: 'accessory', sets: Math.min(it.sets, MAX_ACCESSORY_SETS) }, p, env, { week: wi }))
  }
  // a removed move's warm-up sets go with it
  const items = out.filter((it) => !(it.role === 'warmup' && gone.has(it.moveId)))
  return { ...d, session: { ...session, items, estMin: estimateMinutes({ items }) } }
}

export function applyCarefulExclusions(p: Program, env: OverrideEnv, build: Builder): Program {
  const careful = carefulAreas(p.assessment.limits)
  if (!careful.size) return p
  const excluded: ReadonlySet<string> = carefulExcludedPatterns(careful)
  if (!excluded.size) return p
  const byId = new Map(env.pool.map((m) => [m.id, m]))
  let changed = false
  const blocks = p.blocks.map((b) => {
    const weeks = b.weeks.map((w, wi) => {
      let touched = false
      const days = w.days.map((d) => {
        const nd = fixDay(p, d, wi as WeekIdx, excluded, env, build)
        if (nd !== d) touched = true
        return nd
      })
      return touched ? { ...w, days } : w
    }) as typeof b.weeks
    const slots = b.slots.filter((s) => !excluded.has(byId.get(s.moveId)?.pattern ?? ''))
    const wChanged = weeks.some((w, i) => w !== b.weeks[i])
    if (!wChanged && slots.length === b.slots.length) return b
    changed = true
    return { ...b, weeks, slots }
  })
  return changed ? { ...p, blocks } : p
}

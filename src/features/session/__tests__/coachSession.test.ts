// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { bundledCatalog } from '../../../data/catalog/bundled'
import { loadCatalog } from '../../../data/catalog/loader'
import { seedExercises } from '../../../data/catalog/seed'
import { setup } from '../../../data/__tests__/helpers'
import { createCoachM2 } from '../../../coach/m2'
import type { SessionPlan } from '../../../coach/types'
import { buildPlan } from '../machine'
import { coachMoveId, isLastWorkSet, parseCoachPlan, plannedBlockSpec, plannedItemFor, tankLine, unloggedSets, warmupLine } from '../coachSession'

const MON = Date.UTC(2026, 10, 9, 7)
const plan: SessionPlan = {
  id: 'p', source: 'program', budgetMin: 45, estMin: 40,
  items: [
    { moveId: 'ring-dip', role: 'warmup', sets: 2, reps: [2, 3], rir: 5, restSec: 30 },
    { moveId: 'ring-dip', role: 'main', sets: 3, reps: [6, 8], rir: 2, restSec: 120, cue: 'Rings turned out at the top.' },
    { moveId: 'plank', role: 'accessory', sets: 2, holdSec: 40, rir: 0, restSec: 60 },
  ],
}

describe('what a coached session shows', () => {
  it('reads the plan a session was started from, and nothing else', () => {
    expect(parseCoachPlan(JSON.stringify(plan))?.id).toBe('p')
    expect(parseCoachPlan(undefined)).toBeNull()
    expect(parseCoachPlan('not json')).toBeNull()
    expect(parseCoachPlan('{"id":"x"}')).toBeNull()
  })

  it('finds the planned item of an exercise, by the id it is logged under', () => {
    expect(coachMoveId('ring-dip')).toBe('ring-dip')
    expect(plannedItemFor(plan, 'ring-dip')!.role).toBe('main')
    expect(plannedItemFor(null, 'ring-dip')).toBeUndefined()
    expect(plannedItemFor(plan, 'nope')).toBeUndefined()
  })

  it('shows the plan target in the block header, not the reps the rows were edited to', () => {
    const block = (spec: unknown, kind = 'straight', exerciseId = 'ring-dip') =>
      ({ kind, spec, exercises: [{ exerciseId }] }) as unknown as Parameters<typeof plannedBlockSpec>[0]
    expect(plannedBlockSpec(block({ kind: 'straight', sets: 3, reps: 12 }), plan)).toEqual({ kind: 'straight', sets: 3, reps: '6–8' })
    expect(plannedBlockSpec(block({ kind: 'straight', sets: 3, reps: 5 }), plan)).toEqual({ kind: 'straight', sets: 3, reps: '6–8' })
    // no plan, a hold, an unplanned exercise, or another block type: the block's own spec
    const own = { kind: 'straight', sets: 3, reps: 12 }
    expect(plannedBlockSpec(block(own), null)).toBe(own)
    expect(plannedBlockSpec(block(own, 'straight', 'plank'), plan)).toBe(own)
    expect(plannedBlockSpec(block(own, 'straight', 'nope'), plan)).toBe(own)
    expect(plannedBlockSpec(block(null), plan)).toBeNull()
  })

  it('writes the warm-up line and the tank line', () => {
    expect(warmupLine(plan, 'ring-dip')).toMatch(/^Warm-up: 2 × 2–3 .*ring dip.*, easy$/)
    expect(warmupLine(plan, 'plank')).toBe('')
    expect(warmupLine(null, 'ring-dip')).toBe('')
    expect(tankLine(plan.items[1])).toBe('2 in reserve')
    expect(tankLine(plan.items[2])).toBe('')
    expect(tankLine(undefined)).toBe('')
    // mobility has no reps to leave in the tank
    expect(tankLine({ moveId: 'cat-cow', role: 'accessory', sets: 2, holdSec: 40, rir: 5, restSec: 15 })).toBe('')
    expect(tankLine({ moveId: 'cat-cow', role: 'accessory', sets: 2, reps: [8, 10], rir: 3, restSec: 15 })).toBe('')
  })

  it('knows the moment for the exercise check-in: the last work set, with all of them logged', async () => {
    const { repos } = await setup()
    await seedExercises(repos.exercises, await loadCatalog({ bundled: bundledCatalog }))
    const coach = createCoachM2(repos, { now: () => MON, utcOffsetMin: 0 })
    await coach.plan({ archetype: 'hybrid' }, {
      level: 'intermediate', equipment: ['rings', 'pullup_bar'], daysPerWeek: 3, minutesPerSession: 45, limits: [],
      benchmarks: [{ moveId: 'ring-dip', reps: 8, at: MON }],
    }, { seed: 7 })
    const sid = await coach.startSession(plan)
    let s = (await repos.sessions.get(sid))!
    expect(s.coachPlan).toBeDefined()
    expect(parseCoachPlan(s.coachPlan)!.items).toHaveLength(3)
    const first = s.exercises[0]!
    for (const st of first.sets.slice(0, 2)) await repos.sessions.completeSet(st.id, { reps: 6 })
    s = (await repos.sessions.get(sid))!
    let p = buildPlan(s, { workout: null, defaultRestSec: 90 })
    const slotOf = (setId: string) => p.slots.find((x) => x.setId === setId)!
    expect(isLastWorkSet(p, slotOf(first.sets[1]!.id))).toBe(false)
    expect(unloggedSets(p, first.id)).toBe(1)
    await repos.sessions.completeSet(first.sets[2]!.id, { reps: 6 })
    s = (await repos.sessions.get(sid))!
    p = buildPlan(s, { workout: null, defaultRestSec: 90 })
    expect(isLastWorkSet(p, slotOf(first.sets[2]!.id))).toBe(true)
    expect(unloggedSets(p, first.id)).toBe(0)
    expect(isLastWorkSet(p, null)).toBe(false)
  })
})

describe('canAddLoadWith', () => {
  it('offers added load only to a user with something to load', async () => {
    const { canAddLoadWith } = await import('../coachSession')
    expect(canAddLoadWith(['pullup_bar', 'rings'])).toBe(false)
    expect(canAddLoadWith(['pullup_bar', 'dumbbells'])).toBe(true)
  })
})

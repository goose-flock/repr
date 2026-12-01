// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { bundledCatalog } from '../../data/catalog/bundled'
import { COACH_LADDERS } from '../ladders'
import { POOL } from '../pool'

describe('the coach pool', () => {
  it('has unique ids and links only to catalog exercises that exist', () => {
    expect(new Set(POOL.map((m) => m.id)).size).toBe(POOL.length)
    const ids = new Set((bundledCatalog() as { exercises: { id: string }[] }).exercises.map((e) => e.id))
    for (const m of POOL) if (m.catalogId) expect(ids.has(m.catalogId), `${m.id} -> ${m.catalogId}`).toBe(true)
  })

  it('covers every rung of every coach ladder exactly once, and only rungs that exist', () => {
    for (const l of COACH_LADDERS) {
      for (const s of l.steps) {
        const moves = POOL.filter((m) => m.ladder?.id === l.id && m.ladder.stepKey === s.key)
        expect(moves, `${l.id}/${s.key}`).toHaveLength(1)
      }
    }
    for (const m of POOL) {
      if (m.ladder) expect(COACH_LADDERS.find((l) => l.id === m.ladder!.id)?.steps.some((s) => s.key === m.ladder!.stepKey), m.id).toBe(true)
    }
  })

  it('tags what the engine needs: a pattern, muscles for work moves, a measurement', () => {
    for (const m of POOL) {
      expect(m.name.length, m.id).toBeGreaterThan(2)
      if (m.pattern !== 'mobility') expect(m.primary.length, `${m.id} has no primary muscle`).toBeGreaterThan(0)
      if (m.measure === 'load_reps') expect(m.increment, `${m.id} needs a load step`).toBeGreaterThan(0)
    }
  })

  it('leaves the pull ladder without the inverted row (rows have their own ladder) and the dip ladder without a weighted dip', () => {
    expect(COACH_LADDERS.find((l) => l.id === 'pull-to-muscle-up')!.steps.map((s) => s.key)).not.toContain('inverted-row')
    expect(COACH_LADDERS.find((l) => l.id === 'dip')!.steps.map((s) => s.key)).not.toContain('weighted-dip')
    expect(COACH_LADDERS.find((l) => l.id === 'pull-to-muscle-up')!.steps.map((s) => s.key)).toContain('ring-pull-up')
  })

  it('keeps ballistic skills and the ring pull-up out of the way of a strength progression', () => {
    const pull = COACH_LADDERS.find((l) => l.id === 'pull-to-muscle-up')!.steps.map((s) => s.key)
    expect(pull).not.toContain('kipping-muscle-up')
    expect(POOL.some((m) => m.id === 'kipping-muscle-up')).toBe(false)
    expect(pull.indexOf('ring-pull-up')).toBe(pull.indexOf('pull-up') - 1)       // the same rung, not a harder one
  })

  it('bridges the bodyweight squat and the assisted pistol, and the squat/hinge steps for beginners are small', () => {
    const chain = (ladder: string, pattern: string) => POOL.filter((m) => m.ladder?.id === ladder && m.pattern === pattern && m.equipment.length === 0)
      .map((m) => m.id)
    const squat = COACH_LADDERS.find((l) => l.id === 'squat-to-pistol')!.steps.map((s) => s.key)
    const own = chain('squat-to-pistol', 'squat').sort((a, b) => squat.indexOf(a) - squat.indexOf(b))
    expect(own.slice(0, 5)).toEqual(['sit-squat', 'bodyweight-squat', 'tempo-squat', 'skater-squat', 'assisted-pistol'])
    const hinge = COACH_LADDERS.find((l) => l.id === 'hinge')!.steps.map((s) => s.key)
    expect(hinge.indexOf('slider-leg-curl')).toBe(hinge.indexOf('nordic-negative') - 1)
  })

  it('keeps the Nordic to a few slow reps in one or two sets', () => {
    const n = POOL.find((m) => m.id === 'nordic-negative')!
    expect(n.repCap).toBeLessThanOrEqual(3)
    expect(n.maxSets).toBeLessThanOrEqual(2)
  })

  it('has a pull move that needs no equipment at all', () => {
    expect(POOL.some((m) => (m.pattern === 'h_pull' || m.pattern === 'v_pull') && m.equipment.length === 0)).toBe(true)
  })
})

describe('mobility names and tags', () => {
  it('has sentence-case names with right apostrophes and a tag list for every mobility move', async () => {
    const { POOL_BY_ID } = await import('../pool')
    const mob = [...POOL_BY_ID.values()].filter((m) => m.pattern === 'mobility')
    expect(mob.length).toBeGreaterThanOrEqual(10)
    expect(POOL_BY_ID.get('worlds-greatest-stretch')!.name).toBe("World's greatest stretch")
    expect(POOL_BY_ID.get('cat-cow')!.name).toBe('Cat-cow')
    expect(POOL_BY_ID.get('db-rdl')!.name).toBe('Dumbbell Romanian deadlift')
    for (const m of mob) expect(m.name).not.toMatch(/[A-Z].* [A-Z]/)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { rampFor, warmupRamps } from '../exercise'
import { fitToBudget, type FitEntry } from '../time'
import { createProgram } from '../program'
import type { PlannedExercise, PoolMove, WeekPlan } from '../../types'
import { ATHLETES, LADDERS_X, POOL } from './fixtures'

const byId = new Map(POOL.map((m) => [m.id, m]))
const item = (over: Partial<PlannedExercise>): PlannedExercise => ({ moveId: 'x', role: 'main', sets: 3, reps: [3, 5], rir: 2, restSec: 120, ...over })
const easier = byId.get('negative-hspu') as PoolMove

describe('warm-up ramps', () => {
  it('ramps a loaded lift through lighter weights with falling reps, never reaching the working weight', () => {
    const w = rampFor({ item: item({ moveId: 'bench-press', loadKg: 85, reps: [4, 6] }), pattern: 'h_push' }, 'full')
    expect(w.map((x) => x.loadKg)).toEqual([32.5, 50, 67.5])
    expect(w.map((x) => x.reps![1])).toEqual([8, 5, 3])
    expect(w.every((x) => x.role === 'warmup' && x.sets === 1 && x.rir === 5)).toBe(true)
  })

  it('adds a heavy single from 100 kg and keeps the ramp short for a later lift', () => {
    const full = rampFor({ item: item({ moveId: 'back-squat', loadKg: 115, reps: [3, 5] }), pattern: 'squat' }, 'full')
    expect(full.length).toBe(4)
    expect(full[3]!.reps).toEqual([1, 1])
    const short = rampFor({ item: item({ moveId: 'lat-pulldown', loadKg: 60, reps: [6, 10] }), pattern: 'v_pull' }, 'short')
    expect(short.length).toBe(2)
    expect(Math.max(...short.map((x) => x.loadKg as number))).toBeLessThan(60)
  })

  it('never asks a bodyweight athlete for more reps than the work sets: a rung below or about half', () => {
    const hspu = item({ moveId: 'handstand-push-up', reps: [2, 3] })
    const onEasier = rampFor({ item: hspu, pattern: 'v_push', easier }, 'full')
    expect(onEasier[0]!.moveId).toBe('negative-hspu')
    expect(onEasier[0]!.reps![1]).toBeLessThanOrEqual(3)
    const same = rampFor({ item: hspu, pattern: 'v_push' }, 'full')
    expect(same[0]!.moveId).toBe('handstand-push-up')
    expect(same[0]!.reps![1]).toBeLessThan(3)
    const dips = rampFor({ item: item({ moveId: 'ring-dip', reps: [4, 5] }), pattern: 'h_push' }, 'full')
    expect(dips[0]!.reps![1]).toBeLessThanOrEqual(5)
  })

  it('warms up a hold at half of the working hold', () => {
    const w = rampFor({ item: item({ moveId: 'plank', reps: undefined, holdSec: 40 }), pattern: 'core' }, 'full')
    expect(w[0]!.holdSec).toBe(20)
  })

  it('warms up the first lift fully and each later lift of another pattern briefly, at most three', () => {
    const lifts = [
      { item: item({ role: 'skill' }), pattern: 'v_push' as const },
      { item: item({ role: 'main' }), pattern: 'h_pull' as const },
      { item: item({ role: 'main' }), pattern: 'h_pull' as const },
      { item: item({ role: 'main' }), pattern: 'hinge' as const },
      { item: item({ role: 'main' }), pattern: 'squat' as const },
      { item: item({ role: 'accessory' }), pattern: 'core' as const },
    ]
    const r = warmupRamps(lifts)
    expect([...r.keys()]).toEqual([0, 1, 3])
    expect(r.get(0)!.length).toBeGreaterThanOrEqual(r.get(1)!.length)
  })

  it('goes with its lift when time is cut, and the first lift keeps its own', () => {
    const mk = (role: PlannedExercise['role'], sets: number, id: string): FitEntry => ({ item: item({ role, sets, moveId: id, reps: [8, 12] }), pattern: 'h_push', primary: [], stresses: [], ref: id })
    const entries: FitEntry[] = [
      mk('warmup', 1, 'w1'), mk('main', 3, 'a'), mk('warmup', 1, 'w2'), mk('main', 3, 'b'), mk('accessory', 3, 'c'),
    ]
    entries[0]!.ref = undefined
    entries[2]!.ref = undefined
    const res = fitToBudget(entries, { budgetMin: 14 })
    const ids = res.entries.map((e) => e.item.moveId)
    expect(ids.includes('b')).toBe(ids.includes('w2'))
    expect(ids.slice(0, 2)).toEqual(['w1', 'a'])
  })
})

describe.each(ATHLETES)('warm-ups in the program for $name', (a) => {
  const p = createProgram({ goal: a.goal, assessment: a.assessment, history: [], pool: POOL, ladders: LADDERS_X, seed: 3 })
  const weeks: WeekPlan[] = p.blocks[0]!.weeks
  it('are never harder than the work they come before', () => {
    for (const w of weeks) for (const d of w.days) {
      const items = d.session?.items ?? []
      items.forEach((it, i) => {
        if (it.role !== 'warmup') return
        const lift = items.slice(i + 1).find((x) => x.role !== 'warmup')!
        expect(lift, 'a warm-up with nothing to warm up for').toBeDefined()
        if (typeof it.loadKg === 'number' && typeof lift.loadKg === 'number') expect(it.loadKg).toBeLessThan(lift.loadKg)
        if (it.reps && lift.reps && it.moveId === lift.moveId && it.loadKg === undefined) expect(it.reps[1]).toBeLessThanOrEqual(Math.max(2, lift.reps[1]))
        if (it.reps) expect(it.reps[1]).toBeLessThanOrEqual(8)
      })
    }
  })
  it('come with every lift that has a pattern of its own, the first one first', () => {
    for (const d of weeks[0]!.days) {
      const items = d.session?.items
      if (!items?.some((x) => x.role === 'main' || x.role === 'skill')) continue
      expect(items[0]!.role).toBe('warmup')
    }
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { evaluateSession } from './index'
import { deloadSets } from '../rules/goals'
import { ENV, T0, perf, planned, program, state } from './testkit'

const opts = { env: ENV, now: T0 }

describe('deload weeks and lighter sessions are not judged', () => {
  const p = (x: Partial<ReturnType<typeof planned>> = {}) => planned('ring-dip', { sets: 3, reps: [6, 8], ...x })

  it('a deload session that falls short counts as no miss, so nothing regresses', () => {
    let st = state({ moves: { 'ring-dip': { missStreak: 1 } } })
    for (let k = 0; k < 3; k++) {
      const ev = evaluateSession(program(), st, [perf(p({ deload: true, rir: 4 }), [3, 3, 3])], [], opts)
      expect(ev.adaptations).toEqual([])
      expect(ev.moves['ring-dip']!.missStreak).toBe(1)
      st = state({ moves: { 'ring-dip': ev.moves['ring-dip']! } })
    }
  })

  it('a program session of the fourth week is a deload even without the flag', () => {
    const ev = evaluateSession(program(), state({ moves: { 'ring-dip': { missStreak: 1 } } }), [perf(p(), [3, 3, 3], T0, 'prog-b0-w3-d1')], [], opts)
    expect(ev.adaptations).toEqual([])
    const ev2 = evaluateSession(program(), state({ moves: { 'ring-dip': { missStreak: 1 } } }), [perf(p(), [3, 3, 3], T0, 'prog-b1-w7-d1')], [], opts)
    expect(ev2.adaptations).toEqual([])
  })

  it('a top-of-range deload session does not climb', () => {
    const ev = evaluateSession(program(), state({ moves: { 'ring-dip': { topStreak: 1 } } }), [perf(p({ deload: true, reps: [6, 8] }), [8, 8, 8])], [], opts)
    expect(ev.adaptations).toEqual([])
    expect(ev.moves['ring-dip']!.topStreak).toBe(1)
  })

  it('a miss on a lighter session is not counted, a miss on a normal one is', () => {
    const light = evaluateSession(program(), state({ moves: { 'ring-dip': { missStreak: 1 } } }), [perf(p({ reduced: true, rir: 3 }), [3, 3, 3])], [], opts)
    expect(light.adaptations).toEqual([])
    expect(light.moves['ring-dip']!.missStreak).toBe(1)
    const normal = evaluateSession(program(), state({ moves: { 'ring-dip': { missStreak: 1 } } }), [perf(p(), [3, 3, 3])], [], opts)
    expect(normal.adaptations.length).toBeGreaterThan(0)
  })
})

describe('the planned deload always cuts', () => {
  it('takes at least one set off every move with two or more, at every level', () => {
    for (const level of ['beginner', 'intermediate', 'advanced'] as const) {
      for (const sets of [2, 3, 4, 5]) {
        expect(deloadSets(sets, level), `${level} ${sets}`).toBeLessThan(sets)
        expect(deloadSets(sets, level)).toBeGreaterThanOrEqual(1)
      }
      expect(deloadSets(1, level)).toBe(1)
    }
    expect(deloadSets(2, 'beginner')).toBe(1)
    expect(deloadSets(3, 'beginner')).toBe(2)
  })
})

describe('a low range grows before the move climbs', () => {
  it('two sessions at the top of 2-3 reps make it 3-4, not a harder rung', () => {
    const p = planned('ring-pull-up', { sets: 3, reps: [2, 3], rir: 3 })
    const ev = evaluateSession(program(), state({ moves: { 'ring-pull-up': { topStreak: 1, reps: [2, 3] } } }), [perf(p, [3, 3, 3])], [], opts)
    expect(ev.adaptations).toHaveLength(1)
    expect(ev.adaptations[0]).toMatchObject({ kind: 'reps', moveId: 'ring-pull-up', from: [2, 3], to: [3, 4] })
    expect(ev.adaptations[0]!.explanation.code).toBe('range_up')
  })
  it('from 6 reps up it does climb', () => {
    const p = planned('ring-pull-up', { sets: 3, reps: [4, 6], rir: 3 })
    const ev = evaluateSession(program(), state({ moves: { 'ring-pull-up': { topStreak: 1, reps: [4, 6] } } }), [perf(p, [6, 6, 6])], [], opts)
    expect(ev.adaptations[0]).toMatchObject({ kind: 'ladder', moveId: 'ring-pull-up' })
  })
})

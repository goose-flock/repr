// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { COACH_LADDERS } from '../../ladders'
import { POOL, POOL_BY_ID } from '../../pool'
import type { Assessment } from '../../types'
import { rankSwaps } from '../swap'

const MON = Date.UTC(2026, 10, 9, 7)
const base: Assessment = {
  level: 'intermediate', equipment: ['rings', 'pullup_bar', 'jump_rope'], daysPerWeek: 4, minutesPerSession: 50, limits: [], benchmarks: [{ moveId: 'ring-dip', reps: 8, at: MON }],
}
const env = (equipment = base.equipment) => ({ pool: POOL, ladders: COACH_LADDERS, assessment: { ...base, equipment } })

describe('rankSwaps', () => {
  it('2 to 4 at most, never the move itself, always with a one-sentence reason, and the same twice', () => {
    for (const id of ['ring-dip', 'ring-pull-up', 'bodyweight-squat', 'plank', 'push-up']) {
      const a = rankSwaps(env(), { moveId: id })
      expect(a.length).toBeLessThanOrEqual(4)
      expect(a.every((x) => x.move.id !== id && x.reason.length > 0 && x.reason.length <= 140)).toBe(true)
      expect(new Set(a.map((x) => x.move.id)).size).toBe(a.length)
      expect(rankSwaps(env(), { moveId: id }).map((x) => x.move.id)).toEqual(a.map((x) => x.move.id))
    }
  })

  it('stays inside the pattern and the equipment', () => {
    const out = rankSwaps(env(), { moveId: 'push-up' })
    expect(out.length).toBeGreaterThan(0)
    for (const x of out) {
      expect(x.move.pattern).toBe('h_push')
      for (const e of x.move.equipment) expect(['none', 'rings', 'pullup_bar', 'jump_rope']).toContain(e)
    }
  })

  it('"too hard" prefers the rung below and "too easy" the rung above', () => {
    expect(rankSwaps(env(['rings']), { moveId: 'push-up', because: 'too_hard' })[0]!.move.id).toBe('knee-push-up')
    expect(rankSwaps(env(['rings']), { moveId: 'push-up', because: 'too_easy' })[0]!.move.id).toBe('ring-push-up')
  })

  it('"without" and "exclude" are honoured', () => {
    for (const x of rankSwaps(env(), { moveId: 'ring-dip', because: 'equipment', without: ['rings'] })) expect(x.move.equipment).not.toContain('rings')
    const first = rankSwaps(env(), { moveId: 'push-up' })[0]!.move.id
    expect(rankSwaps(env(), { moveId: 'push-up', exclude: new Set([first]) }).map((x) => x.move.id)).not.toContain(first)
  })

  it('pain drops the moves that load the area', () => {
    const full = rankSwaps(env(['rings', 'pullup_bar', 'dumbbells', 'bench', 'bands', 'box']), { moveId: 'push-up', because: 'pain', area: 'wrist' })
    for (const x of full) expect(POOL_BY_ID.get(x.move.id)!.stresses).not.toContain('wrist')
  })

  it('knows nothing about a move that is not in the pool', () => {
    expect(rankSwaps(env(), { moveId: 'moonwalk' })).toEqual([])
  })
})

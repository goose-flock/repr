// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { createEngine } from '../../engine'
import { COACH_LADDERS } from '../../ladders'
import { POOL, POOL_BY_ID } from '../../pool'
import type { Assessment, DayPlan, Goal, Program } from '../../types'
import { applyOverrides, limitsAt, overrideExclusions, type NewOverride, type Override } from '../overrides'

const MON = Date.UTC(2026, 10, 9, 7)
const goal: Goal = { archetype: 'hybrid' }
const a: Assessment = {
  level: 'intermediate', equipment: ['rings', 'pullup_bar', 'jump_rope'], daysPerWeek: 4, minutesPerSession: 50, limits: [],
  benchmarks: [{ moveId: 'ring-dip', reps: 8, at: MON }, { moveId: 'ring-pull-up', reps: 8, at: MON }],
  run: { continuousMin: 20, weeklyMin: 40, easyPaceSecPerKm: 360 },
}
const env = { pool: POOL, ladders: COACH_LADDERS }
const engine = createEngine({ utcOffsetMin: 0 })
const program: Program = engine.createProgram({ goal, assessment: a, history: [], seed: 7, startedAt: MON })
const ov = (o: NewOverride, at = 1): Override => ({ ...o, id: `o${at}`, at }) as Override
const week = (p: Program, w: number) => p.blocks[Math.floor(w / 4)]!.weeks[w % 4]!
const setsOf = (d: DayPlan) => (d.session?.items ?? []).filter((i) => i.role !== 'warmup').reduce((n, i) => n + i.sets, 0)

describe('applyOverrides', () => {
  it('is the same program when there is nothing to apply', () => {
    expect(applyOverrides(program, undefined, MON, env)).toBe(program)
    expect(applyOverrides(program, [], MON, env)).toBe(program)
  })

  it('never changes the program it is given', () => {
    const before = JSON.stringify(program)
    applyOverrides(program, [ov({ kind: 'deload', week: 0 }), ov({ kind: 'swap', blockIndex: 0, fromWeek: 0, moveId: 'ring-dip', toMoveId: 'push-up' }, 2)], MON, env)
    expect(JSON.stringify(program)).toBe(before)
  })

  it('a forced deload takes sets off the strength days and minutes off the runs, and only that week', () => {
    const p = applyOverrides(program, [ov({ kind: 'deload', week: 1 })], MON, env)
    expect(week(p, 1).kind).toBe('deload')
    expect(week(p, 0).kind).toBe('loading')
    const orig = week(program, 1).days.filter((d) => d.session)
    const now = week(p, 1).days.filter((d) => d.session)
    expect(now.reduce((n, d) => n + setsOf(d), 0)).toBeLessThan(orig.reduce((n, d) => n + setsOf(d), 0))
    for (const d of week(p, 1).days.filter((x) => x.run)) expect(d.run!.durationSec).toBeLessThanOrEqual(week(program, 1).days.find((x) => x.weekday === d.weekday)!.run!.durationSec)
    expect(week(p, 0)).toBe(week(program, 0))
  })

  it('skipping a day makes it a rest day', () => {
    const day = week(program, 0).days.find((d) => d.session)!
    const p = applyOverrides(program, [ov({ kind: 'skip_day', week: 0, weekday: day.weekday })], MON, env)
    expect(week(p, 0).days.find((d) => d.weekday === day.weekday)!.type).toBe('rest')
    expect(week(p, 0).days.filter((d) => d.session)).toHaveLength(week(program, 0).days.filter((d) => d.session).length - 1)
  })

  it('moving a day swaps weekdays with whatever was there, keeps the days sorted, and keeps every day', () => {
    const days = week(program, 0).days
    const from = days.find((d) => d.session)!.weekday
    const to = days.find((d) => d.run && !d.session)!.weekday
    const p = applyOverrides(program, [ov({ kind: 'move_day', week: 0, from, to })], MON, env)
    const out = week(p, 0).days
    expect(out).toHaveLength(days.length)
    expect(out.map((d) => d.weekday)).toEqual([...out.map((d) => d.weekday)].sort((x, y) => x - y))
    expect(new Set(out.map((d) => d.weekday)).size).toBe(out.length)
    expect(out.find((d) => d.weekday === to)!.session).toBeDefined()
    expect(out.find((d) => d.weekday === from)!.run).toBeDefined()
  })

  it('moving there and back is the program it was', () => {
    const days = week(program, 0).days
    const from = days.find((d) => d.session)!.weekday
    const to = days.find((d) => d.run && !d.session)!.weekday
    const p = applyOverrides(program, [ov({ kind: 'move_day', week: 0, from, to }), ov({ kind: 'move_day', week: 0, from: to, to: from }, 2)], MON, env)
    expect(week(p, 0).days).toEqual(week(program, 0).days)
  })

  it('a block swap replaces the move in the weeks from the swap on, in the slots, and builds it like the generator does', () => {
    const lead = week(program, 0).days.find((d) => d.session)!.session!.items.find((i) => i.role === 'main' || i.role === 'skill')!
    const to = 'push-up'
    const p = applyOverrides(program, [ov({ kind: 'swap', blockIndex: 0, fromWeek: 1, moveId: lead.moveId, toMoveId: to })], MON, env)
    const ids = (w: number) => week(p, w).days.flatMap((d) => d.session?.items ?? []).map((i) => i.moveId)
    expect(ids(0)).toContain(lead.moveId)                  // before the swap: untouched
    expect(ids(1)).not.toContain(lead.moveId)
    expect(ids(3)).toContain(to)
    expect(p.blocks[0]!.slots.some((s) => s.moveId === lead.moveId)).toBe(false)
    const built = week(p, 1).days.flatMap((d) => d.session?.items ?? []).find((i) => i.moveId === to && i.role !== 'warmup')!
    expect(built.sets).toBeGreaterThan(0)
    expect(POOL_BY_ID.get(built.moveId)!.measure === 'reps' ? built.reps : built.holdSec).toBeDefined()
  })

  it('limits follow the overrides in order, end when they are over, and clear', () => {
    expect(limitsAt([], [ov({ kind: 'limit', area: 'knee', severity: 'avoid', until: MON + 100 })], MON)).toEqual([{ area: 'knee', severity: 'avoid' }])
    expect(limitsAt([], [ov({ kind: 'limit', area: 'knee', severity: 'avoid', until: MON + 100 })], MON + 100)).toEqual([])
    const base = [{ area: 'wrist' as const, severity: 'careful' as const }]
    expect(limitsAt(base, [ov({ kind: 'limit', area: 'wrist', severity: 'clear' })], MON)).toEqual([])
    expect(limitsAt(base, [ov({ kind: 'limit', area: 'wrist', severity: 'avoid' }, 1), ov({ kind: 'limit', area: 'wrist', severity: 'careful' }, 2)], MON)).toEqual([{ area: 'wrist', severity: 'careful' }])
    expect(overrideExclusions([ov({ kind: 'limit', area: 'knee', severity: 'avoid', until: MON + 100 }), ov({ kind: 'limit', area: 'hip', severity: 'careful' }, 2)], MON))
      .toEqual([{ area: 'knee', until: MON + 100 }])
  })

  it('the program carries the limit so the engine plans around it', () => {
    const p = applyOverrides(program, [ov({ kind: 'limit', area: 'knee', severity: 'careful' })], MON, env)
    expect(p.assessment.limits).toEqual([{ area: 'knee', severity: 'careful' }])
    expect(program.assessment.limits).toEqual([])
  })
})

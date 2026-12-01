// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { createEngine } from '../../../coach'
import type { Assessment, DayPlan, Goal, Program } from '../../../coach/types'
import { buildProgramView, dayDetail, dayTitle, exerciseIdOf, programHeadline, weekdayOf } from '../model'

const DAY = 86_400_000
const MON = Date.UTC(2026, 10, 9, 7)
const goal: Goal = { archetype: 'hybrid' }
const hybrid: Assessment = {
  level: 'intermediate', equipment: ['rings', 'pullup_bar', 'jump_rope'], daysPerWeek: 4, minutesPerSession: 50, limits: [],
  benchmarks: [{ moveId: 'ring-dip', reps: 8, at: MON }, { moveId: 'ring-pull-up', reps: 8, at: MON }],
  run: { continuousMin: 20, weeklyMin: 40, easyPaceSecPerKm: 360 },
}
const program: Program = createEngine().createProgram({ goal, assessment: hybrid, history: [], seed: 7, startedAt: MON })
const inputs = (now: number, sessionAts: number[] = [], runAts: number[] = []) => ({ now, offset: 0, sessionAts, runAts })

describe('program view', () => {
  it('says where you are: goal, block, week', () => {
    const v = buildProgramView(program, inputs(MON + 8 * DAY))
    expect(v.goal).toBe('Hybrid')
    expect(v.heading).toBe('Block 1 · Week 2 of 4')
    expect(v.weekNumber).toBe(2)
    expect(v.weekKind).toBe('loading')
    expect(v.weekKindLabel).toBeNull()
    expect(v.nextBlockLine).toBe('Next block is planned at the end of week 4.')
    expect(programHeadline(program, MON + 8 * DAY, 0)).toBe('Hybrid · Week 2 of 4')
  })

  it('names the easy week', () => {
    const v = buildProgramView(program, inputs(MON + 22 * DAY))
    expect(v.heading).toBe('Block 1 · Week 4 of 4')
    expect(v.weekKind).toBe('deload')
    expect(v.weekKindLabel).toBe('Easy week')
    expect(v.strips[3]!.kind).toBe('deload')
  })

  it('draws four week strips of seven days, with this week marked and runs in runr colour', () => {
    const v = buildProgramView(program, inputs(MON + 8 * DAY))
    expect(v.strips).toHaveLength(4)
    expect(v.strips.map((s) => s.current)).toEqual([false, true, false, false])
    for (const s of v.strips) {
      expect(s.days).toHaveLength(7)
      expect(s.days.map((d) => d.label).join('')).toBe('MTWTFSS')
    }
    const runs = v.strips[1]!.days.filter((d) => d.run)
    expect(runs).toHaveLength(2)
    // 4 days a week: three days are rest, drawn blank.
    expect(v.strips[1]!.days.filter((d) => d.state === 'rest')).toHaveLength(3)
  })

  it('rings today, in this week only', () => {
    const v = buildProgramView(program, inputs(MON + 8 * DAY + 3 * 3_600_000))   // Tuesday of week 2
    expect(weekdayOf(MON + 8 * DAY, 0)).toBe(1)
    const today = v.strips[1]!.days[1]!
    expect(today.today).toBe(true)
    expect(v.strips.flatMap((s) => s.days).filter((d) => d.today)).toHaveLength(1)
    expect(v.rows.filter((r) => r.today).map((r) => r.weekday)).toEqual([1])
  })

  it('lists the week as seven rows, each training day with a title, minutes and the coach sentence', () => {
    const v = buildProgramView(program, inputs(MON + 8 * DAY))
    expect(v.rows.map((r) => r.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6])
    const training = v.rows.filter((r) => r.type !== 'rest')
    expect(training).toHaveLength(4)
    for (const r of training) {
      expect(r.title.length).toBeGreaterThan(0)
      expect(r.minutes).toBeGreaterThan(0)
      expect(r.why).toBeTruthy()
      expect(r.why!.length).toBeLessThanOrEqual(140)
    }
    expect(training.filter((r) => r.type === 'strength').every((r) => r.title.length > 0)).toBe(true)
    expect(training.filter((r) => r.type === 'run').every((r) => /run|Intervals|bike|row|walk/i.test(r.title) && /\d+ min$/.test(r.title))).toBe(true)
    const rest = v.rows.find((r) => r.type === 'rest')!
    expect(rest.title).toBe('Rest')
    expect(rest.minutes).toBeNull()
  })

  it('marks what was done: filled eggs on the day, never on another week', () => {
    const first = buildProgramView(program, inputs(MON + 8 * DAY)).rows.find((r) => r.type === 'strength')!
    const at = MON + (7 + first.weekday) * DAY + 3_600_000
    const v = buildProgramView(program, inputs(MON + 8 * DAY, [at]))
    expect(v.rows.find((r) => r.weekday === first.weekday)!.done).toBe(true)
    expect(v.rows.filter((r) => r.done)).toHaveLength(1)
    expect(v.strips[1]!.days[first.weekday]!.state).toBe('done')
    expect(v.strips[0]!.days.some((d) => d.state === 'done')).toBe(false)
    // the same weekday a week earlier is week 1, not week 2
    const earlier = buildProgramView(program, inputs(MON + 8 * DAY, [MON + first.weekday * DAY + 3_600_000]))
    expect(earlier.rows.some((r) => r.done)).toBe(false)
    expect(earlier.strips[0]!.days[first.weekday]!.state).toBe('done')
  })

  it('counts a reported run on its day', () => {
    const run = buildProgramView(program, inputs(MON + 8 * DAY)).rows.find((r) => r.type === 'run')!
    const v = buildProgramView(program, inputs(MON + 8 * DAY, [], [MON + (7 + run.weekday) * DAY + 5_000_000]))
    expect(v.rows.find((r) => r.weekday === run.weekday)!.done).toBe(true)
  })

  it('keeps the last block on screen when the next one has not been added yet', () => {
    const v = buildProgramView(program, inputs(MON + 30 * DAY))
    expect(v.blockNumber).toBe(1)
    expect(v.rows).toHaveLength(7)
  })

  it('counts local weeks in the phone time zone', () => {
    // Sunday 23:30 UTC is already Monday in UTC+2.
    const sunLate = MON + 6 * DAY + 16 * 3_600_000 + 30 * 60_000
    expect(weekdayOf(sunLate, 0)).toBe(6)
    expect(weekdayOf(sunLate, 120)).toBe(0)
  })
})

describe('day detail', () => {
  const units = { weight: 'kg', distance: 'km' } as const
  const strength = program.blocks[0]!.weeks[0]!.days.find((d) => d.type === 'strength')!
  const run = program.blocks[0]!.weeks[0]!.days.find((d) => d.type === 'run')!

  it('lists each exercise with sets, weight or pick-a-weight, reserve and rest, without warm-ups', () => {
    const d = dayDetail(strength, units)
    expect(d.items.length).toBeGreaterThan(0)
    expect(d.items.length).toBe(strength.session!.items.filter((i) => i.role !== 'warmup').length)
    for (const it of d.items) {
      expect(it.setsLine).toMatch(/^\d+ (×|sets)/)
      expect(it.detailLine).toMatch(/in reserve|No reserve/)
      expect(it.detailLine).toMatch(/Rest /)
      expect(it.name).not.toBe('')
    }
    expect(d.run).toBeNull()
  })

  it('shows weights in the unit from Settings', () => {
    const day: DayPlan = {
      weekday: 0, type: 'strength', lowerBodyLoad: 'heavy',
      session: {
        id: 's', source: 'program', budgetMin: 45, estMin: 44,
        items: [
          { moveId: 'back-squat', role: 'main', sets: 4, reps: [5, 5], loadKg: 100, rir: 2, restSec: 180 },
          { moveId: 'goblet-squat', role: 'accessory', sets: 3, reps: [8, 10], loadKg: 'calibrate', rir: 3, restSec: 90 },
          { moveId: 'push-up', role: 'accessory', sets: 3, reps: [10, 15], rir: 2, restSec: 60 },
          { moveId: 'plank', role: 'warmup', sets: 1, holdSec: 20, rir: 5, restSec: 30 },
        ],
      },
    }
    const kg = dayDetail(day, units).items
    expect(kg.map((i) => i.detailLine)).toEqual(['100 kg · 2 in reserve · Rest 3 min', 'Pick a weight · 3 in reserve · Rest 90 s', '2 in reserve · Rest 60 s'])
    const lb = dayDetail(day, { weight: 'lb', distance: 'mi' }).items
    expect(lb[0]!.detailLine).toBe('220 lb · 2 in reserve · Rest 3 min')
    expect(kg.map((i) => i.setsLine)).toEqual(['4 × 5', '3 × 8-10', '3 × 10-15'])
    expect(dayTitle(day)).toBe('Back squat day')
  })

  it('describes a run day: kind, minutes, zone and pace', () => {
    const d = dayDetail(run, units)
    expect(d.items).toEqual([])
    expect(d.run).not.toBeNull()
    expect(d.run!.minutes).toBeGreaterThan(0)
    expect(d.run!.zone).toMatch(/^Zone [1-5]$/)
  })

  it('links a move to the exercise it is logged under', () => {
    expect(exerciseIdOf({ moveId: 'push-up', catalogId: 'pushups' })).toBe('pushups')
    expect(exerciseIdOf({ moveId: 'ring-row', ladder: { id: 'row', stepKey: 'ring-row' } })).toBe('step:ring-row')
    expect(exerciseIdOf({ moveId: 'custom' })).toBe('custom')
    // three rope rungs share one catalog entry, so none of them is that entry
    expect(exerciseIdOf({ moveId: 'rope-30-30', catalogId: 'rope-jumping', ladder: { id: 'jump-rope', stepKey: 'rope-30-30' } })).toBe('step:rope-30-30')
  })
})

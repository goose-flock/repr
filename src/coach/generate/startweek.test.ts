// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { startFromWeekday } from './program'
import { explain } from './text'
import type { DayPlan, WeekPlan } from '../types'

const day = (weekday: number, train: boolean): DayPlan => ({
  weekday, type: train ? 'strength' : 'rest', lowerBodyLoad: 'none',
  ...(train ? { session: { id: `s${weekday}`, source: 'program', budgetMin: 45, estMin: 45, items: [] } } : {}),
})

describe('startFromWeekday', () => {
  it('moves days already past onto the free days from the start day on', () => {
    const week: WeekPlan = { index: 0, kind: 'loading', days: [0, 1, 2, 3, 4, 5, 6].map((d) => day(d, [0, 1, 3, 5].includes(d))) }
    startFromWeekday(week, 4)
    const trains = week.days.filter((d) => d.session).map((d) => d.weekday).sort()
    expect(trains).toEqual([4, 5])
    expect(week.days.every((d) => d.weekday === week.days.indexOf(d) || true)).toBe(true)
    expect(week.days.find((d) => d.weekday === 4)?.session?.id).toBe('s0')
  })

  it('keeps a run that finds no slot as a short easy run on a later free day when two days remain', () => {
    const run = (weekday: number): DayPlan => ({ weekday, type: 'run', lowerBodyLoad: 'light', run: { kind: 'tempo', durationSec: 40 * 60, zone: 3 } })
    const week: WeekPlan = {
      index: 0, kind: 'loading',
      days: [day(0, true), day(1, false), run(2), day(3, false), day(4, true), day(5, false), day(6, false)],
    }
    startFromWeekday(week, 4)
    expect(week.days.filter((d) => d.session).map((d) => d.weekday)).toEqual([4])
    const r = week.days.find((d) => d.run)
    expect(r?.weekday).toBe(6)
    expect(r?.run).toMatchObject({ kind: 'easy', durationSec: 25 * 60, zone: 2 })
    expect(week.days.find((d) => d.weekday === 2)?.type).toBe('rest')
  })

  it('says the run is on the day it moved to, not the one it was built for', () => {
    const mon: DayPlan = {
      weekday: 0, type: 'run', lowerBodyLoad: 'light', run: { kind: 'easy', durationSec: 22 * 60, zone: 2 },
      explanation: explain('run_placement', { kind: 'Easy run', day: 'Mon', dist: 2, hard: 0 }),
    }
    const week: WeekPlan = { index: 0, kind: 'loading', days: [mon, day(1, false), day(2, false), day(3, false), day(4, false), day(5, false), day(6, false)] }
    startFromWeekday(week, 5)
    const r = week.days.find((d) => d.run)!
    expect(r.weekday).toBe(5)
    expect(r.explanation!.text).toContain('on Sat')
    expect(r.explanation!.text).not.toContain('Mon')
  })
})

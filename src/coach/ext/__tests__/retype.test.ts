// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { POOL_BY_ID } from '../../pool'
import type { DayPlan, PlannedExercise, WeekPlan } from '../../types'
import { planRetype } from '../retype'
import { focusOfPlan, isHeavyFocus } from '../rebuild'

const item = (moveId: string, role: PlannedExercise['role'] = 'main'): PlannedExercise => ({ moveId, role, sets: 3, reps: [5, 8], rir: 2, restSec: 90 })
const day = (weekday: number, moves: string[], lower: DayPlan['lowerBodyLoad']): DayPlan => ({
  weekday, type: 'strength', lowerBodyLoad: lower,
  session: { id: `s${weekday}`, source: 'program', budgetMin: 45, estMin: 40, items: moves.map((m) => item(m)) },
})
// Mon lower (heavy), Tue upper, Thu upper, Fri lower (heavy)
const week: WeekPlan = {
  index: 0, kind: 'loading',
  days: [
    day(0, ['back-squat', 'deadlift'], 'heavy'), day(1, ['push-up', 'pull-up'], 'none'), { weekday: 2, type: 'rest', lowerBodyLoad: 'none' },
    day(3, ['push-up', 'pull-up'], 'none'), day(4, ['back-squat'], 'heavy'), { weekday: 5, type: 'rest', lowerBodyLoad: 'none' }, { weekday: 6, type: 'rest', lowerBodyLoad: 'none' },
  ],
}

describe('what a day trains', () => {
  it('reads the focus from the moves', () => {
    expect(focusOfPlan(week.days[0]!.session!, POOL_BY_ID)).toBe('lower')
    expect(focusOfPlan(week.days[1]!.session!, POOL_BY_ID)).toBe('upper')
    expect(isHeavyFocus('legs') && isHeavyFocus('full') && !isHeavyFocus('upper')).toBe(true)
  })
})

describe('retyping a day', () => {
  it('a day with no heavy neighbour just changes', () => {
    const r = planRetype(week, 3, 'push', POOL_BY_ID)
    expect(r).toMatchObject({ ok: true })
    if (r.ok) { expect(r.plan.trade).toBeUndefined(); expect(r.plan.sentence).toMatch(/Thu becomes push/) }
  })

  it('a heavy leg day next to another heavy day trades types with it, and says so', () => {
    // Tuesday (upper) becomes legs: Monday is a heavy leg day, so Monday takes Tuesday's old type
    const r = planRetype(week, 1, 'legs', POOL_BY_ID)
    expect(r).toMatchObject({ ok: true })
    if (r.ok) {
      expect(r.plan.trade).toEqual({ weekday: 0, focus: 'upper' })
      expect(r.plan.sentence).toMatch(/Tue becomes legs, and Mon takes upper body/)
      expect(r.plan.sentence.length).toBeLessThanOrEqual(140)
    }
  })

  it('refuses a rest day, the same type, and a swap that would leave two heavy days together', () => {
    expect(planRetype(week, 2, 'upper', POOL_BY_ID)).toMatchObject({ ok: false })
    expect(planRetype(week, 1, 'upper', POOL_BY_ID)).toMatchObject({ ok: false })
    // Tuesday is a full-body day (heavy) next to Monday's heavy legs: it cannot become legs, and there is nothing to trade
    const clash: WeekPlan = { ...week, days: [week.days[0]!, day(1, ['back-squat', 'push-up'], 'heavy'), ...week.days.slice(2)] }
    expect(planRetype(clash, 1, 'legs', POOL_BY_ID)).toMatchObject({ ok: false, reason: 'Heavy leg days need a day between them.' })
  })
})

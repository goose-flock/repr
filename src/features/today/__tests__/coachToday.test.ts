// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { bundledCatalog } from '../../../data/catalog/bundled'
import { loadCatalog } from '../../../data/catalog/loader'
import { seedExercises } from '../../../data/catalog/seed'
import { setup } from '../../../data/__tests__/helpers'
import { createCoachM2, type TodayView, type WeekTurn } from '../../../coach/m2'
import { POOL_BY_ID } from '../../../coach/pool'
import type { Assessment, SessionPlan } from '../../../coach/types'
import {
  dismissWeekCard, itemLines, loadTodayData, loadWeekCard, nextLineText, planEquipment, planStats, readinessOf, startFigure, weekCardLine,
  weekHeader, withoutLabel,
} from '../coachToday'

const MON = Date.UTC(2026, 10, 9, 7)
const DAY = 86_400_000
const hybrid: Assessment = {
  level: 'intermediate', equipment: ['rings', 'pullup_bar', 'jump_rope'], daysPerWeek: 4, minutesPerSession: 50, limits: [],
  benchmarks: [{ moveId: 'ring-dip', reps: 8, at: MON }, { moveId: 'ring-pull-up', reps: 8, at: MON }],
  run: { continuousMin: 20, weeklyMin: 40, easyPaceSecPerKm: 360 },
}
const plan: SessionPlan = {
  id: 'p', source: 'program', budgetMin: 45, estMin: 42,
  items: [
    { moveId: 'ring-dip', role: 'main', sets: 3, reps: [6, 8], rir: 2, restSec: 120 },
    { moveId: 'plank', role: 'accessory', sets: 2, holdSec: 40, rir: 3, restSec: 60 },
    { moveId: 'db-one-arm-row', role: 'accessory', sets: 3, reps: [8, 8], rir: 2, restSec: 90, loadKg: 20 },
    { moveId: 'goblet-squat', role: 'accessory', sets: 3, reps: [8, 10], rir: 2, restSec: 90, loadKg: 'calibrate' },
    { moveId: 'ring-dip', role: 'warmup', sets: 2, reps: [2, 3], rir: 5, restSec: 30 },
  ],
}

describe('the plain text of Today', () => {
  it('lists the work as the manual-plan view lists a plan, without the warm-up', () => {
    const lines = itemLines(plan, 'kg')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toEqual({ index: 1, title: POOL_BY_ID.get('ring-dip')!.name, detail: '3 × 6–8 · 2 in reserve' })
    expect(lines[1]!.detail).toBe('2 × 40 s · 3 in reserve')
    expect(lines[2]!.detail).toBe('3 × 8 · 20 kg · 2 in reserve')
    expect(lines[3]!.detail).toBe('3 × 8–10 · pick a weight · 2 in reserve')
    expect(itemLines(plan, 'lb')[2]!.detail).toContain('44.1 lb')
  })

  it('names the stats, the slab and the equipment', () => {
    expect(planStats(plan)).toEqual([{ value: '42', label: 'min' }, { value: '4', label: 'exercises' }, { value: '11', label: 'sets' }])
    expect(startFigure(plan)).toBe('Ring dip day · 42 min')
    expect(planEquipment(plan)).toEqual(['rings', 'dumbbells'])
    expect(withoutLabel(['rings'])).toBe('No rings')
    expect(withoutLabel(['rings', 'dumbbells'])).toBe('No rings or dumbbells')
  })

  it('writes the week card line', () => {
    const t = (o: Partial<WeekTurn>): WeekTurn => ({ week: 0, done: 2, planned: 2, runsDone: 2, sentences: [], adaptations: [], blockEnded: false, ...o })
    expect(weekCardLine(t({}))).toBe('Week 1 done: 2 of 2 sessions, 2 runs.')
    expect(weekCardLine(t({ week: 3, done: 0, planned: 1, runsDone: 1 }))).toBe('Week 4 done: 0 of 1 session, 1 run.')
  })

  it('reads the view: week header, readiness, the next line', () => {
    const v = {
      day: { kind: 'rest', explanation: { code: 'recovery', params: {}, text: '' } }, why: '', changes: [], constraints: [{ kind: 'readiness', readiness: 2 }],
      blockIndex: 0, weekIndex: 1, weekKind: 'loading', done: false, doneSentences: [], next: { weekday: 3, daysAhead: 2, kind: 'session', title: 'Ring dip day', minutes: 45 },
    } as TodayView
    expect(weekHeader(v)).toBe('Week 2 of 4')
    expect(readinessOf(v)).toBe(2)
    expect(nextLineText(v)).toBe('Next: Thursday, Ring dip day, 45 min')
    expect(nextLineText({ ...v, next: { weekday: 1, daysAhead: 1, kind: 'run', title: 'Easy run 25 min' } })).toBe('Next: Tomorrow, Easy run 25 min')
    expect(nextLineText({ ...v, next: undefined })).toBeUndefined()
  })
})

async function world(plan_ = true) {
  const { repos } = await setup()
  await seedExercises(repos.exercises, await loadCatalog({ bundled: bundledCatalog }))
  let clock = MON
  const coach = createCoachM2(repos, { now: () => clock, utcOffsetMin: 0 })
  if (plan_) await coach.plan({ archetype: 'hybrid' }, hybrid, { seed: 7 })
  return { repos, coach, at: (d: number) => { clock = MON + d * DAY } }
}

describe('the week card', () => {
  it('shows once a week turned, survives leaving Today, and is gone after "Got it"', async () => {
    const w = await world()
    w.at(0)
    expect(await loadWeekCard(w.repos, w.coach)).toBeNull()
    w.at(7)
    const card = (await loadWeekCard(w.repos, w.coach))!
    expect(card).toMatchObject({ week: 0 })
    // the turn itself is spent; the card is kept until it is dismissed
    expect(await loadWeekCard(w.repos, w.coach)).toMatchObject({ week: 0 })
    await dismissWeekCard(w.repos, card, w.coach)
    expect(await loadWeekCard(w.repos, w.coach)).toBeNull()
    w.at(14)
    expect(await loadWeekCard(w.repos, w.coach)).toMatchObject({ week: 1 })
  })

  it('a re-plan starts clean: the old card is gone and the new program gets its own', async () => {
    const w = await world()
    w.at(7)
    expect(await loadWeekCard(w.repos, w.coach)).toMatchObject({ week: 0 })
    w.at(8)
    await w.coach.plan({ archetype: 'hybrid' }, hybrid, { seed: 9 })
    expect(await loadWeekCard(w.repos, w.coach)).toBeNull()
    w.at(15)
    expect(await loadWeekCard(w.repos, w.coach)).toMatchObject({ week: 0 })
  })
})

describe('loadTodayData', () => {
  it('without a coach program: manual-plan data only, so the setup prompt shows', async () => {
    const w = await world(false)
    const d = await loadTodayData(w.repos, w.coach)
    expect(d.coach).toBeNull()
    expect(d.coachError).toBeUndefined()
    expect(d.m1).toMatchObject({ next: null, hasHistory: false })
  })

  it('with one: the coach view and no card on the first day', async () => {
    const w = await world()
    const d = await loadTodayData(w.repos, w.coach)
    expect(d.coach?.view.why.length).toBeGreaterThan(0)
    expect(d.coach?.card).toBeNull()
    expect(d.unit).toBe('kg')
  })

  it('a manual program does not count as a coach program', async () => {
    const w = await world(false)
    const ex = await w.repos.exercises.createCustom({ name: 'Squat', measurementType: 'weight_and_reps' })
    const wo = await w.repos.workouts.save({ name: 'Legs', blocks: [{ type: 'straight', exercises: [{ exerciseId: ex.id, sets: 3, repsMin: 5 }] }] })
    const p = await w.repos.programs.save({ name: 'Mine', weeks: [{ weekNumber: 1, days: [{ dayNumber: 1, type: 'workout', workoutId: wo.id }] }] })
    await w.repos.programs.activate(p.id)
    const d = await loadTodayData(w.repos, w.coach)
    expect(d.coach).toBeNull()
    expect(d.m1.next?.title).toBe('Legs')
  })

  it('an activated manual program wins over the coach program until the coach one is active again', async () => {
    const w = await world()
    const coachRow = (await w.repos.programs.list()).find((p) => p.source === 'coach')!
    const ex = await w.repos.exercises.createCustom({ name: 'Squat', measurementType: 'weight_and_reps' })
    const wo = await w.repos.workouts.save({ name: 'Legs', blocks: [{ type: 'straight', exercises: [{ exerciseId: ex.id, sets: 3, repsMin: 5 }] }] })
    const p = await w.repos.programs.save({ name: 'Mine', weeks: [{ weekNumber: 1, days: [{ dayNumber: 1, type: 'workout', workoutId: wo.id }] }] })
    await w.repos.programs.activate(p.id)
    const manual = await loadTodayData(w.repos, w.coach)
    expect(manual.coach).toBeNull()
    expect(manual.coachError).toBeUndefined()
    await w.repos.programs.activate(coachRow.id)
    expect((await loadTodayData(w.repos, w.coach)).coach?.view).toBeDefined()
  })

  it('a coach that throws with a program in place says so, and never looks like "no program"', async () => {
    const w = await world()
    const broken = { ...w.coach, today: async () => { throw new Error('boom') } } as typeof w.coach
    const d = await loadTodayData(w.repos, broken)
    expect(d.coach).toBeNull()
    expect(d.coachError).toBe('boom')
  })
})

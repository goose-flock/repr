// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { setup, logDone } from '../../../data/__tests__/helpers'
import { loadToday, quickStart, repeatLast, startNext } from '../model'
import { formatDate, lastTimeText, loadText, nextLabel, repsText } from '../format'

async function seed() {
  const r = await setup()
  const squat = await r.repos.exercises.createCustom({ name: 'Barbell back squat', measurementType: 'weight_and_reps' })
  const dip = await r.repos.exercises.createCustom({ name: 'Ring dips', measurementType: 'bodyweight_reps' })
  const pull = await r.repos.exercises.createCustom({ name: 'Ring pull-ups', measurementType: 'bodyweight_reps' })
  const push = await r.repos.workouts.save({
    name: 'Push', estMinutes: 52,
    blocks: [
      { type: 'straight', exercises: [{ exerciseId: squat.id, sets: 4, repsMin: 5, loadKg: 100 }] },
      { type: 'superset', rounds: 3, exercises: [{ exerciseId: dip.id, sets: 3, repsMin: 8 }, { exerciseId: pull.id, sets: 3, repsMin: 6 }] },
    ],
  })
  const pull2 = await r.repos.workouts.save({ name: 'Pull + legs', estMinutes: 48, blocks: [{ type: 'straight', exercises: [{ exerciseId: squat.id, sets: 3, repsMin: 5 }] }] })
  const p = await r.repos.programs.save({
    name: 'Hybrid base',
    weeks: [{ weekNumber: 1, days: [
      { dayNumber: 1, type: 'workout', workoutId: push.id },
      { dayNumber: 2, type: 'run', run: { description: 'Easy run', distanceM: 6000 } },
      { dayNumber: 3, type: 'workout', workoutId: pull2.id },
    ] }, { weekNumber: 2, days: [{ dayNumber: 1, type: 'workout', workoutId: push.id }] }],
  })
  await r.repos.programs.activate(p.id)
  return { ...r, squat, push, p }
}

describe('format', () => {
  it('formats', () => {
    expect(formatDate(new Date(2026, 10, 5, 12).getTime())).toBe('Thu 5 Nov')
    expect(nextLabel({ name: 'hybrid base', weekNumber: 3, weekCount: 4 })).toBe('Next · week 3 of 4 · hybrid base')
    expect(loadText(100, 'kg')).toBe('100 kg')
    expect(loadText(100, 'lb')).toBe('220.5 lb')
    expect(repsText({ repsMin: 8, repsMax: 10 })).toBe('8–10')
    expect(lastTimeText({ kg: 100, reps: 5 }, 'kg')).toBe('last time 100 kg × 5')
  })
})

describe('loadToday', () => {
  it('first launch: nothing', async () => {
    const r = await setup()
    const m = await loadToday(r.repos)
    expect(m).toMatchObject({ program: null, next: null, later: [], hasHistory: false, last: null })
  })

  it('plan: hero, stats, blocks, later incl. run', async () => {
    const r = await seed()
    const m = await loadToday(r.repos)
    expect(m.program).toEqual({ name: 'Hybrid base', weekNumber: 1, weekCount: 2 })
    expect(m.next?.title).toBe('Push')
    expect(m.next?.stats).toEqual([{ value: '52', label: 'min' }, { value: '10', label: 'sets' }, { value: '2', label: 'blocks' }])
    expect(m.next?.lines[0]).toEqual({ index: 1, title: 'Barbell back squat', detail: '4 × 5 · 100 kg' })
    expect(m.next?.lines[1]).toEqual({ index: 2, title: 'Ring dips + Ring pull-ups', detail: 'Superset · 3 × 8 / 3 × 6 · bodyweight' })
    expect(m.later).toEqual([
      expect.objectContaining({ label: 'Day 2 · Easy run', right: 'in Runr' }),
      expect.objectContaining({ label: 'Day 3 · Pull + legs', right: '48 min' }),
    ])
  })

  it('shows last time and advances after a program session', async () => {
    const r = await seed()
    await logDone(r, r.squat.id, [{ reps: 5, weightKg: 105 }], r.t0)
    expect((await loadToday(r.repos)).next?.lines[0].detail).toBe('4 × 5 · 100 kg · last time 105 kg × 5')
    const id = await startNext(r.repos, (await loadToday(r.repos)).next)
    const s = await r.repos.sessions.get(id)
    expect(s?.programDayId).toBeTruthy()
    expect(s?.exercises.length).toBe(3)
    expect((await loadToday(r.repos)).activeSession?.id).toBe(id)
    await r.repos.sessions.finish(id)
    const m = await loadToday(r.repos)
    expect(m.next?.kind).toBe('run')
    expect(m.later.map((l) => l.right)).toEqual(['48 min'])
  })
})

describe('start', () => {
  it('quick start is an empty session', async () => {
    const r = await setup()
    const s = await r.repos.sessions.get(await quickStart(r.repos))
    expect(s?.exercises).toEqual([])
  })

  it('repeat last: free session copies exercises and set counts', async () => {
    const r = await setup()
    const ex = await r.repos.exercises.createCustom({ name: 'Row', measurementType: 'weight_and_reps' })
    const done = await logDone(r, ex.id, [{ reps: 8, weightKg: 50 }, { reps: 8, weightKg: 50 }], r.t0)
    const m = await loadToday(r.repos)
    expect(m.hasHistory).toBe(true)
    const s = await r.repos.sessions.get(await repeatLast(r.repos, m.last!))
    expect(s?.exercises[0].exerciseId).toBe(ex.id)
    expect(s?.exercises[0].sets).toHaveLength(2)
    expect(s?.exercises[0].sets[0].weightKg).toBe(50)
    expect(done.id).not.toBe(s?.id)
  })

  it('repeat last: template session reuses the template', async () => {
    const r = await seed()
    const s1 = await r.repos.sessions.start({ workoutId: r.push.id })
    await r.repos.sessions.finish(s1.id)
    const m = await loadToday(r.repos)
    expect(m.last?.workoutId).toBe(r.push.id)
    const s2 = await r.repos.sessions.get(await repeatLast(r.repos, m.last!))
    expect(s2?.workoutId).toBe(r.push.id)
  })
})

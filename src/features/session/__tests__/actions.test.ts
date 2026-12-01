// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { addExerciseToSession, finishSession } from '../actions'
import { setup } from './helpers'

describe('actions', () => {
  it('addExerciseToSession adds a separate block, prefilled from last time', async () => {
    const w = await setup()
    const bench = (await w.repos.exercises.createCustom({ name: 'Bench' })).id
    const h = await w.repos.sessions.start({ startedAt: w.t0 })
    const hx = await w.repos.sessions.addExercise(h.id, bench, { sets: 0 })
    await w.repos.sessions.completeSet(await w.repos.sessions.addSet(hx), { weightKg: 80, reps: 6 })
    await w.repos.sessions.finish(h.id)
    const s = await w.repos.sessions.start({ startedAt: w.t0 + w.DAY })
    await addExerciseToSession(w.repos, s.id, bench, 2)
    const g = (await w.repos.sessions.get(s.id))!
    expect(g.exercises[0].blockPosition).toBe(0)
    expect(g.exercises[0].sets.map((t) => [t.weightKg, t.reps])).toEqual([[80, 6], [80, 6]])
    await addExerciseToSession(w.repos, s.id, bench, 1)
    expect((await w.repos.sessions.get(s.id))!.exercises.map((x) => x.blockPosition)).toEqual([0, 1])
  })

  it('finishing with nothing logged discards the session', async () => {
    const w = await setup()
    const bench = (await w.repos.exercises.createCustom({ name: 'Bench' })).id
    const s = await w.repos.sessions.start({})
    await w.repos.sessions.addExercise(s.id, bench, { sets: 2 })
    expect((await finishSession(w.repos, s.id)).kind).toBe('discarded')
    expect(await w.repos.sessions.get(s.id)).toBeNull()
    const s2 = await w.repos.sessions.start({})
    const x = await w.repos.sessions.addExercise(s2.id, bench, { sets: 2 })
    await w.repos.sessions.completeSet((await w.repos.sessions.get(s2.id))!.exercises[0].sets[0].id, { weightKg: 50, reps: 5 })
    expect(x).toBeTruthy()
    expect((await finishSession(w.repos, s2.id)).kind).toBe('finished')
    expect((await w.repos.sessions.get(s2.id))!.completedAt).toBeTypeOf('number')
  })
})

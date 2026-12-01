// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { setup } from './helpers'

async function seeded() {
  const r = await setup()
  const a = await r.repos.exercises.createCustom({ name: 'A', measurementType: 'bodyweight_reps' })
  const b = await r.repos.exercises.createCustom({ name: 'B', measurementType: 'bodyweight_reps' })
  const c = await r.repos.exercises.createCustom({ name: 'C', measurementType: 'bodyweight_reps' })
  const n = await r.repos.exercises.createCustom({ name: 'New', measurementType: 'bodyweight_reps' })
  const s = await r.repos.sessions.start({ name: 'W', coachPlan: JSON.stringify({ id: 'p', items: [] }) })
  for (const [i, x] of [a, b, c].entries()) await r.repos.sessions.addExercise(s.id, x.id, { sets: 3, position: i, target: { reps: 8 } })
  return { ...r, s, a, b, c, n }
}

describe('sessions.replaceExercise (coach swaps)', () => {
  it('with nothing logged the row is replaced where it stood, with the target the plan gives', async () => {
    const r = await seeded()
    const before = (await r.repos.sessions.get(r.s.id))!
    const id = await r.repos.sessions.replaceExercise(before.exercises[1]!.id, r.n.id, { sets: 2, target: { reps: 12 } })
    const s = (await r.repos.sessions.get(r.s.id))!
    expect(s.exercises.map((e) => e.exerciseName)).toEqual(['A', 'New', 'C'])
    expect(s.exercises[1]!.id).toBe(id)
    expect(s.exercises[1]!.sets).toHaveLength(2)
    expect(s.exercises[1]!.sets[0]!.reps).toBe(12)
  })

  it('with sets logged, the old row keeps them and loses the rest; the new row follows it', async () => {
    const r = await seeded()
    const before = (await r.repos.sessions.get(r.s.id))!
    const old = before.exercises[1]!
    await r.repos.sessions.completeSet(old.sets[0]!.id, { reps: 8 })
    const id = await r.repos.sessions.replaceExercise(old.id, r.n.id, { sets: 2 })
    const s = (await r.repos.sessions.get(r.s.id))!
    expect(s.exercises.map((e) => e.exerciseName)).toEqual(['A', 'B', 'New', 'C'])
    expect(s.exercises[1]!.sets).toHaveLength(1)
    expect(s.exercises[1]!.sets[0]!.completedAt).toBeDefined()
    expect(s.exercises[2]!.id).toBe(id)
    expect(s.exercises[2]!.sets).toHaveLength(2)
  })

  it('keepOld keeps the row even with nothing logged (a pain tap names it)', async () => {
    const r = await seeded()
    const old = (await r.repos.sessions.get(r.s.id))!.exercises[0]!
    await r.repos.sessions.replaceExercise(old.id, r.n.id, { sets: 2, keepOld: true })
    const s = (await r.repos.sessions.get(r.s.id))!
    expect(s.exercises.map((e) => e.exerciseName)).toEqual(['A', 'New', 'B', 'C'])
    expect(s.exercises[0]!.id).toBe(old.id)
    expect(s.exercises[0]!.sets).toHaveLength(0)
  })

  it('refuses a row that is not there, and stores a new coach plan', async () => {
    const r = await seeded()
    await expect(r.repos.sessions.replaceExercise('sx_nope', r.n.id)).rejects.toThrow(/No such exercise/)
    await r.repos.sessions.setCoachPlan(r.s.id, JSON.stringify({ id: 'q', items: [] }))
    expect(JSON.parse((await r.repos.sessions.get(r.s.id))!.coachPlan!).id).toBe('q')
  })
})

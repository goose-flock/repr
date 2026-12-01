// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { newBlock, newExercise, toWorkoutInput, type Draft } from '../../features/plans/logic'
import { setup } from './helpers'

/** What the Plans editor saves, then what a session makes of it. */
describe('session.start from an editor-made workout', () => {
  it('an interval block runs as many rounds as the editor says', async () => {
    const r = await setup()
    const rope = (await r.repos.exercises.createCustom({ name: 'Rope', measurementType: 'duration_only' })).id
    const b = newBlock('interval')
    b.exercises.push(newExercise(rope, 'duration_only', 'interval'))
    const draft: Draft = { name: 'HIIT', blocks: [b] }
    const w = await r.repos.workouts.save(toWorkoutInput(draft))
    const s = await r.repos.sessions.start({ workoutId: w.id })
    expect(s.exercises[0].sets).toHaveLength(8)
    expect(s.exercises[0].sets[0].durationSec).toBe(60)
  })

  it('laps are a count; a block with no exercise still shows up (run, steady effort)', async () => {
    const r = await setup()
    const lap = newBlock('continuous')
    lap.rounds = 3
    const run = newBlock('run')
    const w = await r.repos.workouts.save(toWorkoutInput({ name: 'Mixed', blocks: [lap, run] }))
    const s = await r.repos.sessions.start({ workoutId: w.id })
    expect(s.exercises.map((x) => [x.blockType, x.exerciseName, x.sets.length])).toEqual([
      ['continuous', 'Steady effort', 3],
      ['run', 'Run', 1],
    ])
    expect(s.exercises[1].sets[0].distanceM).toBe(5000)
    expect(s.exercises[0].sets[0].durationSec).toBe(1200)
  })

  it('a planned load is the belt on a bodyweight exercise, the bar on a barbell', async () => {
    const r = await setup()
    const dip = (await r.repos.exercises.createCustom({ name: 'Dip', measurementType: 'bodyweight_reps' })).id
    const bench = (await r.repos.exercises.createCustom({ name: 'Bench', measurementType: 'weight_and_reps' })).id
    const w = await r.repos.workouts.save({
      name: 'Push',
      blocks: [
        { type: 'straight', exercises: [{ exerciseId: dip, sets: 1, repsMin: 8, loadKg: 10 }] },
        { type: 'straight', exercises: [{ exerciseId: bench, sets: 1, repsMin: 5, loadKg: 60 }] },
      ],
    })
    const s = await r.repos.sessions.start({ workoutId: w.id })
    expect(s.exercises[0].sets[0]).toMatchObject({ addedLoadKg: 10, reps: 8 })
    expect(s.exercises[0].sets[0].weightKg).toBeUndefined()
    expect(s.exercises[1].sets[0]).toMatchObject({ weightKg: 60, reps: 5 })
  })

  it('recent() returns the same sessions as get(), newest first, optionally for one exercise', async () => {
    const r = await setup()
    const a = (await r.repos.exercises.createCustom({ name: 'A' })).id
    const b = (await r.repos.exercises.createCustom({ name: 'B' })).id
    const mk = async (ex: string, at: number) => {
      const s = await r.repos.sessions.start({ startedAt: at })
      const sx = await r.repos.sessions.addExercise(s.id, ex, { sets: 0 })
      await r.repos.sessions.completeSet(await r.repos.sessions.addSet(sx), { weightKg: 50, reps: 5 })
      return r.repos.sessions.finish(s.id, { completedAt: at + 1000 })
    }
    const s1 = await mk(a, r.t0)
    const s2 = await mk(b, r.t0 + r.DAY)
    const s3 = await mk(a, r.t0 + 2 * r.DAY)
    await r.repos.sessions.start({ startedAt: r.t0 + 3 * r.DAY }) // open: not history
    expect((await r.repos.sessions.recent()).map((s) => s.id)).toEqual([s3.id, s2.id, s1.id])
    expect(await r.repos.sessions.recent()).toEqual([(await r.repos.sessions.get(s3.id))!, (await r.repos.sessions.get(s2.id))!, (await r.repos.sessions.get(s1.id))!])
    expect((await r.repos.sessions.recent({ exerciseId: a })).map((s) => s.id)).toEqual([s3.id, s1.id])
  })
})

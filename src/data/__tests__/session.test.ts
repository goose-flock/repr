// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { logDone, setup } from './helpers'

describe('session repo', () => {
  it('logs a barbell session; PRs on later sessions; baseline first', async () => {
    const r = await setup()
    const bench = (await r.repos.exercises.createCustom({ name: 'Bench', measurementType: 'weight_and_reps' })).id
    const s1 = await logDone(r, bench, [{ weightKg: 80, reps: 5 }, { weightKg: 80, reps: 5 }], r.t0)
    expect(s1.prs).toEqual([]) // baseline
    const s2 = await logDone(r, bench, [{ weightKg: 82.5, reps: 5 }, { weightKg: 80, reps: 8 }], r.t0 + r.DAY)
    const types = s2.prs.map((p) => p.type).sort()
    expect(types).toEqual(['e1rm', 'volume', 'weight'])
    expect(s2.prs.find((p) => p.type === 'weight')).toMatchObject({ value: 82.5, previousValue: 80 })
    const s3 = await logDone(r, bench, [{ weightKg: 80, reps: 5 }], r.t0 + 2 * r.DAY)
    expect(s3.prs).toEqual([])
    const rec = await r.repos.sessions.exerciseRecords(bench)
    expect(rec.records.weight).toBe(82.5)
    expect(rec.prs).toHaveLength(3)
    expect((await r.repos.sessions.recentPrs())[0].exerciseName).toBe('Bench')
    expect((await r.repos.sessions.list()).map((x) => x.prCount)).toEqual([0, 3, 0])
  })

  it('bodyweight session: reps PR, and added load makes a fresh weight baseline', async () => {
    const r = await setup()
    const pu = (await r.repos.exercises.createCustom({ name: 'Pull-up', measurementType: 'bodyweight_reps' })).id
    await logDone(r, pu, [{ reps: 8 }, { reps: 7 }], r.t0)
    const s2 = await logDone(r, pu, [{ reps: 9 }], r.t0 + r.DAY)
    expect(s2.prs).toMatchObject([{ type: 'reps', value: 9, previousValue: 8 }])
    const s3 = await logDone(r, pu, [{ reps: 5, addedLoadKg: 10 }], r.t0 + 2 * r.DAY)
    expect(s3.prs).toEqual([]) // weighted work is new territory: baseline for 'weight', no peer for 'reps'
    const s4 = await logDone(r, pu, [{ reps: 6, addedLoadKg: 10 }], r.t0 + 3 * r.DAY)
    expect(s4.prs.map((p) => p.type)).toEqual(['reps'])
  })

  it('lap/run session: distance and pace PRs; duration only with time sets', async () => {
    const r = await setup()
    const run = (await r.repos.exercises.createCustom({ name: 'Run', measurementType: 'distance_and_duration' })).id
    await logDone(r, run, [{ distanceM: 5000, durationSec: 1600 }], r.t0)
    const s = await logDone(r, run, [{ distanceM: 5200, durationSec: 1560 }], r.t0 + r.DAY)
    expect(s.prs.map((p) => p.type).sort()).toEqual(['distance', 'pace'])
    const plank = (await r.repos.exercises.createCustom({ name: 'Plank', measurementType: 'duration_only' })).id
    await logDone(r, plank, [{ durationSec: 60 }], r.t0)
    expect((await logDone(r, plank, [{ durationSec: 75 }], r.t0 + r.DAY)).prs[0]).toMatchObject({ type: 'duration', value: 75 })
  })

  it('warmup sets and uncompleted sets never produce PRs', async () => {
    const r = await setup()
    const sq = (await r.repos.exercises.createCustom({ name: 'Squat' })).id
    await logDone(r, sq, [{ weightKg: 100, reps: 5 }], r.t0)
    const s = await r.repos.sessions.start({ startedAt: r.t0 + r.DAY })
    const sx = await r.repos.sessions.addExercise(s.id, sq, { sets: 0 })
    const warm = await r.repos.sessions.addSet(sx, { weightKg: 200, reps: 5 })
    await r.repos.sessions.updateSet(warm, { kind: 'warmup' })
    await r.repos.sessions.completeSet(warm)
    await r.repos.sessions.addSet(sx, { weightKg: 300, reps: 5 }) // never completed
    const fin = await r.repos.sessions.finish(s.id)
    expect(fin.prs).toEqual([])
    expect(fin.exercises[0].sets).toHaveLength(1) // unstarted set dropped
  })

  it('finish drops unstarted exercises and records duration and feel', async () => {
    const r = await setup()
    const a = (await r.repos.exercises.createCustom({ name: 'A' })).id
    const b = (await r.repos.exercises.createCustom({ name: 'B' })).id
    const s = await r.repos.sessions.start({ startedAt: r.t0 })
    const xa = await r.repos.sessions.addExercise(s.id, a, { sets: 1, target: { weightKg: 20, reps: 10 } })
    await r.repos.sessions.addExercise(s.id, b, { sets: 2 })
    const set = (await r.repos.sessions.get(s.id))!.exercises[0].sets[0]
    await r.repos.sessions.completeSet(set.id)
    await r.repos.sessions.setExerciseFeel(xa, 'right', 'smooth')
    const fin = await r.repos.sessions.finish(s.id, { feel: 'too_hard', completedAt: r.t0 + 45 * 60_000 })
    expect(fin.exercises.map((e) => e.exerciseName)).toEqual(['A'])
    expect(fin.durationSec).toBe(2700)
    expect(fin.feel).toBe('too_hard')
    expect(fin.exercises[0]).toMatchObject({ feel: 'right', notes: 'smooth' })
  })

  describe('prefill from last session of this exercise', () => {
    it('copies the last completed session set by set, repeating the last set beyond it', async () => {
      const r = await setup()
      const bench = (await r.repos.exercises.createCustom({ name: 'Bench' })).id
      await logDone(r, bench, [{ weightKg: 60, reps: 8 }, { weightKg: 65, reps: 6 }], r.t0)
      const p = await r.repos.sessions.prefill(bench, 3)
      expect(p).toEqual([
        { weightKg: 60, reps: 8, from: 'history' },
        { weightKg: 65, reps: 6, from: 'history' },
        { weightKg: 65, reps: 6, from: 'history' },
      ])
    })

    it('uses the most recent session, ignores unfinished/other-exercise/deleted ones', async () => {
      const r = await setup()
      const bench = (await r.repos.exercises.createCustom({ name: 'Bench' })).id
      const row = (await r.repos.exercises.createCustom({ name: 'Row' })).id
      await logDone(r, bench, [{ weightKg: 60, reps: 8 }], r.t0)
      const newer = await logDone(r, bench, [{ weightKg: 70, reps: 5 }], r.t0 + r.DAY)
      await logDone(r, row, [{ weightKg: 90, reps: 9 }], r.t0 + 2 * r.DAY)
      const open = await r.repos.sessions.start({ startedAt: r.t0 + 3 * r.DAY })
      const ox = await r.repos.sessions.addExercise(open.id, bench, { sets: 0 })
      await r.repos.sessions.completeSet(await r.repos.sessions.addSet(ox, { weightKg: 999, reps: 1 }))
      expect((await r.repos.sessions.prefill(bench, 1))[0]).toMatchObject({ weightKg: 70, reps: 5 })
      await r.repos.sessions.discard(newer.id)
      expect((await r.repos.sessions.prefill(bench, 1))[0]).toMatchObject({ weightKg: 60, reps: 8 })
    })

    it('falls back to plan targets, then empty', async () => {
      const r = await setup()
      const sq = (await r.repos.exercises.createCustom({ name: 'Squat' })).id
      expect(await r.repos.sessions.prefill(sq, 1, { weightKg: 50, reps: 5 })).toEqual([{ weightKg: 50, reps: 5, from: 'target' }])
      expect(await r.repos.sessions.prefill(sq, 2)).toEqual([{ from: 'empty' }, { from: 'empty' }])
    })

    it('a new session from a workout starts every set prefilled; one tap completes an unchanged set', async () => {
      const r = await setup()
      const bench = (await r.repos.exercises.createCustom({ name: 'Bench' })).id
      await logDone(r, bench, [{ weightKg: 80, reps: 5 }, { weightKg: 80, reps: 5 }, { weightKg: 80, reps: 4 }], r.t0)
      const w = await r.repos.workouts.save({ name: 'Push', blocks: [{ type: 'straight', exercises: [{ exerciseId: bench, sets: 3, repsMin: 8, loadKg: 40 }] }] })
      const s = await r.repos.sessions.start({ workoutId: w.id, startedAt: r.t0 + r.DAY })
      const sets = s.exercises[0].sets
      expect(sets.map((x) => [x.weightKg, x.reps])).toEqual([[80, 5], [80, 5], [80, 4]]) // history beats the plan target
      const done = await r.repos.sessions.completeSet(sets[0].id)
      expect(done).toMatchObject({ weightKg: 80, reps: 5 })
      expect(done.completedAt).toBeTypeOf('number')
    })

    it('first time ever uses the plan target', async () => {
      const r = await setup()
      const bench = (await r.repos.exercises.createCustom({ name: 'Bench' })).id
      const w = await r.repos.workouts.save({ name: 'Push', blocks: [{ type: 'straight', exercises: [{ exerciseId: bench, sets: 2, repsMin: 8, loadKg: 40 }] }] })
      const s = await r.repos.sessions.start({ workoutId: w.id })
      expect(s.exercises[0].sets.map((x) => [x.weightKg, x.reps])).toEqual([[40, 8], [40, 8]])
    })

    it('addSet copies the previous set', async () => {
      const r = await setup()
      const e = (await r.repos.exercises.createCustom({ name: 'E' })).id
      const s = await r.repos.sessions.start({})
      const sx = await r.repos.sessions.addExercise(s.id, e, { sets: 1, target: { weightKg: 30, reps: 10 } })
      await r.repos.sessions.addSet(sx)
      const got = (await r.repos.sessions.get(s.id))!.exercises[0].sets
      expect(got.map((x) => [x.position, x.weightKg, x.reps])).toEqual([[0, 30, 10], [1, 30, 10]])
    })
  })

  it('supports an interrupted session: active() resumes it', async () => {
    const r = await setup()
    const e = (await r.repos.exercises.createCustom({ name: 'E' })).id
    expect(await r.repos.sessions.active()).toBeNull()
    const s = await r.repos.sessions.start({})
    await r.repos.sessions.addExercise(s.id, e)
    expect((await r.repos.sessions.active())!.id).toBe(s.id)
    await r.repos.sessions.finish(s.id)
    expect(await r.repos.sessions.active()).toBeNull()
  })

  it('rounds and RPE are stored; unknown fields rejected', async () => {
    const r = await setup()
    const e = (await r.repos.exercises.createCustom({ name: 'Cindy', measurementType: 'bodyweight_reps' })).id
    const s = await r.repos.sessions.start({})
    const sx = await r.repos.sessions.addExercise(s.id, e, { sets: 1 })
    const id = (await r.repos.sessions.get(s.id))!.exercises[0].sets[0].id
    const done = await r.repos.sessions.completeSet(id, { rounds: 14.5, rpe: 9 })
    expect(done).toMatchObject({ rounds: 14.5, rpe: 9 })
    await expect(r.repos.sessions.updateSet(id, { bogus: 1 } as never)).rejects.toThrow('Unknown set field')
    expect(sx).toBeTruthy()
  })

  it('importExternal is idempotent and detects PRs (runr report-back, CSV import)', async () => {
    const r = await setup()
    const run = (await r.repos.exercises.createCustom({ name: 'Run', measurementType: 'distance_and_duration' })).id
    const mk = (id: string, at: number, t: number) => ({
      source: 'runr', externalId: id, name: 'Easy run', startedAt: at, durationSec: t,
      exercises: [{ exerciseId: run, sets: [{ distanceM: 5000, durationSec: t }] }],
    })
    const a = await r.repos.sessions.importExternal(mk('r1', r.t0, 1600))
    expect(a.created).toBe(true)
    const again = await r.repos.sessions.importExternal(mk('r1', r.t0, 1600))
    expect(again.created).toBe(false)
    expect(again.session.id).toBe(a.session.id)
    const b = await r.repos.sessions.importExternal(mk('r2', r.t0 + r.DAY, 1500))
    expect(b.session.prs.map((p) => p.type)).toContain('pace')
    expect(await r.repos.sessions.list()).toHaveLength(2)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { setup } from './helpers'

async function ex(r: Awaited<ReturnType<typeof setup>>, name: string, mt: 'weight_and_reps' | 'bodyweight_reps' | 'duration_only' | 'distance_and_duration' = 'weight_and_reps') {
  return (await r.repos.exercises.createCustom({ name, measurementType: mt })).id
}

describe('workout repo', () => {
  it('round-trips every block type with targets', async () => {
    const r = await setup()
    const [sq, pu, row, burp, run] = [await ex(r, 'Squat'), await ex(r, 'Push-up', 'bodyweight_reps'), await ex(r, 'Row'), await ex(r, 'Burpee', 'bodyweight_reps'), await ex(r, 'Run', 'distance_and_duration')]
    const w = await r.repos.workouts.save({
      name: 'Hybrid',
      blocks: [
        { type: 'straight', purpose: 'strength', exercises: [{ exerciseId: sq, sets: 5, repsMin: 5, loadKg: 100, restSec: 180, rpeTarget: 8 }] },
        { type: 'superset', rounds: 3, exercises: [{ exerciseId: pu, sets: 3, repsMin: 8, repsMax: 12 }, { exerciseId: row, sets: 3, repsMin: 10 }] },
        { type: 'circuit', rounds: 4, restBetweenRoundsSec: 60, timeCapSec: 900, exercises: [{ exerciseId: burp, sets: 1, durationSec: 40 }] },
        { type: 'interval', params: { note: 'EMOM' }, exercises: [{ exerciseId: burp, workSec: 30, restAfterSec: 30, sets: 8 }] },
        { type: 'continuous', targetDurationSec: 1200, exercises: [{ exerciseId: row, sets: 1 }] },
        { type: 'run', targetDistanceM: 5000, exercises: [{ exerciseId: run, sets: 1, distanceM: 5000 }] },
      ],
    })
    expect(w.blocks.map((b) => b.type)).toEqual(['straight', 'superset', 'circuit', 'interval', 'continuous', 'run'])
    expect(w.blocks[0].exercises[0]).toMatchObject({ sets: 5, repsMin: 5, repsMax: 5, loadKg: 100, restSec: 180, rpeTarget: 8 })
    expect(w.blocks[1].exercises[0]).toMatchObject({ repsMin: 8, repsMax: 12 })
    expect(w.blocks[2]).toMatchObject({ rounds: 4, restBetweenRoundsSec: 60, timeCapSec: 900 })
    expect(w.blocks[3].exercises[0]).toMatchObject({ workSec: 30, restAfterSec: 30 })
    expect(w.blocks[3].params).toEqual({ note: 'EMOM' })
    expect(w.blocks[5]).toMatchObject({ targetDistanceM: 5000 })
  })

  it('rejects unknown block types', async () => {
    const r = await setup()
    await expect(r.repos.workouts.save({ name: 'x', blocks: [{ type: 'weird' as never, exercises: [] }] })).rejects.toThrow('Unknown block type')
  })

  it('re-saving replaces children and soft-deletes the dropped ones', async () => {
    const r = await setup()
    const [a, b] = [await ex(r, 'A'), await ex(r, 'B')]
    const w = await r.repos.workouts.save({ name: 'W', blocks: [{ type: 'straight', exercises: [{ exerciseId: a }, { exerciseId: b }] }] })
    const keep = w.blocks[0].exercises[0]
    const w2 = await r.repos.workouts.save({ id: w.id, name: 'W2', blocks: [{ id: w.blocks[0].id, type: 'straight', exercises: [{ ...keep, sets: 4 }] }] })
    expect(w2.name).toBe('W2')
    expect(w2.blocks[0].exercises).toHaveLength(1)
    expect(w2.blocks[0].exercises[0]).toMatchObject({ id: keep.id, sets: 4 })
    const rows = await r.db.all('SELECT deleted FROM workout_block_exercise')
    expect(rows.filter((x) => x.deleted === 1)).toHaveLength(1)
  })

  it('lists, duplicates and removes', async () => {
    const r = await setup()
    const a = await ex(r, 'A')
    const w = await r.repos.workouts.save({ name: 'Push', blocks: [{ type: 'straight', exercises: [{ exerciseId: a, sets: 3 }] }] })
    const d = (await r.repos.workouts.duplicate(w.id))!
    expect(d.id).not.toBe(w.id)
    expect(d.name).toBe('Push copy')
    expect(d.blocks[0].exercises[0].sets).toBe(3)
    expect((await r.repos.workouts.list()).map((x) => x.name)).toEqual(['Push', 'Push copy'])
    expect(await r.repos.workouts.remove(w.id)).toBe(true)
    expect(await r.repos.workouts.get(w.id)).toBeNull()
    expect((await r.repos.workouts.get(d.id))!.blocks).toHaveLength(1)
  })
})

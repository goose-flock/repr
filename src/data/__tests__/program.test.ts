// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { setup } from './helpers'

describe('program repo', () => {
  async function build() {
    const r = await setup()
    const sq = (await r.repos.exercises.createCustom({ name: 'Squat' })).id
    const w = await r.repos.workouts.save({ name: 'Legs', blocks: [{ type: 'straight', exercises: [{ exerciseId: sq, sets: 3, repsMin: 5 }] }] })
    const p = await r.repos.programs.save({
      name: 'Hybrid 4', goal: 'hybrid-athlete', level: 'intermediate', schedule: [0, 2, 4],
      weeks: [
        { weekNumber: 1, days: [
          { dayNumber: 1, type: 'workout', workoutId: w.id, rationale: 'Base strength' },
          { dayNumber: 2, type: 'rest' },
          { dayNumber: 3, type: 'run', run: { description: 'Easy 5k', distanceM: 5000, paceSecPerKm: 360 } },
        ] },
        { weekNumber: 2, days: [{ dayNumber: 1, type: 'workout', workoutId: w.id }] },
      ],
    })
    return { r, w, p, sq }
  }

  it('round-trips weeks, days and run sessions', async () => {
    const { p } = await build()
    expect(p).toMatchObject({ name: 'Hybrid 4', goal: 'hybrid-athlete', level: 'intermediate', status: 'draft', schedule: [0, 2, 4] })
    expect(p.weeks).toHaveLength(2)
    expect(p.weeks[0].days.map((d) => d.type)).toEqual(['workout', 'rest', 'run'])
    expect(p.weeks[0].days[0].rationale).toBe('Base strength')
    expect(p.weeks[0].days[2].run).toEqual({ description: 'Easy 5k', distanceM: 5000, paceSecPerKm: 360 })
  })

  it('validates day types', async () => {
    const { r } = await build()
    await expect(r.repos.programs.save({ name: 'x', weeks: [{ weekNumber: 1, days: [{ dayNumber: 1, type: 'workout' }] }] })).rejects.toThrow('needs a workout')
    await expect(r.repos.programs.save({ name: 'x', weeks: [{ weekNumber: 1, days: [{ dayNumber: 1, type: 'run' }] }] })).rejects.toThrow('run spec')
    await expect(r.repos.programs.save({ name: 'x', weeks: [{ weekNumber: 1, days: [{ dayNumber: 1, type: 'nap' as never }] }] })).rejects.toThrow('Unknown day type')
  })

  it('only one active program at a time', async () => {
    const { r, p } = await build()
    const p2 = await r.repos.programs.save({ name: 'Other', weeks: [] })
    await r.repos.programs.activate(p.id)
    await r.repos.programs.activate(p2.id)
    expect((await r.repos.programs.get(p.id))!.status).toBe('draft')
    expect((await r.repos.programs.active())!.id).toBe(p2.id)
    expect((await r.repos.programs.get(p2.id))!.startedAt).toBeTypeOf('number')
  })

  it('nextDay walks workouts and runs, skips rest, follows sessions done in app and reported by runr', async () => {
    const { r, w, p } = await build()
    const d = p.weeks[0].days
    expect((await r.repos.programs.nextDay(p.id))!.day.id).toBe(d[0].id)
    const s = await r.repos.sessions.start({ workoutId: w.id, programDayId: d[0].id })
    await r.repos.sessions.finish(s.id) // no sets: still completed
    const next = (await r.repos.programs.nextDay(p.id))!
    expect(next.day.id).toBe(d[2].id) // rest skipped
    expect(next.day.type).toBe('run')
    const run = (await r.repos.exercises.createCustom({ name: 'Run', measurementType: 'distance_and_duration' })).id
    await r.repos.sessions.importExternal({
      source: 'runr', externalId: 'x1', name: 'Easy run', startedAt: r.t0, durationSec: 1700, programDayId: d[2].id,
      exercises: [{ exerciseId: run, sets: [{ distanceM: 5000, durationSec: 1700 }] }],
    })
    const n2 = (await r.repos.programs.nextDay(p.id))!
    expect(n2.weekNumber).toBe(2)
    expect((await r.repos.programs.doneDayIds(p.id)).sort()).toEqual([d[0].id, d[2].id].sort())
  })

  it('re-saving drops removed weeks and days; remove cascades softly', async () => {
    const { r, p } = await build()
    const p2 = await r.repos.programs.save({ id: p.id, name: p.name, weeks: [{ id: p.weeks[0].id, weekNumber: 1, days: [{ ...p.weeks[0].days[1] }] }] })
    expect(p2.weeks).toHaveLength(1)
    expect(p2.weeks[0].days.map((d) => d.type)).toEqual(['rest'])
    expect(await r.repos.programs.remove(p.id)).toBe(true)
    expect(await r.repos.programs.get(p.id)).toBeNull()
    expect(await r.repos.programs.list()).toEqual([])
  })
})

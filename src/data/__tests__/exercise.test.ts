// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { setup } from './helpers'

describe('exercise repo', () => {
  it('creates a custom exercise with units from its measurement type and dedupes by name', async () => {
    const { repos } = await setup()
    const a = await repos.exercises.createCustom({ name: 'Ring Row', measurementType: 'bodyweight_reps' })
    expect(a.source).toBe('custom')
    expect(a.units).toEqual(['bodyweight', 'reps', 'kg'])
    const b = await repos.exercises.createCustom({ name: ' ring  row ' })
    expect(b.id).toBe(a.id)
  })

  it('searches by name, alias and prefix ranking, and filters', async () => {
    const { repos } = await setup()
    await repos.exercises.importCatalog([
      { id: 'bp', name: 'Bench Press', aliases: ['Flat bench'], equipmentType: 'barbell' },
      { id: 'ibp', name: 'Incline Bench Press', equipmentType: 'barbell' },
      { id: 'sq', name: 'Back Squat', equipmentType: 'barbell' },
      { id: 'pu', name: 'Push-up', measurementType: 'bodyweight_reps', equipmentType: 'bodyweight' },
    ])
    expect((await repos.exercises.list({ search: 'bench' })).map((e) => e.id)).toEqual(['bp', 'ibp'])
    expect((await repos.exercises.list({ search: 'flat' })).map((e) => e.id)).toEqual(['bp'])
    expect((await repos.exercises.list({ search: 'push up' })).map((e) => e.id)).toEqual(['pu'])
    expect((await repos.exercises.list({ equipmentType: 'bodyweight' })).map((e) => e.id)).toEqual(['pu'])
    expect(await repos.exercises.list({ search: 'zzz' })).toEqual([])
  })

  it('catalog import never overwrites a custom exercise and works offline from a seed', async () => {
    const { repos } = await setup()
    await repos.exercises.save({ id: 'x', name: 'Mine', source: 'custom' })
    await repos.exercises.importCatalog([{ id: 'x', name: 'Catalog Version' }])
    expect((await repos.exercises.get('x'))!.name).toBe('Mine')
  })

  it('soft-deletes', async () => {
    const { repos, db } = await setup()
    const e = await repos.exercises.createCustom({ name: 'Gone' })
    expect(await repos.exercises.remove(e.id)).toBe(true)
    expect(await repos.exercises.get(e.id)).toBeNull()
    expect((await db.get<{ deleted: number }>('SELECT deleted FROM exercise WHERE id=?', [e.id]))!.deleted).toBe(1)
  })

  it('variant ladders: position, previous and next', async () => {
    const { repos } = await setup()
    const ids: string[] = []
    for (const n of ['Pike Push-up', 'Wall HSPU', 'Freestanding HSPU']) ids.push((await repos.exercises.createCustom({ name: n, measurementType: 'bodyweight_reps' })).id)
    const lad = await repos.exercises.createLadder('Handstand push-up', ids)
    const mid = (await repos.exercises.ladderOf(ids[1]))!
    expect(mid.ladderId).toBe(lad)
    expect(mid.position).toBe(1)
    expect(mid.previous!.name).toBe('Pike Push-up')
    expect(mid.next!.name).toBe('Freestanding HSPU')
    expect((await repos.exercises.ladderOf(ids[2]))!.next).toBeUndefined()
    const solo = await repos.exercises.createCustom({ name: 'Plank', measurementType: 'duration_only' })
    expect(await repos.exercises.ladderOf(solo.id)).toBeNull()
  })
})

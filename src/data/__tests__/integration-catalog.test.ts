// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { bundledCatalog, BUNDLED_CATALOG_VERSION } from '../catalog/bundled'
import { LADDERS } from '../catalog/ladders'
import { loadCatalog } from '../catalog/loader'
import { mapMeasurement, seedExercises } from '../catalog/seed'
import { setup } from './helpers'

describe('catalog seeds the Exercise repository', () => {
  it('loads the bundled catalog and makes it searchable offline', async () => {
    const { repos } = await setup()
    const catalog = await loadCatalog({ bundled: bundledCatalog })
    const r = await seedExercises(repos.exercises, catalog)
    expect(r.seeded).toBe(true)
    expect(r.version).toBe(BUNDLED_CATALOG_VERSION)
    expect(r.exercises).toBe(catalog.exercises.filter((c) => c.status === 'active').length)
    expect((await repos.exercises.list({ search: 'deadlift', limit: 5 })).length).toBeGreaterThan(0)
    expect(await repos.exercises.catalogVersion()).toBe(BUNDLED_CATALOG_VERSION)
  })

  it('skips an installed version, re-seeds on force, keeps custom exercises', async () => {
    const { repos } = await setup()
    const catalog = await loadCatalog({ bundled: bundledCatalog })
    await seedExercises(repos.exercises, catalog)
    const mine = await repos.exercises.createCustom({ name: 'My Special Curl' })
    expect((await seedExercises(repos.exercises, catalog)).seeded).toBe(false)
    expect((await seedExercises(repos.exercises, catalog, { force: true })).seeded).toBe(true)
    expect((await repos.exercises.get(mine.id))?.source).toBe('custom')
  })

  it('does not overwrite a custom exercise that reuses a catalog id', async () => {
    const { repos } = await setup()
    const catalog = await loadCatalog({ bundled: bundledCatalog })
    const id = catalog.exercises[0]!.id
    await repos.exercises.save({ id, name: 'Mine', source: 'custom' })
    await seedExercises(repos.exercises, catalog)
    expect((await repos.exercises.get(id))?.name).toBe('Mine')
  })

  it('creates every ladder with ordered steps', async () => {
    const { repos } = await setup()
    const catalog = await loadCatalog({ bundled: bundledCatalog })
    const r = await seedExercises(repos.exercises, catalog)
    expect(r.ladders).toBe(LADDERS.length)
    const pu = await repos.exercises.ladderOf('pullups')
    expect(pu?.ladderId).toBe('pull-to-muscle-up')
    expect(pu!.steps.map((s) => s.ladderStep)).toEqual(pu!.steps.map((_, i) => i))
    expect(pu!.steps).toHaveLength(LADDERS.find((l) => l.id === 'pull-to-muscle-up')!.steps.length)
    expect((await repos.exercises.ladderOf('step:negative-pull-up'))?.ladderId).toBe('pull-to-muscle-up')
  })

  it('maps catalog measurement names to repo names', () => {
    expect(mapMeasurement('distance_duration')).toBe('distance_and_duration')
    expect(mapMeasurement('duration_only')).toBe('duration_only')
    expect(mapMeasurement('weird')).toBe('weight_and_reps')
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { describe, expect, it } from 'vitest'
import { openMemoryDb } from '../testDb'
import { createRepos } from '../repo'
import { seedBundledCatalog } from '../catalog/firstLaunch'
import { BUNDLED_CATALOG_VERSION } from '../catalog/bundled'

describe('first launch seed', () => {
  it('seeds the catalog and ladders once, then skips', async () => {
    const repos = createRepos(await openMemoryDb())
    const first = await seedBundledCatalog(repos.exercises)
    expect(first?.seeded).toBe(true)
    expect(first?.exercises).toBeGreaterThan(500)
    expect(first?.ladders).toBeGreaterThan(0)
    expect(await repos.exercises.catalogVersion()).toBe(BUNDLED_CATALOG_VERSION)
    expect((await repos.exercises.list({ search: 'squat' })).length).toBeGreaterThan(0)
    expect(await seedBundledCatalog(repos.exercises)).toBeNull()
  })
})

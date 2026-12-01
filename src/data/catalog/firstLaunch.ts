// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { ExerciseRepo } from '../repo/exercise'
import { BUNDLED_CATALOG_VERSION, bundledCatalog } from './bundled'
import { loadCatalog } from './loader'
import { seedExercises, type SeedResult } from './seed'

/**
 * Seeds the bundled catalog and the variant ladders when this build's catalog version is not installed yet
 * (first launch, or an app update that ships a newer snapshot). Offline, and cheap on every other launch:
 * the 800-exercise snapshot is not even parsed when the version is already there.
 */
export async function seedBundledCatalog(exercises: ExerciseRepo): Promise<SeedResult | null> {
  if ((await exercises.catalogVersion()) >= BUNDLED_CATALOG_VERSION) return null
  const catalog = await loadCatalog({ bundled: bundledCatalog })
  return seedExercises(exercises, catalog)
}

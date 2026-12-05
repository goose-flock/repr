// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/** Seeds the Exercise repository from the catalog (bundled or downloaded) so search works offline from the first launch. */
import type { ExerciseInput, ExerciseRepo, MeasurementType } from '../repo/exercise'
import { MEASUREMENT_TYPES } from '../repo/exercise'
import { LADDERS } from './ladders'
import type { Catalog } from './loader'
import type { CatalogExercise } from './types'

export interface SeedResult {
  /** False when the repository already had this catalog version or newer. */
  seeded: boolean
  version: number
  exercises: number
  ladders: number
}

const MEASUREMENT_ALIASES: Record<string, MeasurementType> = { distance_duration: 'distance_and_duration' }

export function mapMeasurement(t: string): MeasurementType {
  if ((MEASUREMENT_TYPES as readonly string[]).includes(t)) return t as MeasurementType
  return MEASUREMENT_ALIASES[t] ?? 'weight_and_reps'
}

export function toExerciseInput(c: CatalogExercise): ExerciseInput {
  return {
    id: c.id,
    name: c.name,
    source: 'built-in',
    category: c.category,
    measurementType: mapMeasurement(c.measurementType),
    equipmentType: c.equipmentType,
    muscleTargets: c.muscleTargets,
    secondaryMuscleTargets: c.secondaryMuscleTargets,
    aliases: c.aliases,
    // v11: the old copied text is cleared on re-seed (null overwrites what v10 installs hold); steps/cues live in metadata.
    instructions: null,
    videoUrl: c.videoUrl,
    metadata: {
      ...c.metadata, tags: c.tags,
      ...(c.steps?.length ? { steps: c.steps } : {}),
      ...(c.cues?.length ? { cues: c.cues } : {}),
      ...(c.equipment ? { equipment: c.equipment } : {}),
      ...(c.source !== 'built-in' ? { catalogSource: c.source } : {}),
    },
  }
}

/**
 * Loads the catalog into the repo when it is newer than what is installed (or force).
 * Never overwrites a custom exercise (importCatalog skips them), keeps ladder links on re-seed.
 */
export async function seedExercises(exercises: ExerciseRepo, catalog: Catalog, opts: { force?: boolean } = {}): Promise<SeedResult> {
  const version = catalog.version
  if (!opts.force && version > 0 && (await exercises.catalogVersion()) >= version) {
    return { seeded: false, version, exercises: 0, ladders: 0 }
  }
  const active = catalog.exercises.filter((c) => c.status === 'active')
  const items = active.map((c) => ({ ...toExerciseInput(c), catalogVersion: version }))
  const count = await exercises.importCatalog(items)
  // Retire built-ins the server no longer lists as active.
  const keep = new Set(active.map((c) => c.id))
  for (const c of catalog.exercises) {
    if (keep.has(c.id)) continue
    const cur = await exercises.get(c.id)
    if (cur?.source !== 'built-in') continue
    const into = c.metadata?.mergedInto
    if (into && keep.has(into)) await exercises.remapReferences(c.id, into)
    await exercises.remove(c.id)
  }
  // Rows retired in an earlier version are soft-deleted and skipped above, so clear every built-in row; ladder notes are rewritten below.
  await exercises.clearBuiltInInstructions()
  const ladders = await seedLadders(exercises)
  return { seeded: true, version, exercises: count, ladders }
}

/** Creates the variant ladders; steps without a catalog entry become built-in exercises `step:<key>`. */
export async function seedLadders(exercises: ExerciseRepo): Promise<number> {
  let n = 0
  for (const ladder of LADDERS) {
    const ids: string[] = []
    for (const step of ladder.steps) {
      if (step.catalogId && (await exercises.get(step.catalogId))) {
        ids.push(step.catalogId)
        continue
      }
      const id = `step:${step.key}`
      if (!(await exercises.get(id))) {
        await exercises.save({
          id, name: step.name, source: 'built-in', category: 'strength', measurementType: 'bodyweight_reps',
          instructions: step.note, metadata: { ladderStepOnly: true },
        })
      }
      ids.push(id)
    }
    await exercises.createLadder(ladder.name, ids, ladder.id)
    n++
  }
  return n
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Adapter from the importers' normalised Session shape to the session repository.
 * Resolves exercise names to exercise rows (creating "imported" ones for unknown names),
 * converts lb to kg, and lets SessionRepo.importExternal dedupe on (source, externalId).
 */
import type { Exercise, MeasurementType } from '../repo/exercise'
import type { ExternalSessionInput, SetValuesRow } from '../repo/session'
import type { Repos } from '../repo'
import { normalizeName } from '../repo/base'
import type { Session, SessionExercise, Set } from './types'

const KG_PER_LB = 0.45359237
const round = (n: number, p = 3) => Math.round(n * 10 ** p) / 10 ** p

export interface ImportSummary {
  /** Sessions newly written. */
  created: number
  /** Sessions already present (same source + externalId); left untouched. */
  skipped: number
  /** Exercises that did not exist and were created with source "imported". */
  exercisesCreated: string[]
  /** Sessions that could not be written; the rest still went in. */
  failed: { name: string; startedAt: number; error: string }[]
  /** Importer warnings plus adapter warnings (empty sessions, dropped superset links). */
  warnings: string[]
}

/** Measurement type for an exercise the catalog does not know, guessed from the logged sets. */
export function inferMeasurement(sets: Set[]): MeasurementType {
  const has = (f: (s: Set) => boolean) => sets.some(f)
  if (has((s) => s.distanceM !== undefined && s.distanceM > 0)) return 'distance_and_duration'
  if (has((s) => !!s.durationSeconds && !s.reps)) return has((s) => !!s.weight) ? 'duration_and_weight' : 'duration_only'
  if (!has((s) => !!s.weight)) return 'bodyweight_reps'
  return 'weight_and_reps'
}

export const toKg = (weight: number, unit: Set['weightUnit']): number => round(unit === 'lb' ? weight * KG_PER_LB : weight)

/** Stable id for sources without one (Hevy), so re-importing the same file is idempotent. */
export function syntheticExternalId(s: Session): string {
  const sig = s.exercises.map((e) => `${normalizeName(e.name)}:${e.sets.length}`).join('|')
  let h = 0x811c9dc5
  for (let i = 0; i < sig.length; i++) h = Math.imul(h ^ sig.charCodeAt(i), 0x01000193) >>> 0
  return `${s.startedAt}-${h.toString(36)}`
}

function mapSet(set: Set, ex: Exercise): ExternalSessionInput['exercises'][number]['sets'][number] {
  const v: SetValuesRow & { kind?: 'work' | 'warmup'; note?: string } = {}
  if (set.weight !== undefined) {
    const kg = toKg(set.weight, set.weightUnit)
    if (ex.measurementType === 'bodyweight_reps') v.addedLoadKg = kg
    else v.weightKg = kg
  }
  if (set.reps !== undefined) v.reps = set.reps
  if (set.durationSeconds !== undefined) v.durationSec = set.durationSeconds
  if (set.distanceM !== undefined) v.distanceM = set.distanceM
  if (set.rpe !== undefined) v.rpe = set.rpe
  v.kind = set.kind === 'warmup' ? 'warmup' : 'work'
  // The repo only knows work and warmup; keep the importer's finer kind in the set note.
  const tag = set.kind === 'drop' ? 'drop set' : set.kind === 'failure' ? 'to failure' : undefined
  const note = [tag, set.note].filter(Boolean).join(': ')
  if (note) v.note = note
  return v
}

/** Writes parsed sessions into the repositories. Oldest first, so PR detection sees history in order. */
export async function importSessions(
  repos: Pick<Repos, 'exercises' | 'sessions'>,
  sessions: Session[],
  warnings: string[] = [],
): Promise<ImportSummary> {
  const out: ImportSummary = { created: 0, skipped: 0, exercisesCreated: [], failed: [], warnings: [...warnings] }
  const cache = new Map<string, Exercise>()

  async function resolve(x: SessionExercise): Promise<Exercise> {
    const key = normalizeName(x.name)
    const hit = cache.get(key)
    if (hit) return hit
    let ex = await repos.exercises.findByName(x.name)
    if (!ex) {
      // Alias match ("Bench Press (Barbell)" vs catalog alias). list() ranks exact name/alias first.
      const [first] = await repos.exercises.list({ search: x.name, limit: 1 })
      if (first && [first.name, ...first.aliases].some((n) => normalizeName(n) === key)) ex = first
    }
    if (!ex) {
      ex = await repos.exercises.save({ name: x.name.trim(), source: 'imported', measurementType: inferMeasurement(x.sets) })
      out.exercisesCreated.push(ex.name)
    }
    cache.set(key, ex)
    return ex
  }

  for (const s of [...sessions].sort((a, b) => a.startedAt - b.startedAt)) {
    try {
      const exercises: ExternalSessionInput['exercises'] = []
      for (const x of s.exercises) {
        if (x.sets.length === 0) continue
        const ex = await resolve(x)
        exercises.push({ exerciseId: ex.id, notes: x.notes, sets: x.sets.map((st) => mapSet(st, ex)) })
      }
      if (exercises.length === 0) {
        out.warnings.push(`Skipped "${s.name}": no sets`)
        continue
      }
      if (s.exercises.some((x) => x.supersetGroup)) out.warnings.push(`"${s.name}": superset links are not kept; exercises imported in order`)
      const durationSec = s.durationSeconds ?? (s.endedAt !== undefined ? Math.max(0, Math.round((s.endedAt - s.startedAt) / 1000)) : undefined)
      const r = await repos.sessions.importExternal({
        source: s.source,
        externalId: s.externalId ?? syntheticExternalId(s),
        name: s.name,
        startedAt: s.startedAt,
        durationSec,
        notes: s.notes,
        exercises,
      })
      if (r.created) out.created++
      else out.skipped++
    } catch (e) {
      out.failed.push({ name: s.name, startedAt: s.startedAt, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return out
}

// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { type Ctx, type RepoOptions, fromJson, makeCtx, newId, nn, normalizeName, softDelete, toJson, upsert } from './base'
import type { Db, Row } from '../db'

export const MEASUREMENT_TYPES = [
  'weight_and_reps', 'bodyweight_reps', 'duration_only', 'duration_and_weight', 'distance_and_duration',
] as const
export type MeasurementType = (typeof MEASUREMENT_TYPES)[number]
export type TrackedUnit = 'kg' | 'reps' | 'bodyweight' | 'time' | 'distance' | 'rounds'

export const UNITS_BY_MEASUREMENT: Record<MeasurementType, TrackedUnit[]> = {
  weight_and_reps: ['kg', 'reps'],
  bodyweight_reps: ['bodyweight', 'reps', 'kg'], // kg = optional added load
  duration_only: ['time'],
  duration_and_weight: ['time', 'kg'],
  distance_and_duration: ['distance', 'time'],
}

export interface Exercise {
  id: string
  name: string
  source: 'built-in' | 'imported' | 'custom'
  category: string
  measurementType: MeasurementType
  equipmentType: string
  units: TrackedUnit[]
  muscleTargets: string[]
  secondaryMuscleTargets: string[]
  aliases: string[]
  /** Only ladder-step notes and custom text. Built-in catalog entries have none since v11 (steps and cues are in metadata). */
  instructions?: string
  videoUrl?: string
  catalogVersion?: number
  ladderId?: string
  ladderStep?: number
  metadata: Record<string, unknown>
  updatedAt: number
}

export type ExerciseInput = Omit<Partial<Exercise>, 'instructions'> & { name: string; instructions?: string | null }

export interface ExerciseFilter {
  search?: string
  category?: string
  equipmentType?: string
  source?: Exercise['source']
  ladderId?: string
  limit?: number
}

export interface LadderView {
  ladderId: string
  name: string
  steps: Exercise[]
  position: number
  previous?: Exercise
  next?: Exercise
}

function map(r: Row): Exercise {
  return {
    id: r.id as string,
    name: r.name as string,
    source: r.source as Exercise['source'],
    category: r.category as string,
    measurementType: r.measurement_type as MeasurementType,
    equipmentType: r.equipment_type as string,
    units: fromJson(r.units, [] as TrackedUnit[]),
    muscleTargets: fromJson(r.muscle_targets, [] as string[]),
    secondaryMuscleTargets: fromJson(r.secondary_muscle_targets, [] as string[]),
    aliases: fromJson(r.aliases, [] as string[]),
    instructions: nn(r.instructions as string | null),
    videoUrl: nn(r.video_url as string | null),
    catalogVersion: nn(r.catalog_version as number | null),
    ladderId: nn(r.ladder_id as string | null),
    ladderStep: nn(r.ladder_step as number | null),
    metadata: fromJson(r.metadata, {} as Record<string, unknown>),
    updatedAt: r.updated_at as number,
  }
}

export function createExerciseRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)

  async function get(id: string): Promise<Exercise | null> {
    const r = await db.get('SELECT * FROM exercise WHERE id=? AND deleted=0', [id])
    return r ? map(r) : null
  }

  async function save(input: ExerciseInput): Promise<Exercise> {
    const prev = input.id ? await get(input.id) : null
    const mt = input.measurementType ?? prev?.measurementType ?? 'weight_and_reps'
    const id = input.id ?? newId('ex_')
    await upsert(ctx, 'exercise', {
      id,
      name: input.name,
      normalized_name: normalizeName(input.name),
      source: input.source ?? prev?.source ?? 'custom',
      category: input.category ?? prev?.category ?? 'strength',
      measurement_type: mt,
      equipment_type: input.equipmentType ?? prev?.equipmentType ?? 'none',
      units: toJson(input.units ?? (prev && prev.measurementType === mt ? prev.units : UNITS_BY_MEASUREMENT[mt])),
      muscle_targets: toJson(input.muscleTargets ?? prev?.muscleTargets ?? []),
      secondary_muscle_targets: toJson(input.secondaryMuscleTargets ?? prev?.secondaryMuscleTargets ?? []),
      aliases: toJson(input.aliases ?? prev?.aliases ?? []),
      instructions: input.instructions === null ? null : input.instructions ?? prev?.instructions ?? null,
      video_url: input.videoUrl ?? prev?.videoUrl ?? null,
      catalog_version: input.catalogVersion ?? prev?.catalogVersion ?? null,
      ladder_id: input.ladderId ?? prev?.ladderId ?? null,
      ladder_step: input.ladderStep ?? prev?.ladderStep ?? null,
      metadata: toJson(input.metadata ?? prev?.metadata ?? {}),
    })
    return (await get(id))!
  }

  async function findByName(name: string): Promise<Exercise | null> {
    const r = await db.get(`SELECT * FROM exercise WHERE normalized_name=? AND deleted=0 ORDER BY source='custom' LIMIT 1`, [normalizeName(name)])
    if (r) return map(r)
    const q = normalizeName(name)
    const rows = await db.all(`SELECT * FROM exercise WHERE deleted=0 AND aliases LIKE ? ORDER BY source='custom'`, [`%${name.replace(/[%_]/g, '')}%`])
    return rows.map(map).find((e) => e.aliases.some((a) => normalizeName(a) === q)) ?? null
  }

  return {
    get,
    save,
    findByName,

    /** Custom exercise; returns the existing one when the name is already taken. */
    async createCustom(input: ExerciseInput): Promise<Exercise> {
      const existing = await findByName(input.name)
      if (existing) return existing
      return save({ ...input, id: undefined, source: 'custom' })
    },

    /** Bulk upsert from repr-api's catalog download (or a bundled seed). One transaction. */
    async importCatalog(items: ExerciseInput[]): Promise<number> {
      return db.transaction(async () => {
        for (const it of items) {
          const id = it.id ?? newId('ex_')
          const cur = await db.get<{ source: string }>('SELECT source FROM exercise WHERE id=?', [id])
          if (cur?.source === 'custom') continue // never overwrite the user's own
          await save({ ...it, id, source: it.source ?? 'built-in' })
        }
        return items.length
      })
    },

    async list(f: ExerciseFilter = {}): Promise<Exercise[]> {
      const where = ['deleted=0']
      const p: (string | number)[] = []
      if (f.category) { where.push('category=?'); p.push(f.category) }
      if (f.equipmentType) { where.push('equipment_type=?'); p.push(f.equipmentType) }
      if (f.source) { where.push('source=?'); p.push(f.source) }
      if (f.ladderId) { where.push('ladder_id=?'); p.push(f.ladderId) }
      const rows = await db.all(`SELECT * FROM exercise WHERE ${where.join(' AND ')} ORDER BY name COLLATE NOCASE`, p)
      let out = rows.map(map)
      if (f.search?.trim()) {
        const q = normalizeName(f.search)
        const words = q.split(' ').filter(Boolean)
        const scored: [number, Exercise][] = []
        for (const e of out) {
          const hay = [normalizeName(e.name), ...e.aliases.map(normalizeName)]
          let best = -1
          for (const h of hay) {
            if (h === q) best = Math.max(best, 4)
            else if (h.startsWith(q)) best = Math.max(best, 3)
            else if (words.every((w) => h.includes(w))) best = Math.max(best, 2)
          }
          if (best >= 0) scored.push([best + (e.source === 'custom' ? 0.5 : 0), e])
        }
        scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name))
        out = scored.map((s) => s[1])
      }
      return f.limit ? out.slice(0, f.limit) : out
    },

    /** Highest catalog version installed (0 when none), so launch can skip a re-seed. */
    async catalogVersion(): Promise<number> {
      const r = await db.get<{ v: number | null }>(`SELECT MAX(catalog_version) v FROM exercise WHERE source='built-in' AND deleted=0`)
      return r?.v ?? 0
    },

    /** Points plans, workouts-in-progress, history and PRs at another exercise (used when a duplicate is merged away). */
    async remapReferences(from: string, to: string): Promise<void> {
      if (from === to) return
      await db.transaction(async () => {
        for (const t of ['workout_block_exercise', 'session_exercise', 'session_pr']) {
          await db.run(`UPDATE ${t} SET exercise_id=?, updated_at=? WHERE exercise_id=?`, [to, ctx.now(), from])
        }
      })
    },

    /** Clears `instructions` on every built-in row, soft-deleted ones too. Custom exercises are never touched. */
    async clearBuiltInInstructions(): Promise<void> {
      await db.run(`UPDATE exercise SET instructions=NULL, updated_at=? WHERE source='built-in' AND instructions IS NOT NULL`, [ctx.now()])
    },

    async remove(id: string): Promise<boolean> {
      return (await softDelete(ctx, 'exercise', 'id=?', [id])) > 0
    },

    /** Define a variant ladder, easiest first; exercises get ladder_id and step. */
    async createLadder(name: string, exerciseIdsEasiestFirst: string[], ladderId?: string): Promise<string> {
      const id = ladderId ?? newId('lad_')
      await db.transaction(async () => {
        await upsert(ctx, 'exercise_ladder', { id, name })
        // Drop stale members (an exercise that used to be a step here but no longer is).
        const marks = exerciseIdsEasiestFirst.map(() => '?').join(',')
        await db.run(
          `UPDATE exercise SET ladder_id=NULL, ladder_step=NULL, updated_at=? WHERE ladder_id=?${marks ? ` AND id NOT IN (${marks})` : ''}`,
          [ctx.now(), id, ...exerciseIdsEasiestFirst],
        )
        for (const [i, exId] of exerciseIdsEasiestFirst.entries()) {
          await db.run('UPDATE exercise SET ladder_id=?, ladder_step=?, updated_at=? WHERE id=?', [id, i, ctx.now(), exId])
        }
      })
      return id
    },

    async ladderOf(exerciseId: string): Promise<LadderView | null> {
      const ex = await get(exerciseId)
      if (!ex?.ladderId) return null
      const lad = await db.get<{ name: string }>('SELECT name FROM exercise_ladder WHERE id=? AND deleted=0', [ex.ladderId])
      if (!lad) return null
      const steps = (await db.all('SELECT * FROM exercise WHERE ladder_id=? AND deleted=0 ORDER BY ladder_step', [ex.ladderId])).map(map)
      const position = steps.findIndex((s) => s.id === exerciseId)
      return { ladderId: ex.ladderId, name: lad.name, steps, position, previous: steps[position - 1], next: steps[position + 1] }
    },
  }
}
export type ExerciseRepo = ReturnType<typeof createExerciseRepo>

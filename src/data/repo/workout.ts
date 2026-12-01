// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { type Ctx, type RepoOptions, fromJson, makeCtx, newId, nn, placeholders, softDelete, toJson, upsert } from './base'
import type { Db, Row } from '../db'

export const BLOCK_TYPES = ['straight', 'superset', 'circuit', 'interval', 'continuous', 'run'] as const
export type BlockType = (typeof BLOCK_TYPES)[number]

export interface BlockExercise {
  id?: string
  exerciseId: string
  sets?: number
  repsMin?: number
  repsMax?: number
  durationSec?: number
  distanceM?: number
  /** Target load; added load for bodyweight movements. */
  loadKg?: number
  restSec?: number
  rpeTarget?: number
  /** Interval work / rest phase lengths. */
  workSec?: number
  restAfterSec?: number
  notes?: string
}

export interface Block {
  id?: string
  type: BlockType
  name?: string
  purpose?: string
  rounds?: number
  restBetweenRoundsSec?: number
  timeCapSec?: number
  targetDurationSec?: number
  targetDistanceM?: number
  params?: Record<string, unknown>
  notes?: string
  exercises: BlockExercise[]
}

export interface Workout {
  id: string
  name: string
  notes?: string
  estMinutes?: number
  blocks: (Block & { id: string; exercises: (BlockExercise & { id: string; sets: number })[] })[]
  updatedAt: number
}
export interface WorkoutInput {
  id?: string
  name: string
  notes?: string
  estMinutes?: number
  blocks: Block[]
}

export function createWorkoutRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)

  async function get(id: string): Promise<Workout | null> {
    const w = await db.get('SELECT * FROM workout WHERE id=? AND deleted=0', [id])
    if (!w) return null
    const blocks = await db.all('SELECT * FROM workout_block WHERE workout_id=? AND deleted=0 ORDER BY position', [id])
    const ids = blocks.map((b) => b.id as string)
    const exs: Row[] = ids.length
      ? await db.all(`SELECT * FROM workout_block_exercise WHERE deleted=0 AND block_id IN (${placeholders(ids.length)}) ORDER BY position`, ids)
      : []
    return {
      id,
      name: w.name as string,
      notes: nn(w.notes as string | null),
      estMinutes: nn(w.est_minutes as number | null),
      updatedAt: w.updated_at as number,
      blocks: blocks.map((b) => ({
        id: b.id as string,
        type: b.type as BlockType,
        name: nn(b.name as string | null),
        purpose: nn(b.purpose as string | null),
        rounds: nn(b.rounds as number | null),
        restBetweenRoundsSec: nn(b.rest_between_rounds_sec as number | null),
        timeCapSec: nn(b.time_cap_sec as number | null),
        targetDurationSec: nn(b.target_duration_sec as number | null),
        targetDistanceM: nn(b.target_distance_m as number | null),
        params: fromJson(b.params, {} as Record<string, unknown>),
        notes: nn(b.notes as string | null),
        exercises: exs
          .filter((e) => e.block_id === b.id)
          .map((e) => ({
            id: e.id as string,
            exerciseId: e.exercise_id as string,
            sets: e.sets as number,
            repsMin: nn(e.reps_min as number | null),
            repsMax: nn(e.reps_max as number | null),
            durationSec: nn(e.duration_sec as number | null),
            distanceM: nn(e.distance_m as number | null),
            loadKg: nn(e.load_kg as number | null),
            restSec: nn(e.rest_sec as number | null),
            rpeTarget: nn(e.rpe_target as number | null),
            workSec: nn(e.work_sec as number | null),
            restAfterSec: nn(e.rest_after_sec as number | null),
            notes: nn(e.notes as string | null),
          })),
      })),
    }
  }

  const repo = {
    get,

    /** Create or replace a workout and its blocks. Children missing from the input are soft-deleted. */
    async save(input: WorkoutInput): Promise<Workout> {
      for (const b of input.blocks) {
        if (!BLOCK_TYPES.includes(b.type)) throw new Error(`Unknown block type: ${b.type}`)
      }
      const id = input.id ?? newId('wo_')
      await db.transaction(async () => {
        await upsert(ctx, 'workout', { id, name: input.name, notes: input.notes ?? null, est_minutes: input.estMinutes ?? null })
        const keepBlocks: string[] = []
        const keepEx: string[] = []
        for (const [bi, b] of input.blocks.entries()) {
          const bid = b.id ?? newId('bl_')
          keepBlocks.push(bid)
          await upsert(ctx, 'workout_block', {
            id: bid, workout_id: id, position: bi, type: b.type, name: b.name ?? null, purpose: b.purpose ?? null,
            rounds: b.rounds ?? null, rest_between_rounds_sec: b.restBetweenRoundsSec ?? null,
            time_cap_sec: b.timeCapSec ?? null, target_duration_sec: b.targetDurationSec ?? null,
            target_distance_m: b.targetDistanceM ?? null, params: toJson(b.params ?? {}), notes: b.notes ?? null,
          })
          for (const [ei, e] of b.exercises.entries()) {
            const eid = e.id ?? newId('be_')
            keepEx.push(eid)
            await upsert(ctx, 'workout_block_exercise', {
              id: eid, block_id: bid, position: ei, exercise_id: e.exerciseId, sets: e.sets ?? 1,
              reps_min: e.repsMin ?? null, reps_max: e.repsMax ?? e.repsMin ?? null, duration_sec: e.durationSec ?? null,
              distance_m: e.distanceM ?? null, load_kg: e.loadKg ?? null, rest_sec: e.restSec ?? null,
              rpe_target: e.rpeTarget ?? null, work_sec: e.workSec ?? null, rest_after_sec: e.restAfterSec ?? null,
              notes: e.notes ?? null,
            })
          }
          // drop exercises of this block that are no longer present
          const stale = await db.all<{ id: string }>('SELECT id FROM workout_block_exercise WHERE block_id=? AND deleted=0', [bid])
          for (const s of stale) if (!keepEx.includes(s.id)) await softDelete(ctx, 'workout_block_exercise', 'id=?', [s.id])
        }
        const staleBlocks = await db.all<{ id: string }>('SELECT id FROM workout_block WHERE workout_id=? AND deleted=0', [id])
        for (const s of staleBlocks) {
          if (keepBlocks.includes(s.id)) continue
          await softDelete(ctx, 'workout_block', 'id=?', [s.id])
          await softDelete(ctx, 'workout_block_exercise', 'block_id=?', [s.id])
        }
      })
      return (await get(id))!
    },

    async list(): Promise<{ id: string; name: string; estMinutes?: number; updatedAt: number }[]> {
      const rows = await db.all('SELECT id,name,est_minutes,updated_at FROM workout WHERE deleted=0 ORDER BY name COLLATE NOCASE')
      return rows.map((r) => ({ id: r.id as string, name: r.name as string, estMinutes: nn(r.est_minutes as number | null), updatedAt: r.updated_at as number }))
    },

    async remove(id: string): Promise<boolean> {
      return db.transaction(async () => {
        const n = await softDelete(ctx, 'workout', 'id=?', [id])
        if (!n) return false
        const blocks = await db.all<{ id: string }>('SELECT id FROM workout_block WHERE workout_id=? AND deleted=0', [id])
        for (const b of blocks) await softDelete(ctx, 'workout_block_exercise', 'block_id=?', [b.id])
        await softDelete(ctx, 'workout_block', 'workout_id=?', [id])
        return true
      })
    },

    async duplicate(id: string, name?: string): Promise<Workout | null> {
      const w = await get(id)
      if (!w) return null
      return repo.save({
        name: name ?? `${w.name} copy`, notes: w.notes, estMinutes: w.estMinutes,
        blocks: w.blocks.map((b) => ({ ...b, id: undefined, exercises: b.exercises.map((e) => ({ ...e, id: undefined })) })),
      })
    },
  }
  return repo
}
export type WorkoutRepo = ReturnType<typeof createWorkoutRepo>

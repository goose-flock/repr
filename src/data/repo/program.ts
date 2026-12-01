// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { type Ctx, type RepoOptions, fromJson, makeCtx, newId, nn, softDelete, toJson, upsert } from './base'
import type { Db } from '../db'

export type DayType = 'workout' | 'run' | 'rest' | 'recovery'
export interface RunSpec {
  description?: string
  distanceM?: number
  durationSec?: number
  paceSecPerKm?: number
  zone?: string
}
export interface ProgramDayInput {
  id?: string
  dayNumber: number
  type: DayType
  workoutId?: string
  run?: RunSpec
  rationale?: string
  notes?: string
}
export interface ProgramWeekInput {
  id?: string
  weekNumber: number
  notes?: string
  days: ProgramDayInput[]
}
export interface ProgramInput {
  id?: string
  name: string
  description?: string
  goal?: string
  level?: 'beginner' | 'intermediate' | 'advanced'
  schedule?: number[]
  source?: 'manual' | 'coach'
  weeks: ProgramWeekInput[]
}
export interface Program extends Omit<ProgramInput, 'weeks' | 'id'> {
  id: string
  status: 'draft' | 'active' | 'archived'
  startedAt?: number
  updatedAt: number
  weeks: (Omit<ProgramWeekInput, 'id' | 'days'> & { id: string; days: (ProgramDayInput & { id: string })[] })[]
}
export interface NextDay {
  weekNumber: number
  day: ProgramDayInput & { id: string }
}

const DAY_TYPES: DayType[] = ['workout', 'run', 'rest', 'recovery']

export function createProgramRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)

  async function get(id: string): Promise<Program | null> {
    const p = await db.get('SELECT * FROM program WHERE id=? AND deleted=0', [id])
    if (!p) return null
    const weeks = await db.all('SELECT * FROM program_week WHERE program_id=? AND deleted=0 ORDER BY week_number', [id])
    const days = await db.all(
      `SELECT d.* FROM program_day d JOIN program_week w ON w.id=d.week_id WHERE w.program_id=? AND w.deleted=0 AND d.deleted=0 ORDER BY d.day_number`,
      [id],
    )
    return {
      id, name: p.name as string, description: nn(p.description as string | null), goal: nn(p.goal as string | null),
      level: nn(p.level as Program['level'] | null), status: p.status as Program['status'],
      schedule: fromJson(p.schedule, [] as number[]), source: p.source as 'manual' | 'coach',
      startedAt: nn(p.started_at as number | null), updatedAt: p.updated_at as number,
      weeks: weeks.map((w) => ({
        id: w.id as string, weekNumber: w.week_number as number, notes: nn(w.notes as string | null),
        days: days.filter((d) => d.week_id === w.id).map((d) => ({
          id: d.id as string, dayNumber: d.day_number as number, type: d.type as DayType,
          workoutId: nn(d.workout_id as string | null), run: d.run ? fromJson<RunSpec | undefined>(d.run, undefined) : undefined,
          rationale: nn(d.rationale as string | null), notes: nn(d.notes as string | null),
        })),
      })),
    }
  }

  const repo = {
    get,

    async save(input: ProgramInput): Promise<Program> {
      for (const w of input.weeks) for (const d of w.days) {
        if (!DAY_TYPES.includes(d.type)) throw new Error(`Unknown day type: ${d.type}`)
        if (d.type === 'workout' && !d.workoutId) throw new Error('A workout day needs a workout')
        if (d.type === 'run' && !d.run) throw new Error('A run day needs a run spec')
      }
      const id = input.id ?? newId('pg_')
      await db.transaction(async () => {
        const prev = await db.get<{ status: string; started_at: number | null }>('SELECT status, started_at FROM program WHERE id=?', [id])
        await upsert(ctx, 'program', {
          id, name: input.name, description: input.description ?? null, goal: input.goal ?? null, level: input.level ?? null,
          status: prev?.status ?? 'draft', schedule: toJson(input.schedule ?? []), started_at: prev?.started_at ?? null,
          source: input.source ?? 'manual',
        })
        const keepW: string[] = []
        const keepD: string[] = []
        for (const w of input.weeks) {
          const wid = w.id ?? newId('pw_')
          keepW.push(wid)
          await upsert(ctx, 'program_week', { id: wid, program_id: id, week_number: w.weekNumber, notes: w.notes ?? null })
          for (const d of w.days) {
            const did = d.id ?? newId('pd_')
            keepD.push(did)
            await upsert(ctx, 'program_day', {
              id: did, week_id: wid, day_number: d.dayNumber, type: d.type, workout_id: d.workoutId ?? null,
              run: d.run ? toJson(d.run) : null, rationale: d.rationale ?? null, notes: d.notes ?? null,
            })
          }
        }
        const weeks = await db.all<{ id: string }>('SELECT id FROM program_week WHERE program_id=? AND deleted=0', [id])
        for (const w of weeks) {
          const days = await db.all<{ id: string }>('SELECT id FROM program_day WHERE week_id=? AND deleted=0', [w.id])
          for (const d of days) if (!keepD.includes(d.id)) await softDelete(ctx, 'program_day', 'id=?', [d.id])
          if (!keepW.includes(w.id)) await softDelete(ctx, 'program_week', 'id=?', [w.id])
        }
      })
      return (await get(id))!
    },

    async list(status?: Program['status']): Promise<{ id: string; name: string; goal?: string; level?: string; status: string; source?: 'manual' | 'coach'; weekCount: number }[]> {
      const rows = await db.all(
        `SELECT p.*, (SELECT COUNT(*) FROM program_week w WHERE w.program_id=p.id AND w.deleted=0) wc
         FROM program p WHERE p.deleted=0 ${status ? 'AND p.status=?' : ''} ORDER BY p.name COLLATE NOCASE`,
        status ? [status] : [],
      )
      return rows.map((r) => ({ id: r.id as string, name: r.name as string, goal: nn(r.goal as string | null), level: nn(r.level as string | null), status: r.status as string, source: r.source as 'manual' | 'coach', weekCount: r.wc as number }))
    },

    async remove(id: string): Promise<boolean> {
      return db.transaction(async () => {
        if (!(await softDelete(ctx, 'program', 'id=?', [id]))) return false
        const weeks = await db.all<{ id: string }>('SELECT id FROM program_week WHERE program_id=?', [id])
        for (const w of weeks) await softDelete(ctx, 'program_day', 'week_id=?', [w.id])
        await softDelete(ctx, 'program_week', 'program_id=?', [id])
        return true
      })
    },

    /** Only one program is active; the previous one goes back to draft. */
    async activate(id: string): Promise<void> {
      await db.transaction(async () => {
        await db.run(`UPDATE program SET status='draft', updated_at=? WHERE status='active' AND id<>? AND deleted=0`, [ctx.now(), id])
        const n = await db.run(`UPDATE program SET status='active', started_at=COALESCE(started_at,?), updated_at=? WHERE id=? AND deleted=0`, [ctx.now(), ctx.now(), id])
        if (!n.changes) throw new Error('No such program')
      })
    },

    async archive(id: string): Promise<void> {
      await db.run(`UPDATE program SET status='archived', updated_at=? WHERE id=? AND deleted=0`, [ctx.now(), id])
    },

    async active(): Promise<Program | null> {
      const r = await db.get<{ id: string }>(`SELECT id FROM program WHERE status='active' AND deleted=0 LIMIT 1`)
      return r ? get(r.id) : null
    },

    /** Day ids that already have a completed session (workout done in the app, or run reported back from runr). */
    async doneDayIds(programId: string): Promise<string[]> {
      const rows = await db.all<{ program_day_id: string }>(
        `SELECT DISTINCT s.program_day_id FROM session s JOIN program_day d ON d.id=s.program_day_id JOIN program_week w ON w.id=d.week_id
         WHERE w.program_id=? AND s.deleted=0 AND s.completed_at IS NOT NULL`,
        [programId],
      )
      return rows.map((r) => r.program_day_id)
    },

    /** The next workout or run day that has not been done, in week/day order. Rest days are skipped. */
    async nextDay(programId: string): Promise<NextDay | null> {
      const p = await get(programId)
      if (!p) return null
      const done = new Set(await repo.doneDayIds(programId))
      for (const w of p.weeks) {
        for (const d of [...w.days].sort((a, b) => a.dayNumber - b.dayNumber)) {
          if ((d.type === 'workout' || d.type === 'run') && !done.has(d.id)) return { weekNumber: w.weekNumber, day: d }
        }
      }
      return null
    },
  }
  return repo
}
export type ProgramRepo = ReturnType<typeof createProgramRepo>

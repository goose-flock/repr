// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { type Ctx, type RepoOptions, fromJson, makeCtx, newId, nn, toJson, upsert } from './base'
import type { Db, Row } from '../db'
import type { Feel } from './session'

export interface CheckIn {
  id: string
  at: number
  scope: 'before' | 'exercise' | 'session'
  sessionId?: string
  sessionExerciseId?: string
  feel?: Feel
  painArea?: string
  soreness: string[]
  /** 1 (wrecked) to 5 (great) */
  readiness?: number
  timeAvailableMin?: number
  notes?: string
}
export type CheckInInput = Omit<CheckIn, 'id' | 'at' | 'soreness'> & { id?: string; at?: number; soreness?: string[] }

function map(r: Row): CheckIn {
  return {
    id: r.id as string, at: r.at as number, scope: r.scope as CheckIn['scope'], sessionId: nn(r.session_id as string | null),
    sessionExerciseId: nn(r.session_exercise_id as string | null), feel: nn(r.feel as Feel | null),
    painArea: nn(r.pain_area as string | null), soreness: fromJson(r.soreness, [] as string[]),
    readiness: nn(r.readiness as number | null), timeAvailableMin: nn(r.time_available_min as number | null),
    notes: nn(r.notes as string | null),
  }
}

export function createCheckInRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)
  return {
    async add(input: CheckInInput): Promise<CheckIn> {
      if (input.readiness != null && (input.readiness < 1 || input.readiness > 5)) throw new Error('readiness is 1..5')
      const id = input.id ?? newId('ci_')
      await upsert(ctx, 'check_in', {
        id, at: input.at ?? ctx.now(), scope: input.scope, session_id: input.sessionId ?? null,
        session_exercise_id: input.sessionExerciseId ?? null, feel: input.feel ?? null, pain_area: input.painArea ?? null,
        soreness: toJson(input.soreness ?? []), readiness: input.readiness ?? null,
        time_available_min: input.timeAvailableMin ?? null, notes: input.notes ?? null,
      })
      return map((await db.get('SELECT * FROM check_in WHERE id=?', [id]))!)
    },
    async list(o: { sessionId?: string; scope?: CheckIn['scope']; since?: number; limit?: number } = {}): Promise<CheckIn[]> {
      const where = ['deleted=0']
      const p: (string | number)[] = []
      if (o.sessionId) { where.push('session_id=?'); p.push(o.sessionId) }
      if (o.scope) { where.push('scope=?'); p.push(o.scope) }
      if (o.since != null) { where.push('at>=?'); p.push(o.since) }
      return (await db.all(`SELECT * FROM check_in WHERE ${where.join(' AND ')} ORDER BY at DESC LIMIT ?`, [...p, o.limit ?? 100])).map(map)
    },
    async latest(scope?: CheckIn['scope']): Promise<CheckIn | null> {
      const r = await db.get(`SELECT * FROM check_in WHERE deleted=0 ${scope ? 'AND scope=?' : ''} ORDER BY at DESC LIMIT 1`, scope ? [scope] : [])
      return r ? map(r) : null
    },
  }
}
export type CheckInRepo = ReturnType<typeof createCheckInRepo>

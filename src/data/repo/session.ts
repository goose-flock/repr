// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { type Ctx, type RepoOptions, bool, makeCtx, newId, nn, softDelete, upsert } from './base'
import type { Db, Row, SqlValue } from '../db'
import { createExerciseRepo, type MeasurementType } from './exercise'
import { type Metric, type PrType, detectPrs, setMetrics } from './pr'
import { createWorkoutRepo, type BlockExercise } from './workout'

import type { ExternalSessionInput, Feel, SetValues } from '@goose/flock-events'

// The shared shapes live in @goose/flock-events (the Repr contract); these aliases keep the old names.
export type { ExternalSessionInput, Feel }
export type SetValuesRow = SetValues

export interface SessionSet extends SetValuesRow {
  id: string
  sessionExerciseId: string
  position: number
  round?: number
  kind: 'work' | 'warmup'
  assumed: boolean
  completedAt?: number
  restSec?: number
  note?: string
}
export interface SessionExercise {
  id: string
  sessionId: string
  blockPosition: number
  blockType: string
  groupId?: string
  position: number
  exerciseId: string
  exerciseName: string
  measurementType: MeasurementType
  feel?: Feel
  notes?: string
  sets: SessionSet[]
}
export interface SessionPr {
  id: string
  sessionId: string
  sessionSetId?: string
  exerciseId: string
  type: PrType
  value: number
  previousValue?: number
  achievedAt: number
}
export interface Session {
  id: string
  workoutId?: string
  programDayId?: string
  name: string
  startedAt: number
  completedAt?: number
  durationSec?: number
  bodyweightKg?: number
  feel?: Feel
  notes?: string
  source: string
  /** The id the session was imported under (with `source`); absent for sessions made in the app. */
  externalId?: string
  /** JSON of the coach plan (src/coach SessionPlan) this session was started from; absent for every other session. */
  coachPlan?: string
  exercises: SessionExercise[]
  prs: SessionPr[]
}

const VALUE_KEYS = ['reps', 'weightKg', 'addedLoadKg', 'durationSec', 'distanceM', 'rounds'] as const
const COL: Record<string, string> = {
  reps: 'reps', weightKg: 'weight_kg', addedLoadKg: 'added_load_kg', durationSec: 'duration_sec',
  distanceM: 'distance_m', rounds: 'rounds', rpe: 'rpe', restSec: 'rest_sec', note: 'note', round: 'round',
}

function mapSet(r: Row): SessionSet {
  return {
    id: r.id as string, sessionExerciseId: r.session_exercise_id as string, position: r.position as number,
    round: nn(r.round as number | null), kind: r.kind as 'work' | 'warmup', assumed: bool(r.assumed),
    reps: nn(r.reps as number | null), weightKg: nn(r.weight_kg as number | null),
    addedLoadKg: nn(r.added_load_kg as number | null), durationSec: nn(r.duration_sec as number | null),
    distanceM: nn(r.distance_m as number | null), rounds: nn(r.rounds as number | null), rpe: nn(r.rpe as number | null),
    completedAt: nn(r.completed_at as number | null), restSec: nn(r.rest_sec as number | null), note: nn(r.note as string | null),
  }
}

/** Values a new set starts with, from last time. */
export interface Prefill extends SetValuesRow {
  /** 'history' = copied from your last session, 'target' = from the plan, 'empty' = nothing to go on. */
  from: 'history' | 'target' | 'empty'
}

export function createSessionRepo(db: Db, opts?: RepoOptions) {
  const ctx: Ctx = makeCtx(db, opts)
  const exercises = createExerciseRepo(db, opts)
  const workouts = createWorkoutRepo(db, opts)

  // ── history & prefill ──────────────────────────────────────────────────────
  /** Completed work sets of the most recent completed session containing this exercise. */
  async function lastSessionSets(exerciseId: string, excludeSessionId?: string): Promise<SessionSet[]> {
    const se = await db.get<{ id: string }>(
      `SELECT se.id FROM session_exercise se JOIN session s ON s.id=se.session_id
       WHERE se.exercise_id=? AND se.deleted=0 AND s.deleted=0 AND s.completed_at IS NOT NULL AND s.id<>?
         AND EXISTS (SELECT 1 FROM session_set ss WHERE ss.session_exercise_id=se.id AND ss.deleted=0 AND ss.kind='work' AND ss.completed_at IS NOT NULL)
       ORDER BY s.started_at DESC, s.id DESC LIMIT 1`,
      [exerciseId, excludeSessionId ?? ''],
    )
    if (!se) return []
    const rows = await db.all(
      `SELECT * FROM session_set WHERE session_exercise_id=? AND deleted=0 AND kind='work' AND completed_at IS NOT NULL ORDER BY position`,
      [se.id],
    )
    return rows.map(mapSet)
  }

  function copyValues(s: SessionSet): SetValuesRow {
    const o: SetValuesRow = {}
    for (const k of VALUE_KEYS) if (s[k] != null) o[k] = s[k]
    return o
  }

  /** Prefill for `count` sets of an exercise: set i copies last session's set i (the last one beyond that), else the plan target. */
  async function prefill(exerciseId: string, count: number, target: SetValuesRow = {}, excludeSessionId?: string): Promise<Prefill[]> {
    const last = await lastSessionSets(exerciseId, excludeSessionId)
    return Array.from({ length: count }, (_, i): Prefill => {
      if (last.length) return { ...copyValues(last[Math.min(i, last.length - 1)]), from: 'history' }
      const hasTarget = Object.values(target).some((v) => v != null)
      return hasTarget ? { ...target, from: 'target' } : { from: 'empty' }
    })
  }

  /** The exercise a run or steady-effort block stands on when the plan names none. */
  async function standIn(type: string) {
    return exercises.createCustom({
      name: type === 'run' ? 'Run' : 'Steady effort',
      category: 'cardio',
      measurementType: 'distance_and_duration',
    })
  }

  // ── building a session ─────────────────────────────────────────────────────
  async function insertSet(sessionExerciseId: string, position: number, v: SetValuesRow, extra: { round?: number; kind?: string; restSec?: number } = {}): Promise<string> {
    const id = newId('st_')
    await upsert(ctx, 'session_set', {
      id, session_exercise_id: sessionExerciseId, position, round: extra.round ?? null, kind: extra.kind ?? 'work',
      reps: v.reps ?? null, weight_kg: v.weightKg ?? null, added_load_kg: v.addedLoadKg ?? null,
      duration_sec: v.durationSec ?? null, distance_m: v.distanceM ?? null, rounds: v.rounds ?? null, rpe: v.rpe ?? null,
      assumed: 0, completed_at: null, rest_sec: extra.restSec ?? null, note: null,
    })
    return id
  }

  async function addExerciseRow(
    sessionId: string,
    exerciseId: string,
    o: { sets?: number; target?: SetValuesRow; blockPosition?: number; blockType?: string; groupId?: string; position?: number; restSec?: number } = {},
  ): Promise<string> {
    const ex = await exercises.get(exerciseId)
    if (!ex) throw new Error(`Unknown exercise ${exerciseId}`)
    const pos = o.position ?? (await db.get<{ n: number }>('SELECT COUNT(*) n FROM session_exercise WHERE session_id=? AND deleted=0', [sessionId]))!.n
    const id = newId('sx_')
    await upsert(ctx, 'session_exercise', {
      id, session_id: sessionId, block_position: o.blockPosition ?? 0, block_type: o.blockType ?? 'straight',
      group_id: o.groupId ?? null, position: pos, exercise_id: exerciseId, exercise_name: ex.name,
      measurement_type: ex.measurementType, feel: null, notes: null,
    })
    const pre = await prefill(exerciseId, o.sets ?? 1, o.target, sessionId)
    for (const [i, p] of pre.entries()) {
      const { from: _from, ...vals } = p
      await insertSet(id, i, vals, { restSec: o.restSec })
    }
    return id
  }

  /** Build full sessions from session rows with four queries in all, however many sessions there are. */
  async function hydrate(rows: Row[]): Promise<Session[]> {
    if (!rows.length) return []
    const ids = rows.map((r) => r.id as string)
    const marks = ids.map(() => '?').join(',')
    const xs = await db.all(`SELECT * FROM session_exercise WHERE session_id IN (${marks}) AND deleted=0 ORDER BY session_id, position`, ids)
    const sets = await db.all(
      `SELECT ss.*, se.session_id sid FROM session_set ss JOIN session_exercise se ON se.id=ss.session_exercise_id
       WHERE se.session_id IN (${marks}) AND se.deleted=0 AND ss.deleted=0 ORDER BY ss.position`,
      ids,
    )
    const prs = await db.all(`SELECT * FROM session_pr WHERE session_id IN (${marks}) AND deleted=0 ORDER BY achieved_at, type`, ids)
    const setsOf = new Map<string, SessionSet[]>()
    for (const t of sets) {
      const k = t.session_exercise_id as string
      const list = setsOf.get(k)
      if (list) list.push(mapSet(t))
      else setsOf.set(k, [mapSet(t)])
    }
    const xsOf = new Map<string, SessionExercise[]>()
    for (const x of xs) {
      const sid = x.session_id as string
      const ex: SessionExercise = {
        id: x.id as string, sessionId: sid, blockPosition: x.block_position as number, blockType: x.block_type as string,
        groupId: nn(x.group_id as string | null), position: x.position as number, exerciseId: x.exercise_id as string,
        exerciseName: x.exercise_name as string, measurementType: x.measurement_type as MeasurementType,
        feel: nn(x.feel as Feel | null), notes: nn(x.notes as string | null),
        sets: setsOf.get(x.id as string) ?? [],
      }
      const list = xsOf.get(sid)
      if (list) list.push(ex)
      else xsOf.set(sid, [ex])
    }
    const prsOf = new Map<string, SessionPr[]>()
    for (const p of prs) {
      const sid = p.session_id as string
      const pr: SessionPr = {
        id: p.id as string, sessionId: sid, sessionSetId: nn(p.session_set_id as string | null), exerciseId: p.exercise_id as string,
        type: p.type as PrType, value: p.value as number, previousValue: nn(p.previous_value as number | null),
        achievedAt: p.achieved_at as number,
      }
      const list = prsOf.get(sid)
      if (list) list.push(pr)
      else prsOf.set(sid, [pr])
    }
    return rows.map((s) => ({
      id: s.id as string, workoutId: nn(s.workout_id as string | null), programDayId: nn(s.program_day_id as string | null),
      name: s.name as string, startedAt: s.started_at as number, completedAt: nn(s.completed_at as number | null),
      durationSec: nn(s.duration_sec as number | null), bodyweightKg: nn(s.bodyweight_kg as number | null),
      feel: nn(s.feel as Feel | null), notes: nn(s.notes as string | null), source: s.source as string,
      ...(s.external_id ? { externalId: s.external_id as string } : {}),
      ...(s.coach_plan ? { coachPlan: s.coach_plan as string } : {}),
      exercises: xsOf.get(s.id as string) ?? [],
      prs: prsOf.get(s.id as string) ?? [],
    }))
  }

  async function get(id: string): Promise<Session | null> {
    const s = await db.get('SELECT * FROM session WHERE id=? AND deleted=0', [id])
    return s ? (await hydrate([s]))[0] : null
  }

  /** Newest completed sessions in full, optionally only those that include one exercise. A fixed number of queries. */
  async function recent(o: { limit?: number; exerciseId?: string } = {}): Promise<Session[]> {
    const rows = o.exerciseId
      ? await db.all(
          `SELECT s.* FROM session s WHERE s.deleted=0 AND s.completed_at IS NOT NULL
             AND EXISTS (SELECT 1 FROM session_exercise se WHERE se.session_id=s.id AND se.exercise_id=? AND se.deleted=0)
           ORDER BY s.started_at DESC LIMIT ?`,
          [o.exerciseId, o.limit ?? 200],
        )
      : await db.all('SELECT * FROM session WHERE deleted=0 AND completed_at IS NOT NULL ORDER BY started_at DESC LIMIT ?', [o.limit ?? 200])
    return hydrate(rows)
  }

  /** Every session the coach handed out (finished or not), oldest first. The coach rebuilds its state from these. */
  async function coached(): Promise<Session[]> {
    return hydrate(await db.all('SELECT * FROM session WHERE deleted=0 AND coach_plan IS NOT NULL ORDER BY started_at, id'))
  }

  // ── PRs ────────────────────────────────────────────────────────────────────
  /** Recompute and store the PRs of one session against all earlier completed sessions. */
  async function recomputePrs(sessionId: string, firstIsPR = false): Promise<SessionPr[]> {
    const s = await get(sessionId)
    if (!s) throw new Error('No such session')
    const when = s.completedAt ?? s.startedAt
    await softDelete(ctx, 'session_pr', 'session_id=?', [sessionId])
    for (const x of s.exercises) {
      const mine = x.sets.filter((t) => t.kind === 'work' && t.completedAt != null)
      if (!mine.length) continue
      const priorRows = await db.all(
        `SELECT ss.* FROM session_set ss JOIN session_exercise se ON se.id=ss.session_exercise_id JOIN session s ON s.id=se.session_id
         WHERE se.exercise_id=? AND se.deleted=0 AND ss.deleted=0 AND s.deleted=0 AND s.completed_at IS NOT NULL AND s.id<>?
           AND s.started_at<=? AND ss.kind='work' AND ss.completed_at IS NOT NULL`,
        [x.exerciseId, sessionId, s.startedAt],
      )
      // measurement type of prior sets comes from their own session_exercise row, so join it
      const priorMt = await db.all<{ id: string; measurement_type: string }>(
        `SELECT ss.id, se.measurement_type FROM session_set ss JOIN session_exercise se ON se.id=ss.session_exercise_id WHERE ss.id IN (${priorRows.map(() => '?').join(',') || "''"})`,
        priorRows.map((r) => r.id as string),
      )
      const mtOf = new Map(priorMt.map((r) => [r.id, r.measurement_type as MeasurementType]))
      const prior: Metric[][] = priorRows.map((r) => setMetrics(mtOf.get(r.id as string) ?? x.measurementType, toValues(mapSet(r))))
      const cand: Metric[][] = mine.map((t) => setMetrics(x.measurementType, toValues(t)))
      for (const pr of detectPrs(cand, prior, firstIsPR)) {
        await upsert(ctx, 'session_pr', {
          id: newId('pr_'), session_id: sessionId, session_set_id: mine[pr.index].id, exercise_id: x.exerciseId,
          type: pr.type, value: pr.value, previous_value: pr.previousValue || null, achieved_at: when,
        })
      }
    }
    return (await get(sessionId))!.prs
  }

  const toValues = (t: SessionSet) => ({ reps: t.reps, weightKg: t.weightKg, addedLoadKg: t.addedLoadKg, durationSec: t.durationSec, distanceM: t.distanceM, rounds: t.rounds })

  const repo = {
    get,
    recent,
    coached,
    lastSessionSets,
    prefill,
    recomputePrs,

    /**
     * Start a session. With a workout template, every block exercise becomes a session exercise with
     * its planned number of sets prefilled from last time (or the plan's targets on the first time).
     * Without one it is an empty "quick start" you add exercises to.
     */
    async start(o: { name?: string; workoutId?: string; programDayId?: string; startedAt?: number; bodyweightKg?: number; coachPlan?: string } = {}): Promise<Session> {
      const id = newId('se_')
      await db.transaction(async () => {
        const w = o.workoutId ? await workouts.get(o.workoutId) : null
        if (o.workoutId && !w) throw new Error('No such workout')
        await upsert(ctx, 'session', {
          id, workout_id: o.workoutId ?? null, program_day_id: o.programDayId ?? null, name: o.name ?? w?.name ?? 'Workout',
          started_at: o.startedAt ?? ctx.now(), completed_at: null, duration_sec: null, bodyweight_kg: o.bodyweightKg ?? null,
          feel: null, notes: null, source: 'app', external_id: null, coach_plan: o.coachPlan ?? null,
        })
        if (w) {
          for (const [bi, b] of w.blocks.entries()) {
            const group = b.type === 'superset' || b.type === 'circuit' ? newId('g_') : undefined
            const timed = b.type === 'continuous' || b.type === 'run'
            // A block with no exercises (a planned run, a steady effort) still has to show up in the session.
            const rows: { exerciseId: string; sets: number; e?: BlockExercise }[] = b.exercises.length
              ? b.exercises.map((e) => ({ exerciseId: e.exerciseId, sets: e.sets ?? 1, e }))
              : timed
                ? [{ exerciseId: (await standIn(b.type)).id, sets: 1 }]
                : []
            for (const { exerciseId, sets: planned, e = { exerciseId } } of rows) {
              const ex = await exercises.get(exerciseId)
              // supersets, circuits, intervals and laps repeat as many times as the block says; a run is one go
              const sets = b.type === 'run' ? 1 : b.type === 'straight' ? planned : (b.rounds ?? planned)
              // the plan's load is the belt on a bodyweight movement, the bar everywhere else
              const load = e.loadKg != null ? (ex?.measurementType === 'bodyweight_reps' ? { addedLoadKg: e.loadKg } : { weightKg: e.loadKg }) : {}
              await addExerciseRow(id, exerciseId, {
                sets, blockPosition: bi, blockType: b.type, groupId: group, restSec: e.restSec,
                target: {
                  reps: e.repsMin,
                  durationSec: e.durationSec ?? e.workSec ?? (b.type === 'continuous' ? b.targetDurationSec : undefined),
                  distanceM: e.distanceM ?? (timed ? b.targetDistanceM : undefined),
                  ...load,
                },
              })
            }
          }
        }
      })
      return (await get(id))!
    },

    addExercise: addExerciseRow,

    /**
     * Coach swaps: replace an exercise of a running session with another, whose sets start from last time or
     * the plan's target. With nothing logged on it the row is replaced in place. When sets are logged, or `keepOld` is set
     * (a pain tap names the old row, so its check-in must stay with the old move), the old row keeps what was logged, loses
     * its unlogged sets, and the new row goes right after it. Returns the new session exercise id.
     */
    async replaceExercise(
      sessionExerciseId: string, exerciseId: string, o: { sets?: number; target?: SetValuesRow; restSec?: number; keepOld?: boolean } = {},
    ): Promise<string> {
      return db.transaction(async () => {
        const old = await db.get('SELECT * FROM session_exercise WHERE id=? AND deleted=0', [sessionExerciseId])
        if (!old) throw new Error('No such exercise in this session')
        const sets = await db.all('SELECT * FROM session_set WHERE session_exercise_id=? AND deleted=0', [sessionExerciseId])
        const keep = o.keepOld === true || sets.some((x) => x.completed_at != null)
        const sid = old.session_id as string
        const pos = old.position as number
        const shared = {
          sets: o.sets, target: o.target, restSec: o.restSec, blockPosition: old.block_position as number, blockType: old.block_type as string,
          groupId: (old.group_id as string | null) ?? undefined,
        }
        if (keep) {
          for (const st of sets) if (st.completed_at == null) await softDelete(ctx, 'session_set', 'id=?', [st.id as string])
          await db.run('UPDATE session_exercise SET position=position+1, updated_at=? WHERE session_id=? AND position>? AND deleted=0', [ctx.now(), sid, pos])
          return addExerciseRow(sid, exerciseId, { ...shared, position: pos + 1 })
        }
        await softDelete(ctx, 'session_set', 'session_exercise_id=?', [sessionExerciseId])
        await softDelete(ctx, 'session_exercise', 'id=?', [sessionExerciseId])
        return addExerciseRow(sid, exerciseId, { ...shared, position: pos })
      })
    },

    /** The coach plan of a session after an in-session swap changed it. */
    async setCoachPlan(sessionId: string, coachPlan: string): Promise<void> {
      await db.run('UPDATE session SET coach_plan=?, updated_at=? WHERE id=? AND deleted=0', [coachPlan, ctx.now(), sessionId])
    },

    async removeExercise(sessionExerciseId: string): Promise<void> {
      await db.transaction(async () => {
        await softDelete(ctx, 'session_set', 'session_exercise_id=?', [sessionExerciseId])
        await softDelete(ctx, 'session_exercise', 'id=?', [sessionExerciseId])
      })
    },

    /** Add one more set, starting from the previous set's values (one tap per unchanged set). */
    async addSet(sessionExerciseId: string, values?: SetValuesRow): Promise<string> {
      const prev = await db.get('SELECT * FROM session_set WHERE session_exercise_id=? AND deleted=0 ORDER BY position DESC LIMIT 1', [sessionExerciseId])
      const base = prev ? copyValues(mapSet(prev)) : {}
      return insertSet(sessionExerciseId, prev ? (prev.position as number) + 1 : 0, { ...base, ...values })
    },

    async updateSet(setId: string, patch: SetValuesRow & { note?: string; restSec?: number; round?: number; kind?: 'work' | 'warmup' }): Promise<void> {
      const sets: string[] = []
      const p: SqlValue[] = []
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) continue
        const col = k === 'kind' ? 'kind' : COL[k]
        if (!col) throw new Error(`Unknown set field ${k}`)
        sets.push(`${col}=?`)
        p.push(v as SqlValue)
      }
      if (!sets.length) return
      await db.run(`UPDATE session_set SET ${sets.join(',')}, updated_at=? WHERE id=? AND deleted=0`, [...p, ctx.now(), setId])
    },

    /** Tap: mark the set done, optionally with changed values. Idempotent for the timestamp. */
    async completeSet(setId: string, patch: SetValuesRow & { assumed?: boolean } = {}): Promise<SessionSet> {
      const { assumed, ...vals } = patch
      await repo.updateSet(setId, vals)
      await db.run('UPDATE session_set SET completed_at=COALESCE(completed_at,?), assumed=?, updated_at=? WHERE id=?', [ctx.now(), assumed ? 1 : 0, ctx.now(), setId])
      return mapSet((await db.get('SELECT * FROM session_set WHERE id=?', [setId]))!)
    },

    async uncompleteSet(setId: string): Promise<void> {
      await db.run('UPDATE session_set SET completed_at=NULL, updated_at=? WHERE id=?', [ctx.now(), setId])
    },

    async removeSet(setId: string): Promise<void> {
      await softDelete(ctx, 'session_set', 'id=?', [setId])
    },

    async setExerciseFeel(sessionExerciseId: string, feel: Feel | null, notes?: string): Promise<void> {
      await db.run('UPDATE session_exercise SET feel=?, notes=COALESCE(?,notes), updated_at=? WHERE id=?', [feel, notes ?? null, ctx.now(), sessionExerciseId])
    },

    /** Finish: stamp completion, drop unstarted empty sets, detect PRs. Returns the finished session. */
    async finish(sessionId: string, o: { feel?: Feel; notes?: string; completedAt?: number } = {}): Promise<Session> {
      await db.transaction(async () => {
        const s = await db.get<{ started_at: number }>('SELECT started_at FROM session WHERE id=? AND deleted=0', [sessionId])
        if (!s) throw new Error('No such session')
        const at = o.completedAt ?? ctx.now()
        // sets never completed are dropped; exercises left without sets are dropped too
        await db.run(
          `UPDATE session_set SET deleted=1, updated_at=? WHERE deleted=0 AND completed_at IS NULL
             AND session_exercise_id IN (SELECT id FROM session_exercise WHERE session_id=?)`,
          [ctx.now(), sessionId],
        )
        await db.run(
          `UPDATE session_exercise SET deleted=1, updated_at=? WHERE session_id=? AND deleted=0
             AND NOT EXISTS (SELECT 1 FROM session_set ss WHERE ss.session_exercise_id=session_exercise.id AND ss.deleted=0)`,
          [ctx.now(), sessionId],
        )
        await db.run('UPDATE session SET completed_at=?, duration_sec=?, feel=COALESCE(?,feel), notes=COALESCE(?,notes), updated_at=? WHERE id=?', [
          at, Math.max(0, Math.round((at - s.started_at) / 1000)), o.feel ?? null, o.notes ?? null, ctx.now(), sessionId,
        ])
        await recomputePrs(sessionId)
      })
      return (await get(sessionId))!
    },

    /** Not finished sessions (resume after the app was killed). */
    async active(): Promise<Session | null> {
      const r = await db.get<{ id: string }>('SELECT id FROM session WHERE deleted=0 AND completed_at IS NULL ORDER BY started_at DESC LIMIT 1')
      return r ? get(r.id) : null
    },

    async discard(sessionId: string): Promise<void> {
      await db.transaction(async () => {
        const xs = await db.all<{ id: string }>('SELECT id FROM session_exercise WHERE session_id=?', [sessionId])
        for (const x of xs) await softDelete(ctx, 'session_set', 'session_exercise_id=?', [x.id])
        await softDelete(ctx, 'session_exercise', 'session_id=?', [sessionId])
        await softDelete(ctx, 'session_pr', 'session_id=?', [sessionId])
        await softDelete(ctx, 'session', 'id=?', [sessionId])
      })
    },

    async list(o: { limit?: number; before?: number } = {}): Promise<{ id: string; name: string; startedAt: number; completedAt?: number; durationSec?: number; feel?: Feel; prCount: number; setCount: number }[]> {
      const rows = await db.all(
        `SELECT s.*, (SELECT COUNT(*) FROM session_pr p WHERE p.session_id=s.id AND p.deleted=0) prs,
                (SELECT COUNT(*) FROM session_set ss JOIN session_exercise se ON se.id=ss.session_exercise_id
                  WHERE se.session_id=s.id AND ss.deleted=0 AND se.deleted=0 AND ss.completed_at IS NOT NULL) sets
         FROM session s WHERE s.deleted=0 AND s.completed_at IS NOT NULL AND s.started_at<? ORDER BY s.started_at DESC LIMIT ?`,
        [o.before ?? Number.MAX_SAFE_INTEGER, o.limit ?? 50],
      )
      return rows.map((r) => ({
        id: r.id as string, name: r.name as string, startedAt: r.started_at as number, completedAt: nn(r.completed_at as number | null),
        durationSec: nn(r.duration_sec as number | null), feel: nn(r.feel as Feel | null), prCount: r.prs as number, setCount: r.sets as number,
      }))
    },

    /** Best value per PR type for an exercise across all completed history, and the stored PR events. */
    async exerciseRecords(exerciseId: string): Promise<{ records: Partial<Record<PrType, number>>; prs: SessionPr[] }> {
      const rows = await db.all(
        `SELECT ss.*, se.measurement_type mt FROM session_set ss JOIN session_exercise se ON se.id=ss.session_exercise_id JOIN session s ON s.id=se.session_id
         WHERE se.exercise_id=? AND se.deleted=0 AND ss.deleted=0 AND s.deleted=0 AND s.completed_at IS NOT NULL AND ss.kind='work' AND ss.completed_at IS NOT NULL`,
        [exerciseId],
      )
      const records: Partial<Record<PrType, number>> = {}
      for (const r of rows) {
        for (const m of setMetrics(r.mt as MeasurementType, toValues(mapSet(r)))) {
          const cur = records[m.type]
          if (cur == null || (m.lowerBetter ? m.value < cur : m.value > cur)) records[m.type] = m.value
        }
      }
      const prs = await db.all('SELECT * FROM session_pr WHERE exercise_id=? AND deleted=0 ORDER BY achieved_at DESC', [exerciseId])
      return {
        records,
        prs: prs.map((p) => ({
          id: p.id as string, sessionId: p.session_id as string, sessionSetId: nn(p.session_set_id as string | null),
          exerciseId, type: p.type as PrType, value: p.value as number, previousValue: nn(p.previous_value as number | null),
          achievedAt: p.achieved_at as number,
        })),
      }
    },

    /** All recent PRs, newest first, for the History screen. */
    async recentPrs(limit = 30): Promise<(SessionPr & { exerciseName: string })[]> {
      const rows = await db.all(
        `SELECT p.*, e.name exercise_name FROM session_pr p JOIN exercise e ON e.id=p.exercise_id
         WHERE p.deleted=0 ORDER BY p.achieved_at DESC LIMIT ?`,
        [limit],
      )
      return rows.map((p) => ({
        id: p.id as string, sessionId: p.session_id as string, sessionSetId: nn(p.session_set_id as string | null),
        exerciseId: p.exercise_id as string, exerciseName: p.exercise_name as string, type: p.type as PrType,
        value: p.value as number, previousValue: nn(p.previous_value as number | null), achievedAt: p.achieved_at as number,
      }))
    },

    /**
     * A finished session reported from elsewhere (runr, Strong/Hevy CSV import). Idempotent on
     * (source, externalId): importing twice returns the same session without duplicating it.
     */
    async importExternal(input: ExternalSessionInput): Promise<{ session: Session; created: boolean }> {
      const existing = await db.get<{ id: string }>('SELECT id FROM session WHERE source=? AND external_id=? AND deleted=0', [input.source, input.externalId])
      if (existing) return { session: (await get(existing.id))!, created: false }
      const id = newId('se_')
      await db.transaction(async () => {
        const end = input.startedAt + (input.durationSec ?? 0) * 1000
        await upsert(ctx, 'session', {
          id, workout_id: null, program_day_id: input.programDayId ?? null, name: input.name, started_at: input.startedAt,
          completed_at: end, duration_sec: input.durationSec ?? null, bodyweight_kg: null, feel: input.feel ?? null,
          notes: input.notes ?? null, source: input.source, external_id: input.externalId,
        })
        for (const [xi, x] of input.exercises.entries()) {
          const ex = await exercises.get(x.exerciseId)
          if (!ex) throw new Error(`Unknown exercise ${x.exerciseId}`)
          const sx = newId('sx_')
          await upsert(ctx, 'session_exercise', {
            id: sx, session_id: id, block_position: 0, block_type: 'straight', group_id: null, position: xi,
            exercise_id: ex.id, exercise_name: ex.name, measurement_type: ex.measurementType, feel: x.feel ?? null, notes: x.notes ?? null,
          })
          for (const [si, st] of x.sets.entries()) {
            const sid = await insertSet(sx, si, st, { kind: st.kind })
            await db.run('UPDATE session_set SET completed_at=?, note=? WHERE id=?', [end, st.note ?? null, sid])
          }
        }
        await recomputePrs(id)
      })
      return { session: (await get(id))!, created: true }
    },
  }
  return repo
}
export type SessionRepo = ReturnType<typeof createSessionRepo>
